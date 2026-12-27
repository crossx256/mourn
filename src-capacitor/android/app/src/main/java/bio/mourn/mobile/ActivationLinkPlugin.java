package bio.mourn.mobile;

import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.lang.ref.WeakReference;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * One-time native handoff for registration activation App Links.
 *
 * Only an exact https://mourn.live/register?token=<64 hex> destination is
 * accepted. The matched intent's data/action are cleared so rotation or a
 * repeated launch cannot replay the token. The token lives in memory only and
 * is consumed by JS exactly once; it is never persisted or logged.
 */
@CapacitorPlugin(name = "MournActivationLink")
public final class ActivationLinkPlugin extends Plugin {
    private static final String ACTIVATION_HOST = "mourn.live";
    private static final String ACTIVATION_PATH = "/register";
    private static final Pattern TOKEN_PATTERN = Pattern.compile("^[a-f0-9]{64}$");

    private static WeakReference<ActivationLinkPlugin> current = new WeakReference<>(null);
    private static volatile String pendingToken;
    private static volatile boolean pendingInvalid;
    private static volatile boolean pendingAvailable;

    @Override
    public void load() {
        current = new WeakReference<>(this);
    }

    /**
     * Called from MainActivity onCreate/onNewIntent. A non-matching intent is
     * left untouched (for example the call action). A destination match always
     * consumes the intent, including a malformed/missing token so the UI can
     * show an invalid-link state instead of reopening the link.
     */
    static void captureIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri uri = intent.getData();
        if (!isActivationDestination(uri)) return;

        intent.setData(null);
        intent.setAction(null);

        String token = extractToken(uri);
        if (token != null) {
            pendingToken = token;
            pendingInvalid = false;
        } else {
            pendingToken = null;
            pendingInvalid = true;
        }
        pendingAvailable = true;
        emitAvailable();
    }

    private static boolean isActivationDestination(Uri uri) {
        if (uri == null) return false;
        if (!"https".equals(uri.getScheme())) return false;
        String host = uri.getHost();
        if (host == null || !ACTIVATION_HOST.equalsIgnoreCase(host)) return false;
        if (uri.getUserInfo() != null) return false;
        int port = uri.getPort();
        if (port != -1 && port != 443) return false;
        if (!ACTIVATION_PATH.equals(uri.getPath())) return false;
        return uri.getFragment() == null;
    }

    private static String extractToken(Uri uri) {
        Set<String> names = uri.getQueryParameterNames();
        if (names == null || names.size() != 1 || !names.contains("token")) return null;
        List<String> values = uri.getQueryParameters("token");
        if (values == null || values.size() != 1) return null;
        String raw = values.get(0);
        if (raw == null) return null;
        String token = raw.trim().toLowerCase(Locale.ROOT);
        return TOKEN_PATTERN.matcher(token).matches() ? token : null;
    }

    private static void emitAvailable() {
        ActivationLinkPlugin plugin = current.get();
        if (plugin != null) {
            plugin.notifyListeners("activationLinkAvailable", new JSObject());
        }
    }

    @PluginMethod
    public void getPendingToken(PluginCall call) {
        String token = pendingToken;
        boolean invalid = pendingInvalid;
        boolean available = pendingAvailable;
        pendingAvailable = false;
        pendingToken = null;
        pendingInvalid = false;

        JSObject result = new JSObject();
        if (available) {
            if (token != null) result.put("token", token);
            else if (invalid) result.put("invalid", true);
        }
        call.resolve(result);
    }

    @PluginMethod
    public void consumePendingToken(PluginCall call) {
        pendingAvailable = false;
        pendingToken = null;
        pendingInvalid = false;
        call.resolve();
    }
}
