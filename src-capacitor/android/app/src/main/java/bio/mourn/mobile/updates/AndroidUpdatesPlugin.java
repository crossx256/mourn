package bio.mourn.mobile.updates;

import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.StatFs;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;

/**
 * Native foundation for direct-APK Android updates.
 *
 * Security boundaries enforced here (never in JS):

 *  - metadata detached signature verification (ECDSA P-256 / SHA-256 DER)
 *  - HTTPS-only downloads, frozen host allowlist, manual redirect validation
 *  - bounded size/time, app-private cache storage, cancellation + cleanup
 *  - SHA-256 digest + exact size verification of the downloaded APK
 *  - APK package name, versionCode (strictly higher than installed, equal to
 *    signed metadata), versionName, minSdk, debuggable flag verification
 *  - APK signing certificate set must equal the installed app's signer set
 *    AND every signer must be in the pinned trusted release-certificate list
 *  - system installer handoff only with explicit user confirmation and
 *    ACTION_VIEW FileProvider URI; never uninstall, never erase app data
 *
 * Registration (MainActivity.java) and the REQUEST_INSTALL_PACKAGES manifest
 * permission are owned by the lead integration; see the ticket report.
 */
@CapacitorPlugin(name = "AndroidUpdates")
public class AndroidUpdatesPlugin extends Plugin {

    private static final int MAX_REDIRECTS = 3;
    private static final long MAX_ALLOWED_BYTES = 300L * 1024L * 1024L;
    private static final long MIN_ALLOWED_BYTES = 1_000_000L;
    private static final long MAX_ALLOWED_DURATION_MS = 15L * 60L * 1000L;
    private static final int MAX_CONNECT_TIMEOUT_MS = 30_000;
    private static final int MAX_READ_TIMEOUT_MS = 60_000;
    private static final int BUFFER_SIZE = 64 * 1024;
    private static final long PENDING_MAX_AGE_MS = 7L * 24L * 60L * 60L * 1000L;
    private static final String PREFS = "mourn_android_updates";
    private static final String PREF_SHA = "pending_sha256";
    private static final String PREF_VERSION_CODE = "pending_version_code";
    private static final String PREF_VERSION_NAME = "pending_version_name";
    private static final String PREF_PACKAGE = "pending_package";
    private static final String PREF_SIZE = "pending_size";
    private static final String PREF_MIN_SDK = "pending_min_sdk";
    private static final String PREF_AT = "pending_at";
    private static final String SHA256_RE = "^[0-9a-f]{64}$";
    private static final String ALGORITHM = "ECDSA-P256-SHA256";
    private static final String MIME_APK = "application/vnd.android.package-archive";

    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private volatile boolean downloading = false;
    private final AtomicBoolean cancelled = new AtomicBoolean(false);
    private volatile HttpURLConnection activeConnection;
    private volatile Thread activeThread;

    private static final class UpdateFailure extends Exception {
        final String code;

        UpdateFailure(String message, String code) {
            super(message);
            this.code = code;
        }
    }

    private static void resolveOnMain(PluginCall call, JSObject data) {
        MAIN.post(() -> call.resolve(data));
    }

    private static void rejectOnMain(PluginCall call, String message, String code) {
        MAIN.post(() -> call.reject(message, code));
    }

    private boolean trustedOrigin() {
        try {
            String page = getBridge() != null && getBridge().getWebView() != null
                ? getBridge().getWebView().getUrl() : null;
            if (page == null) return false;
            Uri uri = Uri.parse(page);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            String path = uri.getPath();
            return "https".equalsIgnoreCase(scheme)
                && "localhost".equalsIgnoreCase(host)
                && uri.getUserInfo() == null
                && (uri.getPort() == -1 || uri.getPort() == 443)
                && (path == null || path.isEmpty() || "/".equals(path))
                && uri.getQuery() == null
                && uri.getFragment() == null;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean requireTrusted(PluginCall call) {
        if (trustedOrigin()) return true;
        call.reject("Updates require the packaged app origin", "UNTRUSTED_ORIGIN");
        return false;
    }

    private Context appContext() {
        return getContext().getApplicationContext();
    }

    private File updatesDir() throws IOException {
        File dir = new File(appContext().getCacheDir(), "updates");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("Cannot create updates cache directory");
        String canonicalDir = dir.getCanonicalPath();
        String canonicalCache = appContext().getCacheDir().getCanonicalPath();
        if (!canonicalDir.startsWith(canonicalCache + File.separator)) {
            throw new IOException("Invalid updates cache directory");
        }
        return dir;
    }

    private static boolean validSha(String value) {
        return value != null && value.matches(SHA256_RE);
    }

    private static long longVersionCode(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= 28) return info.getLongVersionCode();
        return info.versionCode;
    }

    private int signingFlags() {
        if (Build.VERSION.SDK_INT >= 28) return PackageManager.GET_SIGNING_CERTIFICATES;
        return PackageManager.GET_SIGNATURES;
    }

    private PackageInfo installedPackageInfo() throws Exception {
        PackageManager pm = appContext().getPackageManager();
        return pm.getPackageInfo(appContext().getPackageName(), signingFlags());
    }

    private static List<String> signerDigests(PackageInfo info) throws Exception {
        android.content.pm.Signature[] signatures = null;
        if (Build.VERSION.SDK_INT >= 28) {
            if (info.signingInfo != null) {
                signatures = info.signingInfo.getApkContentsSigners();
            }
        } else {
            signatures = info.signatures;
        }
        List<String> digests = new ArrayList<>();
        if (signatures == null) return digests;
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        for (android.content.pm.Signature signature : signatures) {
            if (signature == null) continue;
            byte[] hash = md.digest(signature.toByteArray());
            digests.add(toHex(hash));
        }
        Collections.sort(digests);
        return digests;
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    private static List<String> readStringList(PluginCall call, String key) throws UpdateFailure {
        JSONArray array = call.getArray(key);
        if (array == null) throw new UpdateFailure("Missing " + key, "INVALID_ARGUMENT");
        List<String> values = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) {
            Object value = array.opt(i);
            if (!(value instanceof String)) throw new UpdateFailure("Invalid " + key, "INVALID_ARGUMENT");
            String normalized = ((String) value).trim().toLowerCase(Locale.US);
            if (normalized.isEmpty()) throw new UpdateFailure("Invalid " + key, "INVALID_ARGUMENT");
            if (!values.contains(normalized)) values.add(normalized);
        }
        if (values.isEmpty()) throw new UpdateFailure("Missing " + key, "INVALID_ARGUMENT");
        return values;
    }

    private SharedPreferences prefs() {
        return appContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private void clearPendingPrefs() {
        prefs().edit().clear().apply();
    }

    private void persistPending(
        String sha256,
        long versionCode,
        String versionName,
        String packageName,
        long sizeBytes,
        int minSdk
    ) {
        prefs().edit()
            .putString(PREF_SHA, sha256)
            .putLong(PREF_VERSION_CODE, versionCode)
            .putString(PREF_VERSION_NAME, versionName)
            .putString(PREF_PACKAGE, packageName)
            .putLong(PREF_SIZE, sizeBytes)
            .putInt(PREF_MIN_SDK, minSdk)
            .putLong(PREF_AT, System.currentTimeMillis())
            .commit();
    }

    private File pendingFile(String sha256) throws IOException {
        if (!validSha(sha256)) throw new IOException("Invalid pending digest");
        return new File(updatesDir(), sha256 + ".apk");
    }

    private void deleteQuietly(File file) {
        if (file != null && file.exists()) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }

    private void deletePartFiles() {
        try {
            File dir = updatesDir();
            File[] files = dir.listFiles();
            if (files == null) return;
            for (File file : files) {
                if (file != null && file.getName().endsWith(".part")) deleteQuietly(file);
            }
        } catch (Exception ignored) { }
    }

    private void deleteOtherPending(File keep) {
        try {
            File dir = updatesDir();
            File[] files = dir.listFiles();
            if (files == null) return;
            for (File file : files) {
                if (file == null || file.equals(keep)) continue;
                String name = file.getName();
                if (name.endsWith(".apk") || name.endsWith(".part")) deleteQuietly(file);
            }
        } catch (Exception ignored) { }
    }

    private void deleteAllUpdateFiles() {
        try {
            File dir = updatesDir();
            File[] files = dir.listFiles();
            if (files == null) return;
            for (File file : files) {
                if (file == null) continue;
                String name = file.getName();
                if (name.endsWith(".apk") || name.endsWith(".part")) deleteQuietly(file);
            }
        } catch (Exception ignored) { }
    }

    @PluginMethod
    public void getInstalledInfo(PluginCall call) {
        if (!requireTrusted(call)) return;
        try {
            PackageInfo info = installedPackageInfo();
            List<String> signers = signerDigests(info);
            JSArray signerArray = new JSArray();
            for (String signer : signers) signerArray.put(signer);
            JSObject result = new JSObject();
            result.put("packageName", appContext().getPackageName());
            result.put("versionCode", longVersionCode(info));
            result.put("versionName", info.versionName == null ? "" : info.versionName);
            result.put("sdkInt", Build.VERSION.SDK_INT);
            result.put("signerSha256", signerArray);
            call.resolve(result);
        } catch (Exception failure) {
            call.reject("Could not read installed app metadata", "INSTALLED_INFO_UNAVAILABLE");
        }
    }

    private boolean canRequestPackageInstalls() {
        if (Build.VERSION.SDK_INT < 26) return true;
        return appContext().getPackageManager().canRequestPackageInstalls();
    }

    private JSObject installPermissionState() {
        JSObject permission = new JSObject();
        boolean modern = Build.VERSION.SDK_INT >= 26;
        permission.put("requiresPermission", modern);
        permission.put("granted", !modern || canRequestPackageInstalls());
        return permission;
    }

    @PluginMethod
    public void getInstallPermission(PluginCall call) {
        if (!requireTrusted(call)) return;
        call.resolve(installPermissionState());
    }

    @PluginMethod
    public void getSystemState(PluginCall call) {
        if (!requireTrusted(call)) return;
        try {
            ConnectivityManager cm =
                (ConnectivityManager) appContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            boolean connected = false;
            boolean metered = false;
            if (cm != null) {
                Network network = cm.getActiveNetwork();
                NetworkCapabilities capabilities = network == null ? null : cm.getNetworkCapabilities(network);
                connected = capabilities != null && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                metered = connected && cm.isActiveNetworkMetered();
            }
            long freeBytes = new StatFs(appContext().getFilesDir().getAbsolutePath()).getAvailableBytes();
            JSObject network = new JSObject();
            network.put("connected", connected);
            network.put("metered", metered);
            JSObject result = new JSObject();
            result.put("network", network);
            result.put("freeStorageBytes", freeBytes);
            result.put("installPermission", installPermissionState());
            call.resolve(result);
        } catch (Exception failure) {
            call.reject("Could not read system update state", "SYSTEM_STATE_UNAVAILABLE");
        }
    }

    @PluginMethod
    public void verifyMetadataSignature(PluginCall call) {
        if (!requireTrusted(call)) return;
        try {
            String canonical = call.getString("canonical");
            String signature = call.getString("signature");
            String algorithm = call.getString("algorithm");
            String publicKeyValue = call.getString("publicKey");
            if (canonical == null || canonical.isEmpty() || canonical.length() > 4096
                || signature == null || signature.isEmpty() || signature.length() > 2048
                || publicKeyValue == null || publicKeyValue.isEmpty() || publicKeyValue.length() > 2048
                || !ALGORITHM.equals(algorithm)) {
                call.reject("Invalid signature verification arguments", "INVALID_ARGUMENT");
                return;
            }
            boolean valid = false;
            try {
                byte[] signatureBytes = Base64.decode(signature, Base64.DEFAULT);
                byte[] keyBytes = Base64.decode(publicKeyValue, Base64.DEFAULT);
                PublicKey key = KeyFactory.getInstance("EC")
                    .generatePublic(new X509EncodedKeySpec(keyBytes));
                if (key instanceof java.security.interfaces.ECPublicKey) {
                    int fieldSize = ((java.security.interfaces.ECPublicKey) key).getParams()
                        .getCurve().getField().getFieldSize();
                    if (fieldSize == 256) {
                        java.security.Signature verifier = java.security.Signature.getInstance("SHA256withECDSA");
                        verifier.initVerify(key);
                        verifier.update(canonical.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                        valid = verifier.verify(signatureBytes);
                    }
                }
            } catch (Exception invalid) {
                valid = false;
            }
            JSObject result = new JSObject();
            result.put("valid", valid);
            call.resolve(result);
        } catch (Exception failure) {
            call.reject("Invalid signature verification request", "INVALID_ARGUMENT");
        }
    }

    private static void validateUrl(URL url, List<String> allowedHosts) throws UpdateFailure {
        if (url == null) throw new UpdateFailure("Missing download URL", "INVALID_URL");
        if (!"https".equalsIgnoreCase(url.getProtocol())) {
            throw new UpdateFailure("Update downloads require HTTPS", "INSECURE_URL");
        }
        if (url.getUserInfo() != null) throw new UpdateFailure("URL credentials are not allowed", "INVALID_URL");
        if (url.getPort() != -1 && url.getPort() != 443) {
            throw new UpdateFailure("Non-standard download port", "INVALID_URL");
        }
        if (url.getRef() != null) throw new UpdateFailure("URL fragments are not allowed", "INVALID_URL");
        String host = url.getHost() == null ? "" : url.getHost().toLowerCase(Locale.US);
        if (host.isEmpty() || !allowedHosts.contains(host)) {
            throw new UpdateFailure("Download host is not allowed", "HOST_NOT_ALLOWED");
        }
    }

    private static long readBoundedLong(PluginCall call, String key, long defaultValue, long min, long max)
        throws UpdateFailure {
        Double numeric = call.getDouble(key);
        long value = numeric == null ? defaultValue : numeric.longValue();
        if (value < min || value > max) throw new UpdateFailure("Invalid " + key, "INVALID_ARGUMENT");
        return value;
    }

    private static int readBoundedInt(PluginCall call, String key, int defaultValue, int min, int max)
        throws UpdateFailure {
        Integer value = call.getInt(key);
        int resolved = value == null ? defaultValue : value;
        if (resolved < min || resolved > max) throw new UpdateFailure("Invalid " + key, "INVALID_ARGUMENT");
        return resolved;
    }

    private void verifyApkFile(
        File apk,
        String expectedPackage,
        long expectedVersionCode,
        String expectedVersionName,
        int expectedMinSdk,
        List<String> trustedSigners,
        String sha256
    ) throws UpdateFailure {
        if (!apk.exists() || !apk.isFile()) throw new UpdateFailure("Downloaded update is missing", "MISSING_FILE");
        PackageInfo installed;
        PackageInfo archive;
        try {
            PackageManager pm = appContext().getPackageManager();
            installed = installedPackageInfo();
            archive = pm.getPackageArchiveInfo(apk.getAbsolutePath(), signingFlags());
        } catch (Exception error) {
            throw new UpdateFailure("Could not inspect downloaded update", "APK_UNREADABLE");
        }
        if (archive == null || archive.applicationInfo == null) {
            throw new UpdateFailure("Downloaded file is not a valid APK", "INVALID_APK");
        }
        String installedPackage = appContext().getPackageName();
        if (!expectedPackage.equals(installedPackage)) {
            throw new UpdateFailure("Metadata package does not match this installation", "PACKAGE_MISMATCH");
        }
        String archivePackage = archive.applicationInfo.packageName;
        if (!expectedPackage.equals(archivePackage)) {
            throw new UpdateFailure("Downloaded APK package does not match", "PACKAGE_MISMATCH");
        }
        long installedVersionCode = longVersionCode(installed);
        long archiveVersionCode = longVersionCode(archive);
        if (archiveVersionCode != expectedVersionCode) {
            throw new UpdateFailure("Downloaded APK version does not match signed metadata", "VERSION_MISMATCH");
        }
        if (expectedVersionCode <= installedVersionCode) {
            throw new UpdateFailure("Downloaded APK is not newer than the installed version", "DOWNGRADE");
        }
        if (archive.versionName == null || !archive.versionName.equals(expectedVersionName)) {
            throw new UpdateFailure("Downloaded APK version name does not match signed metadata", "VERSION_MISMATCH");
        }
        int archiveMinSdk = archive.applicationInfo.minSdkVersion;
        if (archiveMinSdk != expectedMinSdk) {
            throw new UpdateFailure("Downloaded APK minimum SDK does not match signed metadata", "MIN_SDK_MISMATCH");
        }
        if (expectedMinSdk > Build.VERSION.SDK_INT) {
            throw new UpdateFailure("This Android version is not supported by the update", "SDK_UNSUPPORTED");
        }
        if ((archive.applicationInfo.flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            throw new UpdateFailure("Refusing a debuggable APK", "DEBUG_APK");
        }
        List<String> installedSigners;
        List<String> archiveSigners;
        try {
            installedSigners = signerDigests(installed);
            archiveSigners = signerDigests(archive);
        } catch (Exception error) {
            throw new UpdateFailure("Could not read APK signing identity", "SIGNER_UNAVAILABLE");
        }
        if (installedSigners.isEmpty() || archiveSigners.isEmpty()) {
            throw new UpdateFailure("APK signing identity is unavailable", "SIGNER_UNAVAILABLE");
        }
        if (!new HashSet<>(installedSigners).equals(new HashSet<>(archiveSigners))) {
            throw new UpdateFailure(
                "Downloaded APK is signed with a different key than the installed app",
                "SIGNER_MISMATCH"
            );
        }
        Set<String> trusted = new HashSet<>(trustedSigners);
        for (String signer : installedSigners) {
            if (!trusted.contains(signer)) {
                throw new UpdateFailure("Installed app is not signed with a trusted release key", "SIGNER_UNTRUSTED");
            }
        }
        // Keep the SHA-256 in the verified payload; the caller already checked it,
        // this guards against a caller forgetting to pass it through.
        if (!validSha(sha256)) throw new UpdateFailure("Invalid expected digest", "INVALID_ARGUMENT");
    }

    private static String copyAndDigest(
        HttpURLConnection connection,
        File tempFile,
        long expectedSizeBytes,
        long maxBytes,
        long deadlineMs,
        AtomicBoolean cancelled,
        java.util.function.IntConsumer onProgress
    ) throws UpdateFailure {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (Exception error) {
            throw new UpdateFailure("SHA-256 unavailable", "DIGEST_UNAVAILABLE");
        }
        long received = 0;
        try (InputStream input = connection.getInputStream();
             FileOutputStream output = new FileOutputStream(tempFile)) {
            byte[] buffer = new byte[BUFFER_SIZE];
            int read;
            while ((read = input.read(buffer)) != -1) {
                if (cancelled.get()) throw new UpdateFailure("Download cancelled", "CANCELLED");
                if (System.currentTimeMillis() > deadlineMs) {
                    throw new UpdateFailure("Download timed out", "TIMEOUT");
                }
                received += read;
                if (received > expectedSizeBytes || received > maxBytes) {
                    throw new UpdateFailure("Download exceeded the expected size", "SIZE_MISMATCH");
                }
                output.write(buffer, 0, read);
                digest.update(buffer, 0, read);
                if (onProgress != null) onProgress.accept((int) Math.min(100L, (received * 100L) / expectedSizeBytes));
            }
            output.flush();
            output.getFD().sync();
        } catch (UpdateFailure failure) {
            throw failure;
        } catch (IOException io) {
            if (cancelled.get()) throw new UpdateFailure("Download cancelled", "CANCELLED");
            String message = io.getMessage() == null ? "" : io.getMessage().toLowerCase(Locale.US);
            if (message.contains("no space") || message.contains("enospc")) {
                throw new UpdateFailure("Not enough free storage for the update", "INSUFFICIENT_STORAGE");
            }
            throw new UpdateFailure("Download interrupted", "NETWORK_ERROR");
        }
        if (received != expectedSizeBytes) {
            throw new UpdateFailure("Downloaded file size does not match signed metadata", "SIZE_MISMATCH");
        }
        String actual = toHex(digest.digest());
        return actual;
    }

    private void downloadAndVerifyInternal(PluginCall call) {
        List<String> trustedSigners;
        List<String> allowedHosts;
        String urlString;
        String expectedSha;
        String expectedPackage;
        String expectedVersionName;
        long expectedSize;
        long versionCode;
        int minSdk;
        long maxBytes;
        int connectTimeoutMs;
        int readTimeoutMs;
        long maxDurationMs;
        try {
            trustedSigners = readStringList(call, "trustedSignerSha256");
            allowedHosts = readStringList(call, "allowedHosts");
            urlString = call.getString("url");
            expectedSha = call.getString("expectedSha256");
            expectedPackage = call.getString("packageName");
            expectedVersionName = call.getString("versionName");
            if (urlString == null || expectedPackage == null || expectedVersionName == null
                || expectedPackage.isEmpty() || expectedVersionName.isEmpty()
                || !validSha(expectedSha)) {
                throw new UpdateFailure("Invalid download arguments", "INVALID_ARGUMENT");
            }
            versionCode = readBoundedLong(call, "versionCode", -1, 1, 2_100_000_000L);
            minSdk = readBoundedInt(call, "minSdk", -1, 1, 1000);
            expectedSize = readBoundedLong(call, "expectedSizeBytes", -1, MIN_ALLOWED_BYTES, MAX_ALLOWED_BYTES);
            maxBytes = readBoundedLong(call, "maxBytes", MAX_ALLOWED_BYTES, expectedSize, MAX_ALLOWED_BYTES);
            connectTimeoutMs = readBoundedInt(call, "connectTimeoutMs", 15_000, 1_000, MAX_CONNECT_TIMEOUT_MS);
            readTimeoutMs = readBoundedInt(call, "readTimeoutMs", MAX_READ_TIMEOUT_MS, 1_000, MAX_READ_TIMEOUT_MS);
            maxDurationMs = readBoundedLong(call, "maxDurationMs", MAX_ALLOWED_DURATION_MS, 10_000, MAX_ALLOWED_DURATION_MS);
        } catch (UpdateFailure failure) {
            rejectOnMain(call, failure.getMessage(), failure.code);
            return;
        }

        try {
            long freeBytes = new StatFs(appContext().getFilesDir().getAbsolutePath()).getAvailableBytes();
            long headroom = Math.max(32L * 1024L * 1024L, expectedSize / 2L);
            if (freeBytes < expectedSize + headroom) {
                rejectOnMain(call, "Not enough free storage for the update", "INSUFFICIENT_STORAGE");
                return;
            }
        } catch (Exception ignored) { }

        File target;
        File temp;
        try {
            target = pendingFile(expectedSha);
            temp = new File(updatesDir(), expectedSha + ".apk.part");
        } catch (Exception error) {
            rejectOnMain(call, "Update storage is unavailable", "STORAGE_UNAVAILABLE");
            return;
        }
        deleteQuietly(temp);
        deleteQuietly(target);
        deletePartFiles();

        URL initialUrl;
        try {
            initialUrl = new URL(urlString);
            validateUrl(initialUrl, allowedHosts);
        } catch (UpdateFailure failure) {
            rejectOnMain(call, failure.getMessage(), failure.code);
            return;
        } catch (Exception malformed) {
            rejectOnMain(call, "Invalid download URL", "INVALID_URL");
            return;
        }

        final long deadlineMs = System.currentTimeMillis() + maxDurationMs;
        HttpURLConnection connection = null;
        try {
            URL current = initialUrl;
            for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                if (cancelled.get()) throw new UpdateFailure("Download cancelled", "CANCELLED");
                connection = (HttpURLConnection) current.openConnection();
                activeConnection = connection;
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(connectTimeoutMs);
                connection.setReadTimeout(readTimeoutMs);
                connection.setUseCaches(false);
                connection.setRequestMethod("GET");
                connection.setRequestProperty("Accept", "application/octet-stream");
                connection.setRequestProperty("User-Agent", "mourn-android-updater");
                connection.setRequestProperty("Cache-Control", "no-store");
                int code;
                try {
                    code = connection.getResponseCode();
                } catch (IOException io) {
                    if (cancelled.get()) throw new UpdateFailure("Download cancelled", "CANCELLED");
                    throw new UpdateFailure("Could not connect to update server", "NETWORK_ERROR");
                }
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String location = connection.getHeaderField("Location");
                    connection.disconnect();
                    activeConnection = null;
                    if (location == null || location.trim().isEmpty()) {
                        throw new UpdateFailure("Update redirect is invalid", "BAD_REDIRECT");
                    }
                    if (hop == MAX_REDIRECTS) {
                        throw new UpdateFailure("Too many update redirects", "TOO_MANY_REDIRECTS");
                    }
                    try {
                        URL next = new URL(current, location);
                        validateUrl(next, allowedHosts);
                        current = next;
                    } catch (UpdateFailure failure) {
                        throw failure;
                    } catch (Exception malformed) {
                        throw new UpdateFailure("Update redirect is invalid", "BAD_REDIRECT");
                    }
                    continue;
                }
                if (code != HttpURLConnection.HTTP_OK) {
                    throw new UpdateFailure("Update download failed (HTTP " + code + ")", "HTTP_ERROR");
                }
                String contentType = connection.getContentType();
                if (contentType != null && contentType.toLowerCase(Locale.US).contains("text/html")) {
                    throw new UpdateFailure("Update server returned a web page instead of an APK", "BAD_CONTENT_TYPE");
                }
                long contentLength = connection.getContentLengthLong();
                if (contentLength > maxBytes) {
                    throw new UpdateFailure("Download is larger than allowed", "SIZE_MISMATCH");
                }
                if (contentLength > 0 && contentLength != expectedSize) {
                    throw new UpdateFailure("Download size does not match signed metadata", "SIZE_MISMATCH");
                }

                final long total = expectedSize;
                long[] lastEmit = new long[] { 0L, System.currentTimeMillis() };
                String actualSha = copyAndDigest(
                    connection,
                    temp,
                    expectedSize,
                    maxBytes,
                    deadlineMs,
                    cancelled,
                    percent -> {
                        long now = System.currentTimeMillis();
                        if (percent >= 100 || percent - lastEmit[0] >= 2 || now - lastEmit[1] >= 250L) {
                            lastEmit[0] = percent;
                            lastEmit[1] = now;
                            long received = (total * percent) / 100L;
                            JSObject progress = new JSObject();
                            progress.put("received", received);
                            progress.put("total", total);
                            progress.put("percent", percent);
                            MAIN.post(() -> notifyListeners("downloadProgress", progress));
                        }
                    }
                );
                connection.disconnect();
                activeConnection = null;
                if (!MessageDigest.isEqual(actualSha.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                    expectedSha.getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
                    throw new UpdateFailure("Downloaded APK digest does not match signed metadata", "DIGEST_MISMATCH");
                }
                if (temp.length() != expectedSize) {
                    throw new UpdateFailure("Downloaded APK size does not match signed metadata", "SIZE_MISMATCH");
                }
                if (!temp.renameTo(target)) {
                    throw new UpdateFailure("Could not finalize downloaded update", "STORAGE_UNAVAILABLE");
                }
                try {
                    verifyApkFile(
                        target,
                        expectedPackage,
                        versionCode,
                        expectedVersionName,
                        minSdk,
                        trustedSigners,
                        expectedSha
                    );
                } catch (UpdateFailure verificationFailure) {
                    deleteQuietly(target);
                    throw verificationFailure;
                }
                persistPending(expectedSha, versionCode, expectedVersionName, expectedPackage, expectedSize, minSdk);
                deleteOtherPending(target);

                JSObject result = new JSObject();
                result.put("verified", true);
                result.put("packageName", expectedPackage);
                result.put("versionCode", versionCode);
                result.put("versionName", expectedVersionName);
                result.put("sha256", expectedSha);
                result.put("sizeBytes", expectedSize);
                JSArray signerArray = new JSArray();
                try {
                    for (String signer : signerDigests(installedPackageInfo())) signerArray.put(signer);
                } catch (Exception ignored) { }
                result.put("signerSha256", signerArray);
                resolveOnMain(call, result);
                return;
            }
            throw new UpdateFailure("Too many update redirects", "TOO_MANY_REDIRECTS");
        } catch (UpdateFailure failure) {
            deleteQuietly(temp);
            deleteQuietly(target);
            rejectOnMain(call, failure.getMessage(), failure.code);
        } catch (Exception unexpected) {
            deleteQuietly(temp);
            deleteQuietly(target);
            rejectOnMain(call, "Update download failed", "DOWNLOAD_FAILED");
        } finally {
            if (connection != null) {
                try {
                    connection.disconnect();
                } catch (Exception ignored) { }
            }
            activeConnection = null;
            downloading = false;
            activeThread = null;
        }
    }

    @PluginMethod
    public void downloadAndVerify(PluginCall call) {
        if (!requireTrusted(call)) return;
        synchronized (this) {
            if (downloading) {
                call.reject("An update download is already in progress", "BUSY");
                return;
            }
            downloading = true;
            cancelled.set(false);
        }
        Thread thread = new Thread(() -> {
            try {
                downloadAndVerifyInternal(call);
            } finally {
                HttpURLConnection connection = activeConnection;
                if (connection != null) {
                    try {
                        connection.disconnect();
                    } catch (Exception ignored) { }
                }
                activeConnection = null;
                downloading = false;
                activeThread = null;
            }
        }, "mourn-android-update-download");
        thread.setDaemon(true);
        activeThread = thread;
        thread.start();
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        if (!requireTrusted(call)) return;
        cancelled.set(true);
        HttpURLConnection connection = activeConnection;
        if (connection != null) {
            try {
                connection.disconnect();
            } catch (Exception ignored) { }
        }
        Thread thread = activeThread;
        if (thread != null) thread.interrupt();
        JSObject result = new JSObject();
        result.put("cancelled", true);
        call.resolve(result);
    }

    @PluginMethod
    public void getPendingState(PluginCall call) {
        if (!requireTrusted(call)) return;
        try {
            SharedPreferences prefs = prefs();
            String sha = prefs.getString(PREF_SHA, null);
            long size = prefs.getLong(PREF_SIZE, -1L);
            long downloadedAt = prefs.getLong(PREF_AT, 0L);
            JSObject result = new JSObject();
            if (!validSha(sha) || size <= 0L) {
                result.put("exists", false);
                call.resolve(result);
                return;
            }
            File file = pendingFile(sha);
            boolean stale = downloadedAt <= 0L || System.currentTimeMillis() - downloadedAt > PENDING_MAX_AGE_MS;
            if (!file.exists() || file.length() != size || stale) {
                deleteQuietly(file);
                clearPendingPrefs();
                result.put("exists", false);
                call.resolve(result);
                return;
            }
            result.put("exists", true);
            result.put("sha256", sha);
            result.put("sizeBytes", size);
            result.put("versionCode", prefs.getLong(PREF_VERSION_CODE, -1L));
            result.put("versionName", prefs.getString(PREF_VERSION_NAME, ""));
            result.put("packageName", prefs.getString(PREF_PACKAGE, ""));
            result.put("minSdk", prefs.getInt(PREF_MIN_SDK, -1));
            result.put("downloadedAt", downloadedAt);
            call.resolve(result);
        } catch (Exception failure) {
            call.reject("Could not read pending update state", "PENDING_STATE_UNAVAILABLE");
        }
    }

    @PluginMethod
    public void clearPending(PluginCall call) {
        if (!requireTrusted(call)) return;
        try {
            deleteAllUpdateFiles();
            clearPendingPrefs();
            JSObject result = new JSObject();
            result.put("cleared", true);
            call.resolve(result);
        } catch (Exception failure) {
            rejectOnMain(call, "Could not clear pending update", "CLEAR_FAILED");
        }
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (!requireTrusted(call)) return;
        if (Build.VERSION.SDK_INT < 26 || canRequestPackageInstalls()) {
            JSObject result = new JSObject();
            result.put("opened", false);
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        MAIN.post(() -> {
            Activity activity = getActivity();
            if (activity == null) {
                call.reject("No visible activity", "ACTIVITY_NOT_VISIBLE");
                return;
            }
            try {
                Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                intent.setData(Uri.parse("package:" + appContext().getPackageName()));
                activity.startActivity(intent);
            } catch (Exception directFailure) {
                try {
                    Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    details.setData(Uri.parse("package:" + appContext().getPackageName()));
                    activity.startActivity(details);
                } catch (Exception fallbackFailure) {
                    call.reject("Could not open install permission settings", "SETTINGS_UNAVAILABLE");
                    return;
                }
            }
            JSObject result = new JSObject();
            result.put("opened", true);
            call.resolve(result);
        });
    }

    private void installPendingInternal(PluginCall call) {
        List<String> trustedSigners;
        try {
            trustedSigners = readStringList(call, "trustedSignerSha256");
        } catch (UpdateFailure failure) {
            rejectOnMain(call, failure.getMessage(), failure.code);
            return;
        }
        String sha;
        long versionCode;
        String versionName;
        String packageName;
        long size;
        int minSdk;
        File file;
        try {
            SharedPreferences prefs = prefs();
            sha = prefs.getString(PREF_SHA, null);
            versionCode = prefs.getLong(PREF_VERSION_CODE, -1L);
            versionName = prefs.getString(PREF_VERSION_NAME, "");
            packageName = prefs.getString(PREF_PACKAGE, "");
            size = prefs.getLong(PREF_SIZE, -1L);
            minSdk = prefs.getInt(PREF_MIN_SDK, -1);
            if (!validSha(sha) || versionCode <= 0 || packageName.isEmpty() || versionName.isEmpty()
                || size <= 0 || minSdk <= 0) {
                throw new UpdateFailure("No verified update is pending", "NO_PENDING_UPDATE");
            }
            file = pendingFile(sha);
        } catch (UpdateFailure failure) {
            rejectOnMain(call, failure.getMessage(), failure.code);
            return;
        } catch (Exception error) {
            rejectOnMain(call, "Could not read pending update", "NO_PENDING_UPDATE");
            return;
        }
        if (!file.exists() || file.length() != size) {
            clearPendingPrefs();
            rejectOnMain(call, "Downloaded update file is missing; download it again", "NO_PENDING_UPDATE");
            return;
        }
        try {
            String actualSha = sha256File(file);
            if (!MessageDigest.isEqual(actualSha.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                sha.getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
                deleteQuietly(file);
                clearPendingPrefs();
                throw new UpdateFailure("Downloaded update was modified; refusing to install", "DIGEST_MISMATCH");
            }
            verifyApkFile(file, packageName, versionCode, versionName, minSdk, trustedSigners, sha);
        } catch (UpdateFailure failure) {
            rejectOnMain(call, failure.getMessage(), failure.code);
            return;
        } catch (Exception failure) {
            rejectOnMain(call, "Could not verify pending update", "VERIFY_FAILED");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !canRequestPackageInstalls()) {
            rejectOnMain(
                call,
                "Allow installs from Mourn in system settings before installing",
                "INSTALL_PERMISSION_REQUIRED"
            );
            return;
        }
        final File verifiedFile = file;
        MAIN.post(() -> {
            Activity activity = getActivity();
            if (activity == null) {
                call.reject("No visible activity", "ACTIVITY_NOT_VISIBLE");
                return;
            }
            try {
                Uri apkUri = FileProvider.getUriForFile(
                    appContext(),
                    appContext().getPackageName() + ".fileprovider",
                    verifiedFile
                );
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(apkUri, MIME_APK);
                intent.setClipData(ClipData.newRawUri("apk", apkUri));
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                activity.startActivity(intent);
                JSObject result = new JSObject();
                result.put("started", true);
                call.resolve(result);
            } catch (Exception failure) {
                call.reject("Could not open the Android installer", "INSTALLER_UNAVAILABLE");
            }
        });
    }

    private static String sha256File(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[BUFFER_SIZE];
            int read;
            while ((read = input.read(buffer)) != -1) digest.update(buffer, 0, read);
        }
        return toHex(digest.digest());
    }

    @PluginMethod
    public void installPending(PluginCall call) {
        if (!requireTrusted(call)) return;
        synchronized (this) {
            if (downloading) {
                call.reject("An update download is in progress", "BUSY");
                return;
            }
        }
        Thread thread = new Thread(() -> installPendingInternal(call), "mourn-android-update-install");
        thread.setDaemon(true);
        thread.start();
    }
}
