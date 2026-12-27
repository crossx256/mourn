import { isCapacitorRuntime, isMobileBuild } from 'src/utils/platform';

/**
 * Android automatic updates for direct signed APK installs.
 *
 * Security model (fail closed):
 *  - Metadata is signed with ECDSA P-256 / SHA-256 (DER, base64). The public
 *    keys are pinned at build time (VITE_MOURN_ANDROID_UPDATE_PUBLIC_KEYS,
 *    `keyId:base64spki,...` or a JSON object). No trusted key = no update.
 *  - Only an exact tag-pinned HTTPS GitHub release URL from a frozen host list
 *    is accepted; all redirects are re-validated natively.
 *  - Native code verifies the detached signature, file size, SHA-256, APK
 *    package, versionCode/versionName/minSdk, non-debuggable flag and APK
 *    signing certificate identity against the installed app and the pinned
 *    release certificate before the system installer is offered.
 *  - The installer is ALWAYS opened by explicit user confirmation through
 *    the Android system UI. This service never installs silently, never
 *    uninstalls and never erases app data.
 *
 * The desktop updater (src/boot/updater.ts) is untouched and desktop-only.
 */

export const ANDROID_UPDATE_ENDPOINT = 'https://mourn.live/api/v1/updates/android/stable';
export const ANDROID_UPDATE_TRUSTED_ORIGINS = ['https://mourn.live', 'https://www.mourn.live'];
export const ANDROID_APK_ALLOWED_HOSTS = [
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'mourn.bio',
  'www.mourn.bio',
  'mourn.live',
  'www.mourn.live',
];
export const ANDROID_PACKAGE_NAME = 'bio.mourn.mobile';
/**
 * Public release certificate SHA-256 (same value as .github/workflows/android.yml
 * and routes/download.js). Rotating the keystore requires a client update that
 * ships the new fingerprint list; never accept a signer learned from metadata.
 */
export const ANDROID_TRUSTED_SIGNER_SHA256 = [
  'ff927d583260be209d4e73c4ca2717004e662fe39f6e6cb21bb3179cef0bbf79',
];

export const ANDROID_MIN_APK_BYTES = 1_000_000;
export const ANDROID_MAX_APK_BYTES = 300 * 1024 * 1024;
export const ANDROID_METADATA_MAX_BYTES = 16 * 1024;
export const ANDROID_METADATA_TIMEOUT_MS = 10_000;
export const ANDROID_AUTO_CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000;
export const ANDROID_SNOOZE_MS = 24 * 60 * 60 * 1000;
export const ANDROID_MAX_METADATA_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
export const ANDROID_DOWNLOAD_MAX_DURATION_MS = 10 * 60 * 1000;
export const ANDROID_DOWNLOAD_CONNECT_TIMEOUT_MS = 15_000;
export const ANDROID_DOWNLOAD_READ_TIMEOUT_MS = 60_000;
export const ANDROID_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const ANDROID_MAX_DOWNLOAD_ATTEMPTS = 2;

const SIGNATURE_ALGORITHM = 'ECDSA-P256-SHA256';
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const KEY_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const STORAGE_LAST_CHECK = 'mourn:android-update:v1:last-check';
const STORAGE_SNOOZE = 'mourn:android-update:v1:snooze';

export interface AndroidUpdateMetadata {
  packageName: string;
  versionCode: number;
  versionName: string;
  minSdk: number;
  url: string;
  sizeBytes: number;
  sha256: string;
  publishedAt: string;
  expiresAt: string;
}

export interface AndroidUpdateSignature {
  algorithm: string;
  keyId: string;
  value: string;
}

export type SignedAndroidUpdateMetadata = AndroidUpdateMetadata & {
  signature: AndroidUpdateSignature;
};

export interface InstalledAppInfo {
  packageName: string;
  versionCode: number;
  versionName: string;
  sdkInt: number;
  signerSha256: string[];
}

export interface SystemUpdateState {
  network: { connected: boolean; metered: boolean };
  freeStorageBytes: number;
  installPermission: InstallPermissionState;
}

export interface InstallPermissionState {
  granted: boolean;
  requiresPermission: boolean;
}

export interface PendingDownloadInfo {
  exists: boolean;
  sha256?: string;
  versionCode?: number;
  versionName?: string;
  packageName?: string;
  sizeBytes?: number;
  minSdk?: number;
  downloadedAt?: number;
}

export interface DownloadProgress {
  received: number;
  total: number;
  percent: number;
}

export interface DownloadRequest {
  url: string;
  expectedSha256: string;
  expectedSizeBytes: number;
  packageName: string;
  versionCode: number;
  versionName: string;
  minSdk: number;
  trustedSignerSha256: string[];
  allowedHosts: string[];
  maxBytes: number;
  connectTimeoutMs: number;
  readTimeoutMs: number;
  maxDurationMs: number;
}

export interface VerifiedDownload {
  verified: boolean;
  packageName: string;
  versionCode: number;
  versionName: string;
  sha256: string;
  sizeBytes: number;
  signerSha256: string[];
}

export interface SignatureVerifyRequest {
  canonical: string;
  signature: string;
  algorithm: string;
  publicKey: string;
}

export interface NativeListenerHandle {
  remove(): Promise<void> | void;
}

export interface AndroidUpdatesNative {
  getInstalledInfo(): Promise<InstalledAppInfo>;
  getSystemState(): Promise<SystemUpdateState>;
  verifyMetadataSignature(input: SignatureVerifyRequest): Promise<{ valid: boolean }>;
  downloadAndVerify(input: DownloadRequest): Promise<VerifiedDownload>;
  cancelDownload(): Promise<void>;
  getPendingState(): Promise<PendingDownloadInfo>;
  installPending(input: { trustedSignerSha256: string[] }): Promise<{ started: boolean }>;
  clearPending(): Promise<void>;
  getInstallPermission(): Promise<InstallPermissionState>;
  openInstallPermissionSettings(): Promise<{ opened: boolean; granted?: boolean }>;
  addListener?(
    event: 'downloadProgress',
    callback: (progress: DownloadProgress) => void,
  ): Promise<NativeListenerHandle | void>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BlockingState {
  inCall: boolean;
  onboarding: boolean;
  unsavedEdits: boolean;
}

export type DeferredReason = 'call' | 'onboarding' | 'unsaved-edits' | 'offline';

export type AndroidUpdaterStatus =
  | 'idle'
  | 'checking'
  | 'cooldown'
  | 'deferred'
  | 'not-configured'
  | 'current'
  | 'snoozed'
  | 'available'
  | 'downloading'
  | 'ready-to-install'
  | 'awaiting-permission'
  | 'installing'
  | 'installed'
  | 'cancelled'
  | 'error';

export interface AndroidUpdaterSnapshot {
  status: AndroidUpdaterStatus;
  manual: boolean;
  metadata?: SignedAndroidUpdateMetadata;
  progress?: DownloadProgress;
  deferredReason?: DeferredReason;
  errorCode?: string;
  errorMessage?: string;
}

export type UpdatePromptKind = 'available' | 'metered' | 'install' | 'retry' | 'storage' | 'permission';
export type UpdateDecision = 'continue' | 'retry' | 'later' | 'cancel';

export interface UpdatePrompt {
  kind: UpdatePromptKind;
  metadata: AndroidUpdateMetadata;
  message: string;
  errorCode?: string;
}

export interface MetadataHttpResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<MetadataHttpResponse>;

export interface AndroidUpdaterOptions {
  native: AndroidUpdatesNative;
  fetchFn?: FetchLike;
  storage?: StorageLike;
  now?: () => number;
  endpoint?: string;
  trustedPublicKeys?: Record<string, string>;
  trustedApkSigners?: string[];
  allowedApkHosts?: string[];
  autoDownloadOnUnmetered?: boolean;
  cooldownMs?: number;
  snoozeMs?: number;
  getBlockingState?: () => BlockingState;
  requestDecision?: (prompt: UpdatePrompt) => Promise<UpdateDecision>;
  onStateChange?: (snapshot: AndroidUpdaterSnapshot) => void;
  onProgress?: (progress: DownloadProgress) => void;
  onInstallResult?: (result: {
    previousVersionCode: number;
    installedVersionCode: number;
    updated: boolean;
  }) => void;
  lifecycle?: {
    onResume(listener: () => void): Promise<() => void> | (() => void);
  };
}

export interface AndroidUpdaterController {
  start(): Promise<AndroidUpdaterSnapshot>;
  stop(): void;
  getState(): AndroidUpdaterSnapshot;
  subscribe(listener: (snapshot: AndroidUpdaterSnapshot) => void): () => void;
  checkForUpdate(options?: { manual?: boolean }): Promise<AndroidUpdaterSnapshot>;
  runUpdateFlow(options?: { manual?: boolean }): Promise<AndroidUpdaterSnapshot>;
  onResume(): Promise<AndroidUpdaterSnapshot>;
  cancel(): Promise<AndroidUpdaterSnapshot>;
  clearPending(): Promise<AndroidUpdaterSnapshot>;
}

interface ParsedMetadata {
  metadata: AndroidUpdateMetadata;
  signature: AndroidUpdateSignature;
}

type MetadataParseResult =
  | { ok: true; value: ParsedMetadata }
  | { ok: false; code: string; message: string };

function readImportMetaEnv(name: string): string | undefined {
  try {
    const env = import.meta.env as Record<string, unknown> | undefined;
    const value = env?.[name];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Must serialise identically to canonicalMetadataJson() in
 * mourn.bio/routes/api/v1/updates.routes.js: alphabetical key order, compact.
 */
export function canonicalMetadataJson(metadata: AndroidUpdateMetadata): string {
  return JSON.stringify({
    expiresAt: metadata.expiresAt,
    minSdk: metadata.minSdk,
    packageName: metadata.packageName,
    publishedAt: metadata.publishedAt,
    sha256: metadata.sha256,
    sizeBytes: metadata.sizeBytes,
    url: metadata.url,
    versionCode: metadata.versionCode,
    versionName: metadata.versionName,
  });
}

export function parseTrustedPublicKeys(raw: string | undefined | null): Record<string, string> {
  const result: Record<string, string> = {};
  const value = String(raw || '').trim();
  if (!value) return result;
  try {
    if (value.startsWith('{')) {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === 'object') {
        for (const [keyId, key] of Object.entries(parsed as Record<string, unknown>)) {
          if (!KEY_ID_RE.test(keyId) || typeof key !== 'string') continue;
          const normalized = key.replace(/\s+/g, '');
          if (BASE64_RE.test(normalized) && normalized.length >= 40 && normalized.length <= 2048) {
            result[keyId] = normalized;
          }
        }
      }
      return result;
    }
    for (const part of value.split(',')) {
      const idx = part.indexOf(':');
      if (idx <= 0) continue;
      const keyId = part.slice(0, idx).trim();
      const key = part.slice(idx + 1).trim().replace(/\s+/g, '');
      if (!KEY_ID_RE.test(keyId)) continue;
      if (!BASE64_RE.test(key) || key.length < 40 || key.length > 2048) continue;
      result[keyId] = key;
    }
  } catch {
    return {};
  }
  return result;
}

export function validateUpdateEndpoint(endpoint: string): string | null {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '443') return null;
  if (url.search || url.hash) return null;
  if (!ANDROID_UPDATE_TRUSTED_ORIGINS.includes(url.origin)) return null;
  if (url.pathname !== '/api/v1/updates/android/stable') return null;
  return url.toString();
}

export function validateUpdateUrl(rawUrl: string, allowedHosts: string[]): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '443') return null;
  if (url.hash || url.search) return null;
  if (/\/latest(\/|$)/i.test(url.pathname)) return null;
  const host = url.hostname.toLowerCase();
  if (!allowedHosts.includes(host)) return null;
  return url.toString();
}

function parseMetadataValue(raw: unknown, installed: InstalledAppInfo, sdkInt: number, nowMs: number, allowedHosts: string[]): MetadataParseResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, code: 'MALFORMED_METADATA', message: 'Update metadata is not an object' };
  }
  const body = raw as Record<string, unknown>;
  const { packageName, versionCode, versionName, minSdk, url, sizeBytes, sha256, publishedAt, expiresAt, signature } = body;
  if (typeof packageName !== 'string' || packageName !== ANDROID_PACKAGE_NAME) {
    return { ok: false, code: 'PACKAGE_MISMATCH', message: 'Update metadata package is not expected' };
  }
  if (typeof installed.packageName !== 'string' || installed.packageName !== packageName) {
    return { ok: false, code: 'PACKAGE_MISMATCH', message: 'Installed package does not match update metadata' };
  }
  if (typeof versionCode !== 'number' || !Number.isSafeInteger(versionCode) || versionCode <= 0 || versionCode > 2_100_000_000) {
    return { ok: false, code: 'MALFORMED_METADATA', message: 'Invalid versionCode' };
  }
  if (typeof versionName !== 'string' || !SEMVER_RE.test(versionName)) {
    return { ok: false, code: 'MALFORMED_METADATA', message: 'Invalid versionName' };
  }
  if (typeof minSdk !== 'number' || !Number.isInteger(minSdk) || minSdk < 1 || minSdk > 1000) {
    return { ok: false, code: 'MALFORMED_METADATA', message: 'Invalid minSdk' };
  }
  if (minSdk > sdkInt) {
    return { ok: false, code: 'SDK_UNSUPPORTED', message: 'This Android version is too old for the update' };
  }
  if (typeof url !== 'string') {
    return { ok: false, code: 'INVALID_URL', message: 'Update URL is missing' };
  }
  const safeUrl = validateUpdateUrl(url, allowedHosts);
  if (!safeUrl) {
    return { ok: false, code: 'INVALID_URL', message: 'Update URL is not allowed' };
  }
  if (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < ANDROID_MIN_APK_BYTES || sizeBytes > ANDROID_MAX_APK_BYTES) {
    return { ok: false, code: 'INVALID_SIZE', message: 'Update size is not allowed' };
  }
  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) {
    return { ok: false, code: 'INVALID_DIGEST', message: 'Update digest is invalid' };
  }
  if (typeof publishedAt !== 'string' || typeof expiresAt !== 'string') {
    return { ok: false, code: 'MALFORMED_METADATA', message: 'Update timestamps are missing' };
  }
  const publishedMs = Date.parse(publishedAt);
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(publishedMs) || !Number.isFinite(expiresMs)) {
    return { ok: false, code: 'MALFORMED_METADATA', message: 'Update timestamps are invalid' };
  }
  if (publishedMs > nowMs + ANDROID_CLOCK_SKEW_MS) {
    return { ok: false, code: 'INVALID_FRESHNESS', message: 'Update publication time is in the future' };
  }
  if (expiresMs <= nowMs) {
    return { ok: false, code: 'EXPIRED_METADATA', message: 'Update metadata has expired' };
  }
  if (expiresMs <= publishedMs || expiresMs - nowMs > ANDROID_MAX_METADATA_LIFETIME_MS) {
    return { ok: false, code: 'INVALID_FRESHNESS', message: 'Update metadata lifetime is invalid' };
  }
  if (!signature || typeof signature !== 'object' || Array.isArray(signature)) {
    return { ok: false, code: 'INVALID_SIGNATURE', message: 'Update metadata signature is missing' };
  }
  const sig = signature as Record<string, unknown>;
  if (
    typeof sig.algorithm !== 'string' || sig.algorithm !== SIGNATURE_ALGORITHM ||
    typeof sig.keyId !== 'string' || !KEY_ID_RE.test(sig.keyId) ||
    typeof sig.value !== 'string' || sig.value.length < 64 || sig.value.length > 2048 ||
    !BASE64_RE.test(sig.value)
  ) {
    return { ok: false, code: 'INVALID_SIGNATURE', message: 'Update metadata signature is malformed' };
  }
  return {
    ok: true,
    value: {
      metadata: {
        packageName,
        versionCode,
        versionName,
        minSdk,
        url: safeUrl,
        sizeBytes,
        sha256,
        publishedAt: new Date(publishedMs).toISOString(),
        expiresAt: new Date(expiresMs).toISOString(),
      },
      signature: { algorithm: sig.algorithm, keyId: sig.keyId, value: sig.value },
    },
  };
}

function nativeErrorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const record = error as { code?: unknown; message?: unknown };
    if (typeof record.code === 'string' && record.code) return record.code;
    if (typeof record.message === 'string' && /cancelled|canceled/i.test(record.message)) return 'CANCELLED';
  }
  return 'DOWNLOAD_FAILED';
}

function nativeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return String(error);
}

function requiredStorageBytes(sizeBytes: number): number {
  return sizeBytes + Math.max(32 * 1024 * 1024, Math.floor(sizeBytes / 2));
}

function defaultStorage(): StorageLike {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      const storage = globalThis.localStorage;
      return {
        getItem: (key) => storage.getItem(key),
        setItem: (key, value) => storage.setItem(key, value),
        removeItem: (key) => storage.removeItem(key),
      };
    }
  } catch {
    /* fall through to memory storage */
  }
  const memory = new Map<string, string>();
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, value);
    },
    removeItem: (key) => {
      memory.delete(key);
    },
  };
}

async function defaultRequestDecision(prompt: UpdatePrompt): Promise<UpdateDecision> {
  try {
    const { Dialog } = await import('quasar');
    const okLabel =
      prompt.kind === 'install' ? 'install' :
      prompt.kind === 'permission' ? 'open settings' :
      prompt.kind === 'retry' || prompt.kind === 'storage' ? 'retry' :
      'download';
    return await new Promise<UpdateDecision>((resolve) => {
      Dialog.create({
        dark: true,
        persistent: true,
        title:
          prompt.kind === 'install' ? `mourn ${prompt.metadata.versionName} is ready` :
          prompt.kind === 'permission' ? 'Allow app installs' :
          prompt.kind === 'metered' ? 'Update over mobile data?' :
          prompt.kind === 'retry' || prompt.kind === 'storage' ? 'Update failed' :
          `mourn ${prompt.metadata.versionName} is available`,
        message: prompt.message,
        ok: { label: okLabel, color: 'primary', noCaps: true },
        cancel: { label: 'later', color: 'grey-7', noCaps: true, flat: true },
      })
        .onOk(() => resolve(prompt.kind === 'retry' || prompt.kind === 'storage' ? 'retry' : 'continue'))
        .onCancel(() => resolve('later'))
        .onDismiss(() => resolve('later'));
    });
  } catch {
    return 'later';
  }
}

function defaultBlockingState(): BlockingState {
  return { inCall: false, onboarding: false, unsavedEdits: false };
}

export function createAndroidUpdater(options: AndroidUpdaterOptions): AndroidUpdaterController {
  const native = options.native;
  const fetchFn: FetchLike =
    options.fetchFn ||
    ((input, init) => globalThis.fetch(input, init) as unknown as Promise<MetadataHttpResponse>);
  const storage = options.storage || defaultStorage();
  const now = options.now || (() => Date.now());
  const endpoint = options.endpoint || readImportMetaEnv('VITE_MOURN_ANDROID_UPDATE_ENDPOINT') || ANDROID_UPDATE_ENDPOINT;
  const trustedPublicKeys =
    options.trustedPublicKeys ||
    parseTrustedPublicKeys(readImportMetaEnv('VITE_MOURN_ANDROID_UPDATE_PUBLIC_KEYS'));
  const trustedApkSigners = (options.trustedApkSigners || ANDROID_TRUSTED_SIGNER_SHA256)
    .map((value) => value.toLowerCase());
  const allowedApkHosts = (options.allowedApkHosts || ANDROID_APK_ALLOWED_HOSTS).map((value) => value.toLowerCase());
  const autoDownloadOnUnmetered = options.autoDownloadOnUnmetered !== false;
  const cooldownMs = options.cooldownMs ?? ANDROID_AUTO_CHECK_COOLDOWN_MS;
  const snoozeMs = options.snoozeMs ?? ANDROID_SNOOZE_MS;
  const getBlockingState = options.getBlockingState || defaultBlockingState;
  const requestDecision = options.requestDecision || defaultRequestDecision;
  const maxDownloadAttempts = ANDROID_MAX_DOWNLOAD_ATTEMPTS;

  let snapshot: AndroidUpdaterSnapshot = { status: 'idle', manual: false };
  let lastInstalledVersionCode: number | null = null;
  let checkInFlight: Promise<AndroidUpdaterSnapshot> | null = null;
  let resumeInFlight: Promise<AndroidUpdaterSnapshot> | null = null;
  let removeLifecycle: (() => void) | null = null;
  let lifecycleStarted = false;
  let activeDownload = false;
  const listeners = new Set<(snapshot: AndroidUpdaterSnapshot) => void>();

  function emit(next: AndroidUpdaterSnapshot): AndroidUpdaterSnapshot {
    snapshot = next;
    options.onStateChange?.(snapshot);
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch {
        /* listener errors must not break the update flow */
      }
    }
    return snapshot;
  }

  function getState(): AndroidUpdaterSnapshot {
    return { ...snapshot };
  }

  function subscribe(listener: (snapshot: AndroidUpdaterSnapshot) => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function blockingReason(): DeferredReason | null {
    try {
      const state = getBlockingState();
      if (state.inCall) return 'call';
      if (state.onboarding) return 'onboarding';
      if (state.unsavedEdits) return 'unsaved-edits';
    } catch {
      return null;
    }
    return null;
  }

  function readLastCheck(): number {
    try {
      const raw = storage.getItem(STORAGE_LAST_CHECK);
      const value = raw ? Number.parseInt(raw, 10) : Number.NaN;
      return Number.isFinite(value) ? value : 0;
    } catch {
      return 0;
    }
  }

  function writeLastCheck(at: number): void {
    try {
      storage.setItem(STORAGE_LAST_CHECK, String(at));
    } catch {
      /* ignore storage failures */
    }
  }

  function readSnooze(): { versionCode: number; until: number } | null {
    try {
      const raw = storage.getItem(STORAGE_SNOOZE);
      if (!raw) return null;
      const value = JSON.parse(raw) as Partial<{ versionCode: number; until: number }>;
      if (typeof value.versionCode !== 'number' || typeof value.until !== 'number') return null;
      return { versionCode: value.versionCode, until: value.until };
    } catch {
      return null;
    }
  }

  function writeSnooze(versionCode: number, until: number): void {
    try {
      storage.setItem(STORAGE_SNOOZE, JSON.stringify({ versionCode, until }));
    } catch {
      /* ignore storage failures */
    }
  }

  function clearSnooze(): void {
    try {
      storage.removeItem(STORAGE_SNOOZE);
    } catch {
      /* ignore storage failures */
    }
  }

  function isSnoozed(versionCode: number, nowMs: number): boolean {
    const snooze = readSnooze();
    return Boolean(snooze && snooze.versionCode === versionCode && snooze.until > nowMs);
  }

  function snooze(metadata: SignedAndroidUpdateMetadata, nowMs: number): AndroidUpdaterSnapshot {
    writeSnooze(metadata.versionCode, nowMs + snoozeMs);
    return emit({ status: 'snoozed', manual: snapshot.manual, metadata });
  }

  function fail(code: string, message: string, metadata?: SignedAndroidUpdateMetadata): AndroidUpdaterSnapshot {
    return emit({ status: 'error', manual: snapshot.manual, metadata, errorCode: code, errorMessage: message });
  }

  async function safeClearPending(): Promise<void> {
    try {
      await native.clearPending();
    } catch {
      /* best effort cleanup */
    }
  }

  async function pendingMatches(metadata: AndroidUpdateMetadata): Promise<boolean> {
    try {
      const pending = await native.getPendingState();
      return Boolean(
        pending?.exists &&
        pending.sha256 === metadata.sha256 &&
        pending.versionCode === metadata.versionCode &&
        pending.versionName === metadata.versionName &&
        pending.packageName === metadata.packageName &&
        pending.sizeBytes === metadata.sizeBytes &&
        pending.minSdk === metadata.minSdk,
      );
    } catch {
      return false;
    }
  }

  async function verifySignature(
    parsed: ParsedMetadata,
  ): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
    const keyId = parsed.signature.keyId;
    const publicKey = trustedPublicKeys[keyId];
    if (!publicKey) {
      return { ok: false, code: 'UNKNOWN_SIGNING_KEY', message: `Unknown update signing key ${keyId}` };
    }
    try {
      const result = await native.verifyMetadataSignature({
        canonical: canonicalMetadataJson(parsed.metadata),
        signature: parsed.signature.value,
        algorithm: parsed.signature.algorithm,
        publicKey,
      });
      if (result?.valid !== true) {
        return { ok: false, code: 'INVALID_SIGNATURE', message: 'Update metadata signature is invalid' };
      }
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        code: 'SIGNATURE_VERIFICATION_FAILED',
        message: nativeErrorMessage(error),
      };
    }
  }

  async function finishSnoozeOrCancel(
    decision: UpdateDecision,
    metadata: SignedAndroidUpdateMetadata,
    errorCode?: string,
  ): Promise<AndroidUpdaterSnapshot> {
    if (decision === 'cancel') {
      await safeClearPending();
      return emit({ status: 'cancelled', manual: snapshot.manual, metadata, errorCode });
    }
    return snooze(metadata, now());
  }

  async function installNow(metadata: SignedAndroidUpdateMetadata): Promise<AndroidUpdaterSnapshot> {
    const blocked = blockingReason();
    if (blocked) {
      return emit({ status: 'deferred', manual: snapshot.manual, metadata, deferredReason: blocked });
    }
    let permission: InstallPermissionState;
    try {
      permission = await native.getInstallPermission();
    } catch (error) {
      return fail(nativeErrorCode(error), nativeErrorMessage(error), metadata);
    }
    if (permission.requiresPermission && !permission.granted) {
      emit({ status: 'awaiting-permission', manual: snapshot.manual, metadata });
      const decision = await requestDecision({
        kind: 'permission',
        metadata,
        message: 'Android needs your permission to install updates from Mourn. Your data is not touched.',
      });
      if (decision === 'cancel') {
        await safeClearPending();
        return emit({ status: 'cancelled', manual: snapshot.manual, metadata });
      }
      if (decision !== 'continue') {
        return snooze(metadata, now());
      }
      try {
        const opened = await native.openInstallPermissionSettings();
        return emit({
          status: opened?.granted ? 'ready-to-install' : 'awaiting-permission',
          manual: snapshot.manual,
          metadata,
        });
      } catch (error) {
        return fail(nativeErrorCode(error), nativeErrorMessage(error), metadata);
      }
    }
    try {
      const result = await native.installPending({ trustedSignerSha256: trustedApkSigners });
      if (!result?.started) {
        return fail('INSTALLER_UNAVAILABLE', 'Could not open the Android installer', metadata);
      }
      return emit({ status: 'installing', manual: snapshot.manual, metadata });
    } catch (error) {
      const code = nativeErrorCode(error);
      if (code === 'INSTALL_PERMISSION_REQUIRED') {
        return emit({ status: 'awaiting-permission', manual: snapshot.manual, metadata });
      }
      if (code === 'NO_PENDING_UPDATE' || code === 'DIGEST_MISMATCH' || code === 'SIGNER_MISMATCH') {
        await safeClearPending();
      }
      return fail(code, nativeErrorMessage(error), metadata);
    }
  }

  async function promptAndInstall(
    metadata: SignedAndroidUpdateMetadata,
    manual: boolean,
  ): Promise<AndroidUpdaterSnapshot> {
    const blocked = blockingReason();
    if (blocked) {
      return emit({ status: 'deferred', manual, metadata, deferredReason: blocked });
    }
    const decision = await requestDecision({
      kind: 'install',
      metadata,
      message: `mourn ${metadata.versionName} is downloaded and verified. Android will ask you to confirm the installation.`,
    });
    if (decision === 'cancel') {
      await safeClearPending();
      return emit({ status: 'cancelled', manual, metadata });
    }
    if (decision !== 'continue') {
      return snooze(metadata, now());
    }
    return installNow(metadata);
  }

  async function downloadUpdate(
    metadata: SignedAndroidUpdateMetadata,
    manual: boolean,
  ): Promise<AndroidUpdaterSnapshot> {
    let attempts = 0;
    let lastCode = 'DOWNLOAD_FAILED';
    let lastMessage = 'Update download failed';

    while (attempts < maxDownloadAttempts) {
      const blocked = blockingReason();
      if (blocked) {
        return emit({ status: 'deferred', manual, metadata, deferredReason: blocked });
      }
      attempts += 1;
      emit({
        status: 'downloading',
        manual,
        metadata,
        progress: { received: 0, total: metadata.sizeBytes, percent: 0 },
      });
      let removeListener: (() => void) | null = null;
      try {
        if (native.addListener) {
          const handle = await native.addListener('downloadProgress', (progress) => {
            const safeProgress: DownloadProgress = {
              received: Math.max(0, Number(progress?.received) || 0),
              total: metadata.sizeBytes,
              percent: Math.max(0, Math.min(100, Number(progress?.percent) || 0)),
            };
            options.onProgress?.(safeProgress);
            emit({ status: 'downloading', manual, metadata, progress: safeProgress });
          });
          if (handle) {
            removeListener = () => {
              void Promise.resolve(handle.remove()).catch(() => {});
            };
          }
        }
        activeDownload = true;
        const downloaded = await native.downloadAndVerify({
          url: metadata.url,
          expectedSha256: metadata.sha256,
          expectedSizeBytes: metadata.sizeBytes,
          packageName: metadata.packageName,
          versionCode: metadata.versionCode,
          versionName: metadata.versionName,
          minSdk: metadata.minSdk,
          trustedSignerSha256: trustedApkSigners,
          allowedHosts: allowedApkHosts,
          maxBytes: ANDROID_MAX_APK_BYTES,
          connectTimeoutMs: ANDROID_DOWNLOAD_CONNECT_TIMEOUT_MS,
          readTimeoutMs: ANDROID_DOWNLOAD_READ_TIMEOUT_MS,
          maxDurationMs: ANDROID_DOWNLOAD_MAX_DURATION_MS,
        });
        activeDownload = false;
        if (
          !downloaded ||
          downloaded.verified !== true ||
          downloaded.packageName !== metadata.packageName ||
          downloaded.versionCode !== metadata.versionCode ||
          downloaded.versionName !== metadata.versionName ||
          downloaded.sha256 !== metadata.sha256 ||
          downloaded.sizeBytes !== metadata.sizeBytes ||
          !Array.isArray(downloaded.signerSha256) ||
          downloaded.signerSha256.length === 0 ||
          downloaded.signerSha256.some((signer) => !trustedApkSigners.includes(String(signer).toLowerCase()))
        ) {
          await safeClearPending();
          return fail('VERIFICATION_FAILED', 'Downloaded update did not pass native verification', metadata);
        }
        if (removeListener) removeListener();
        removeListener = null;
        emit({
          status: 'ready-to-install',
          manual,
          metadata,
          progress: { received: metadata.sizeBytes, total: metadata.sizeBytes, percent: 100 },
        });
        return promptAndInstall(metadata, manual);
      } catch (error) {
        activeDownload = false;
        if (removeListener) removeListener();
        removeListener = null;
        const code = nativeErrorCode(error);
        const message = nativeErrorMessage(error);
        if (code === 'CANCELLED') {
          return emit({ status: 'cancelled', manual, metadata });
        }
        lastCode = code;
        lastMessage = message;
        const permanent = [
          'DIGEST_MISMATCH',
          'SIZE_MISMATCH',
          'SIGNER_MISMATCH',
          'SIGNER_UNTRUSTED',
          'PACKAGE_MISMATCH',
          'VERSION_MISMATCH',
          'DOWNGRADE',
          'DEBUG_APK',
          'INVALID_APK',
          'APK_UNREADABLE',
          'MIN_SDK_MISMATCH',
          'SDK_UNSUPPORTED',
          'HOST_NOT_ALLOWED',
          'INSECURE_URL',
          'INVALID_URL',
          'BAD_REDIRECT',
          'TOO_MANY_REDIRECTS',
          'BAD_CONTENT_TYPE',
          'HTTP_ERROR',
        ];
        if (permanent.includes(code)) {
          await safeClearPending();
          return fail(code, message, metadata);
        }
        const storagePrompt = code === 'INSUFFICIENT_STORAGE';
        const decision = await requestDecision({
          kind: storagePrompt ? 'storage' : 'retry',
          metadata,
          errorCode: code,
          message: storagePrompt
            ? 'Not enough free storage for the update.'
            : 'The update download was interrupted.',
        });
        if (decision === 'cancel') {
          await safeClearPending();
          return emit({ status: 'cancelled', manual, metadata, errorCode: code });
        }
        if (decision !== 'retry' && decision !== 'continue') {
          return snooze(metadata, now());
        }
        if (storagePrompt) {
          try {
            const system = await native.getSystemState();
            if (system.freeStorageBytes < requiredStorageBytes(metadata.sizeBytes)) {
              return fail('INSUFFICIENT_STORAGE', 'Not enough free storage for the update', metadata);
            }
          } catch {
            return fail('INSUFFICIENT_STORAGE', 'Not enough free storage for the update', metadata);
          }
        }
        if (attempts >= maxDownloadAttempts) break;
      }
    }
    await safeClearPending();
    return fail(lastCode, lastMessage, metadata);
  }

  async function runFlow(opts: { manual?: boolean } = {}): Promise<AndroidUpdaterSnapshot> {
    const manual = opts.manual === true;
    const checked = await checkForUpdateInternal({ manual });
    if (checked.status === 'deferred' || checked.status === 'snoozed') return checked;
    if (checked.status !== 'available' || !checked.metadata) return checked;
    const metadata = checked.metadata;
    const blocked = blockingReason();
    if (blocked) {
      return emit({ status: 'deferred', manual, metadata, deferredReason: blocked });
    }

    let pending = false;
    try {
      pending = await pendingMatches(metadata);
    } catch {
      pending = false;
    }

    if (!pending) {
      let system: SystemUpdateState;
      try {
        system = await native.getSystemState();
      } catch (error) {
        return fail(nativeErrorCode(error), nativeErrorMessage(error), metadata);
      }
      if (!system.network.connected) {
        return emit({ status: 'deferred', manual, metadata, deferredReason: 'offline' });
      }
      if (!manual) {
        if (system.network.metered) {
          const decision = await requestDecision({
            kind: 'metered',
            metadata,
            message: `mourn ${metadata.versionName} is ${Math.ceil(metadata.sizeBytes / (1024 * 1024))} MB. Download it over mobile data?`,
          });
          if (decision !== 'continue') return finishSnoozeOrCancel(decision, metadata);
        } else if (!autoDownloadOnUnmetered) {
          const decision = await requestDecision({
            kind: 'available',
            metadata,
            message: `mourn ${metadata.versionName} is available. Download it now?`,
          });
          if (decision !== 'continue') return finishSnoozeOrCancel(decision, metadata);
        }
      } else {
        const decision = await requestDecision({
          kind: 'available',
          metadata,
          message: `mourn ${metadata.versionName} is available. Download it now?`,
        });
        if (decision !== 'continue') return finishSnoozeOrCancel(decision, metadata);
      }

      if (system.freeStorageBytes < requiredStorageBytes(metadata.sizeBytes)) {
        const decision = await requestDecision({
          kind: 'storage',
          metadata,
          errorCode: 'INSUFFICIENT_STORAGE',
          message: 'Not enough free storage for the update.',
        });
        if (decision === 'cancel') {
          await safeClearPending();
          return emit({ status: 'cancelled', manual, metadata, errorCode: 'INSUFFICIENT_STORAGE' });
        }
        if (decision !== 'retry' && decision !== 'continue') {
          return snooze(metadata, now());
        }
        let stillLow = true;
        try {
          const refreshed = await native.getSystemState();
          stillLow = refreshed.freeStorageBytes < requiredStorageBytes(metadata.sizeBytes);
        } catch {
          stillLow = true;
        }
        if (stillLow) {
          return fail('INSUFFICIENT_STORAGE', 'Not enough free storage for the update', metadata);
        }
      }
      return downloadUpdate(metadata, manual);
    }

    return promptAndInstall(metadata, manual);
  }

  async function checkForUpdateInternal(opts: {
    manual?: boolean;
  }): Promise<AndroidUpdaterSnapshot> {
    const manual = opts.manual === true;
    if (checkInFlight) return checkInFlight;

    checkInFlight = (async (): Promise<AndroidUpdaterSnapshot> => {
      emit({ status: 'checking', manual });
      const blocked = blockingReason();
      if (blocked) {
        return emit({ status: 'deferred', manual, deferredReason: blocked });
      }

      const nowMs = now();
      if (!manual) {
        const last = readLastCheck();
        if (last > 0 && nowMs - last < cooldownMs) {
          return emit({ status: 'cooldown', manual });
        }
      }
      writeLastCheck(nowMs);

      if (Object.keys(trustedPublicKeys).length === 0) {
        return fail('NO_TRUSTED_KEYS', 'Android update signing keys are not configured');
      }
      if (trustedApkSigners.length === 0) {
        return fail('NO_TRUSTED_SIGNERS', 'Android update signer configuration is missing');
      }
      const safeEndpoint = validateUpdateEndpoint(endpoint);
      if (!safeEndpoint) {
        return fail('INVALID_ENDPOINT', 'Android update endpoint is not trusted');
      }

      let installed: InstalledAppInfo;
      try {
        installed = await native.getInstalledInfo();
      } catch (error) {
        return fail(nativeErrorCode(error), nativeErrorMessage(error));
      }
      if (installed.packageName !== ANDROID_PACKAGE_NAME) {
        return fail('PACKAGE_MISMATCH', 'Updates are not supported for this application id');
      }
      if (!Number.isSafeInteger(installed.versionCode) || installed.versionCode <= 0) {
        return fail('INSTALLED_INFO_UNAVAILABLE', 'Installed version code is invalid');
      }
      lastInstalledVersionCode = installed.versionCode;
      if (
        !Array.isArray(installed.signerSha256) ||
        installed.signerSha256.length === 0 ||
        installed.signerSha256.some((signer) => !trustedApkSigners.includes(String(signer).toLowerCase()))
      ) {
        return fail('SIGNER_UNTRUSTED', 'Installed app is not signed with a trusted release key');
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ANDROID_METADATA_TIMEOUT_MS);
      let response: MetadataHttpResponse;
      try {
        response = await fetchFn(safeEndpoint, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal,
        });
      } catch {
        return fail('NETWORK_ERROR', 'Could not check for updates');
      } finally {
        clearTimeout(timer);
      }

      if (response.status === 204) {
        return emit({ status: 'current', manual });
      }
      if (response.status !== 200) {
        return fail(`HTTP_${response.status}`, `Update service returned HTTP ${response.status}`);
      }
      const contentType = response.headers?.get('content-type') || '';
      if (!contentType.toLowerCase().includes('application/json')) {
        return fail('MALFORMED_METADATA', 'Update service returned a non-JSON response');
      }
      const contentLength = Number.parseInt(response.headers?.get('content-length') || '', 10);
      if (Number.isFinite(contentLength) && contentLength > ANDROID_METADATA_MAX_BYTES) {
        return fail('MALFORMED_METADATA', 'Update metadata response is too large');
      }
      let bodyText: string;
      try {
        bodyText = await response.text();
      } catch {
        return fail('NETWORK_ERROR', 'Could not read update metadata');
      }
      if (bodyText.length > ANDROID_METADATA_MAX_BYTES) {
        return fail('MALFORMED_METADATA', 'Update metadata response is too large');
      }
      let raw: unknown;
      try {
        raw = JSON.parse(bodyText);
      } catch {
        return fail('MALFORMED_METADATA', 'Update metadata is not valid JSON');
      }

      const parsed = parseMetadataValue(raw, installed, installed.sdkInt, nowMs, allowedApkHosts);
      if (!parsed.ok) {
        if (parsed.code === 'SDK_UNSUPPORTED') {
          return emit({ status: 'current', manual, errorCode: parsed.code, errorMessage: parsed.message });
        }
        return fail(parsed.code, parsed.message);
      }

      const signatureResult = await verifySignature(parsed.value);
      if (!signatureResult.ok) {
        return fail(signatureResult.code, signatureResult.message);
      }

      const metadata = parsed.value.metadata;
      const signedMetadata: SignedAndroidUpdateMetadata = {
        ...metadata,
        signature: parsed.value.signature,
      };
      if (metadata.versionCode <= installed.versionCode) {
        return emit({ status: 'current', manual, metadata: signedMetadata });
      }

      if (!manual && isSnoozed(metadata.versionCode, nowMs)) {
        return emit({ status: 'snoozed', manual, metadata: signedMetadata });
      }
      if (manual) clearSnooze();

      return emit({ status: 'available', manual, metadata: signedMetadata });
    })();

    try {
      return await checkInFlight;
    } finally {
      checkInFlight = null;
    }
  }

  async function checkForUpdate(opts: { manual?: boolean } = {}): Promise<AndroidUpdaterSnapshot> {
    const checked = await checkForUpdateInternal(opts);
    if (checked.status === 'available' && checked.metadata && !opts.manual) {
      const pending = await pendingMatches(checked.metadata);
      if (pending) {
        return emit({ status: 'available', manual: false, metadata: checked.metadata });
      }
    }
    return checked;
  }

  async function onResumeInternal(): Promise<AndroidUpdaterSnapshot> {
    const previous = snapshot;
    let installed: InstalledAppInfo | null = null;
    try {
      installed = await native.getInstalledInfo();
    } catch {
      installed = null;
    }
    let pending: PendingDownloadInfo = { exists: false };
    try {
      pending = await native.getPendingState();
    } catch {
      pending = { exists: false };
    }
    if (
      installed &&
      pending?.exists &&
      typeof pending.versionCode === 'number' &&
      installed.versionCode >= pending.versionCode
    ) {
      await safeClearPending();
      clearSnooze();
      options.onInstallResult?.({
        previousVersionCode: lastInstalledVersionCode ?? 0,
        installedVersionCode: installed.versionCode,
        updated: true,
      });
      lastInstalledVersionCode = installed.versionCode;
      return emit({
        status: 'installed',
        manual: previous.manual,
        metadata: previous.metadata,
      });
    }

    if (previous.status === 'awaiting-permission' && previous.metadata) {
      try {
        const permission = await native.getInstallPermission();
        if (permission.granted) return promptAndInstall(previous.metadata, previous.manual);
      } catch {
        /* remain awaiting permission; never claim success */
      }
      return snapshot;
    }

    if (previous.status === 'installing' && previous.metadata) {
      const decision = await requestDecision({
        kind: 'retry',
        metadata: previous.metadata,
        errorCode: 'INSTALL_CANCELLED',
        message: 'The update was not installed. Try again?',
      });
      if (decision === 'retry' || decision === 'continue') {
        return installNow(previous.metadata);
      }
      return finishSnoozeOrCancel(decision, previous.metadata, 'INSTALL_CANCELLED');
    }

    const blocked = blockingReason();
    if (blocked) {
      return emit({ status: 'deferred', manual: false, deferredReason: blocked, metadata: previous.metadata });
    }
    return runFlow({ manual: false });
  }

  async function onResume(): Promise<AndroidUpdaterSnapshot> {
    if (resumeInFlight) return resumeInFlight;
    resumeInFlight = onResumeInternal();
    try {
      return await resumeInFlight;
    } finally {
      resumeInFlight = null;
    }
  }

  async function cancel(): Promise<AndroidUpdaterSnapshot> {
    if (activeDownload || snapshot.status === 'downloading') {
      activeDownload = false;
      try {
        await native.cancelDownload();
      } catch {
        /* native cancel is best effort; the download call still rejects */
      }
    }
    return emit({ status: 'cancelled', manual: snapshot.manual, metadata: snapshot.metadata, errorCode: 'CANCELLED' });
  }

  async function clearPending(): Promise<AndroidUpdaterSnapshot> {
    await safeClearPending();
    clearSnooze();
    return emit({ status: 'idle', manual: snapshot.manual });
  }

  async function start(): Promise<AndroidUpdaterSnapshot> {
    if (!lifecycleStarted && options.lifecycle) {
      lifecycleStarted = true;
      try {
        const remove = await options.lifecycle.onResume(() => {
          void onResume();
        });
        removeLifecycle = remove;
      } catch {
        /* lifecycle registration failure must not crash boot */
      }
    }
    return onResume();
  }

  function stop(): void {
    if (removeLifecycle) {
      try {
        removeLifecycle();
      } catch {
        /* ignore */
      }
      removeLifecycle = null;
    }
    lifecycleStarted = false;
  }

  return {
    start,
    stop,
    getState,
    subscribe,
    checkForUpdate,
    runUpdateFlow: runFlow,
    onResume,
    cancel,
    clearPending,
  };
}

interface CapacitorPluginLike {
  getInstalledInfo(): Promise<InstalledAppInfo>;
  getSystemState(): Promise<SystemUpdateState>;
  verifyMetadataSignature(input: SignatureVerifyRequest): Promise<{ valid: boolean }>;
  downloadAndVerify(input: DownloadRequest): Promise<VerifiedDownload>;
  cancelDownload(): Promise<void>;
  getPendingState(): Promise<PendingDownloadInfo>;
  installPending(input: { trustedSignerSha256: string[] }): Promise<{ started: boolean }>;
  clearPending(): Promise<void>;
  getInstallPermission(): Promise<InstallPermissionState>;
  openInstallPermissionSettings(): Promise<{ opened: boolean; granted?: boolean }>;
  addListener(
    event: string,
    callback: (data: DownloadProgress) => void,
  ): Promise<{ remove(): Promise<void> | void }>;
}

async function createCapacitorNative(): Promise<AndroidUpdatesNative> {
  const { registerPlugin } = await import('@capacitor/core');
  const plugin = registerPlugin<CapacitorPluginLike>('AndroidUpdates');
  return {
    getInstalledInfo: () => plugin.getInstalledInfo(),
    getSystemState: () => plugin.getSystemState(),
    verifyMetadataSignature: (input) => plugin.verifyMetadataSignature(input),
    downloadAndVerify: (input) => plugin.downloadAndVerify(input),
    cancelDownload: () => plugin.cancelDownload(),
    getPendingState: () => plugin.getPendingState(),
    installPending: (input) => plugin.installPending(input),
    clearPending: () => plugin.clearPending(),
    getInstallPermission: () => plugin.getInstallPermission(),
    openInstallPermissionSettings: () => plugin.openInstallPermissionSettings(),
    addListener: async (event, callback) => {
      const handle = await plugin.addListener(event, callback);
      return { remove: () => handle.remove() };
    },
  };
}

/**
 * Boot entry point for the packaged Android app. The lead integration calls
 * this from src/boot/mobileRuntime.ts with the app's blocking-state provider
 * (calls / onboarding / unsaved edits) and optional UI prompt override.
 *
 * Not used on web or desktop.
 */
export async function startAndroidUpdater(
  options: Omit<AndroidUpdaterOptions, 'native' | 'lifecycle'> = {},
): Promise<AndroidUpdaterController | null> {
  if (!isMobileBuild || !isCapacitorRuntime()) return null;
  const native = await createCapacitorNative();
  const lifecycle = {
    async onResume(listener: () => void): Promise<() => void> {
      const { App } = await import('@capacitor/app');
      const handle = await App.addListener('appStateChange', (state: { isActive: boolean }) => {
        if (state.isActive) listener();
      });
      return () => {
        void handle.remove();
      };
    },
  };
  const controller = createAndroidUpdater({ ...options, native, lifecycle });
  await controller.start();
  return controller;
}

export default {
  createAndroidUpdater,
  startAndroidUpdater,
};
