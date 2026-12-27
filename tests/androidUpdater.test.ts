import { beforeEach, describe, expect, test, vi } from 'vitest';
import nodeCrypto from 'node:crypto';
import {
  ANDROID_PACKAGE_NAME,
  ANDROID_TRUSTED_SIGNER_SHA256,
  canonicalMetadataJson,
  createAndroidUpdater,
  parseTrustedPublicKeys,
  validateUpdateEndpoint,
  validateUpdateUrl,
  type AndroidUpdatesNative,
  type AndroidUpdateMetadata,
  type BlockingState,
  type DownloadProgress,
  type DownloadRequest,
  type FetchLike,
  type InstalledAppInfo,
  type InstallPermissionState,
  type MetadataHttpResponse,
  type PendingDownloadInfo,
  type SignedAndroidUpdateMetadata,
  type SystemUpdateState,
  type UpdateDecision,
  type UpdatePrompt,
} from '../src/services/androidUpdater';

const NOW = Date.parse('2026-12-27T12:00:00.000Z');
const TRUSTED_SIGNER = ANDROID_TRUSTED_SIGNER_SHA256[0]!;
const SHA = 'a'.repeat(64);
const SIGNATURE_VALUE = 'A'.repeat(80);

function makeMetadata(overrides: Partial<AndroidUpdateMetadata> = {}): AndroidUpdateMetadata {
  return {
    packageName: ANDROID_PACKAGE_NAME,
    versionCode: 1060004,
    versionName: '1.6.4',
    minSdk: 24,
    url: 'https://github.com/crossx256/mourn/releases/download/v1.6.4/Mourn-mobile-1.6.4.apk',
    sizeBytes: 12_345_678,
    sha256: SHA,
    publishedAt: '2026-12-20T10:00:00.000Z',
    expiresAt: new Date(NOW + 60 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

function signedMetadata(overrides: Partial<AndroidUpdateMetadata> = {}): SignedAndroidUpdateMetadata {
  return {
    ...makeMetadata(overrides),
    signature: {
      algorithm: 'ECDSA-P256-SHA256',
      keyId: 'android-update-v1',
      value: SIGNATURE_VALUE,
    },
  };
}

function jsonResponse(status: number, body: unknown): MetadataHttpResponse {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name: string) => {
        const lowered = name.toLowerCase();
        if (lowered === 'content-type') return 'application/json; charset=utf-8';
        if (lowered === 'content-length') return String(text.length);
        return null;
      },
    },
    text: async () => text,
  };
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

interface Harness {
  native: AndroidUpdatesNative;
  installed: InstalledAppInfo;
  system: SystemUpdateState;
  permission: InstallPermissionState;
  pending: PendingDownloadInfo;
  blocking: BlockingState;
  decisions: UpdateDecision[];
  prompts: UpdatePrompt[];
  progress: DownloadProgress[];
  fetchMock: ReturnType<typeof vi.fn>;
  downloadRequest: DownloadRequest | null;
  emitProgress: (p: DownloadProgress) => void;
  updater: ReturnType<typeof createAndroidUpdater>;
  installResults: Array<{ previousVersionCode: number; installedVersionCode: number; updated: boolean }>;
}

function makeHarness(opts: {
  metadata?: SignedAndroidUpdateMetadata;
  fetchStatus?: number;
  fetchBody?: unknown;
  download?: (req: DownloadRequest) => Promise<{
    verified: boolean;
    packageName: string;
    versionCode: number;
    versionName: string;
    sha256: string;
    sizeBytes: number;
    signerSha256: string[];
  }>;
  decisions?: UpdateDecision[];
  fetchFn?: FetchLike;
  trustedPublicKeys?: Record<string, string>;
  endpoint?: string;
  now?: () => number;
  autoDownloadOnUnmetered?: boolean;
  verifySignature?: (input: { canonical: string; signature: string; algorithm: string; publicKey: string }) => Promise<{ valid: boolean }>;
} = {}): Harness {
  const metadata = opts.metadata ?? signedMetadata();
  const installed: InstalledAppInfo = {
    packageName: ANDROID_PACKAGE_NAME,
    versionCode: metadata.versionCode - 1,
    versionName: '1.6.3',
    sdkInt: 34,
    signerSha256: [TRUSTED_SIGNER],
  };
  const system: SystemUpdateState = {
    network: { connected: true, metered: false },
    freeStorageBytes: 500 * 1024 * 1024,
    installPermission: { granted: true, requiresPermission: true },
  };
  const permission: InstallPermissionState = { granted: true, requiresPermission: true };
  let pending: PendingDownloadInfo = { exists: false };
  const blocking: BlockingState = { inCall: false, onboarding: false, unsavedEdits: false };
  const decisions = [...(opts.decisions ?? [])];
  const prompts: UpdatePrompt[] = [];
  const progress: DownloadProgress[] = [];
  const installResults: Harness['installResults'] = [];
  const storage = memoryStorage();
  let progressCallback: ((p: DownloadProgress) => void) | null = null;
  const harness = {} as Harness;
  harness.downloadRequest = null;

  const fetchMock = vi.fn(async () => {
    if (opts.fetchFn) return opts.fetchFn('https://mourn.live/api/v1/updates/android/stable', {} as RequestInit);
    if (opts.fetchStatus !== undefined) return jsonResponse(opts.fetchStatus, opts.fetchBody ?? '');
    return jsonResponse(200, metadata);
  });

  const download =
    opts.download ||
    (async (req: DownloadRequest) => {
      if (progressCallback) progressCallback({ received: req.expectedSizeBytes / 2, total: req.expectedSizeBytes, percent: 50 });
      return {
        verified: true,
        packageName: req.packageName,
        versionCode: req.versionCode,
        versionName: req.versionName,
        sha256: req.expectedSha256,
        sizeBytes: req.expectedSizeBytes,
        signerSha256: [TRUSTED_SIGNER],
      };
    });

  const native: AndroidUpdatesNative = {
    getInstalledInfo: vi.fn(async () => ({ ...harness.installed, signerSha256: [...harness.installed.signerSha256] })),
    getSystemState: vi.fn(async () => ({
      network: { ...harness.system.network },
      freeStorageBytes: harness.system.freeStorageBytes,
      installPermission: { ...harness.permission },
    })),
    verifyMetadataSignature: vi.fn(opts.verifySignature || (async () => ({ valid: true }))),
    downloadAndVerify: vi.fn(async (req: DownloadRequest) => {
      harness.downloadRequest = req;
      return download(req);
    }),
    cancelDownload: vi.fn(async () => {}),
    getPendingState: vi.fn(async () => ({ ...harness.pending })),
    installPending: vi.fn(async () => ({ started: true })),
    clearPending: vi.fn(async () => {
      pending = { exists: false };
      harness.pending = pending;
    }),
    getInstallPermission: vi.fn(async () => ({ ...harness.permission })),
    openInstallPermissionSettings: vi.fn(async () => ({ opened: true })),
    addListener: vi.fn(async (_event, callback) => {
      progressCallback = callback;
      return { remove: vi.fn(async () => {}) };
    }),
  };

  const baseNow = opts.now || (() => NOW);
  const updater = createAndroidUpdater({
    native,
    fetchFn: fetchMock as unknown as FetchLike,
    storage,
    now: baseNow,
    trustedPublicKeys: opts.trustedPublicKeys ?? { 'android-update-v1': 'A'.repeat(88) },
    endpoint: opts.endpoint ?? 'https://mourn.live/api/v1/updates/android/stable',
    getBlockingState: () => ({ ...harness.blocking }),
    requestDecision: async (prompt) => {
      prompts.push(prompt);
      return decisions.shift() ?? 'continue';
    },
    onProgress: (p) => progress.push(p),
    onInstallResult: (result) => installResults.push(result),
    autoDownloadOnUnmetered: opts.autoDownloadOnUnmetered,
  });

  Object.assign(harness, {
    native,
    installed,
    system,
    permission,
    pending,
    blocking,
    decisions,
    prompts,
    progress,
    fetchMock,
    emitProgress: (p: DownloadProgress) => progressCallback?.(p),
    updater,
    installResults,
  });
  return harness;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('metadata and URL validation', () => {
  test('canonical metadata JSON matches the backend field order', () => {
    const canonical = canonicalMetadataJson(makeMetadata());
    expect(canonical).toBe(
      '{"expiresAt":"2026-12-27T13:00:00.000Z","minSdk":24,"packageName":"bio.mourn.mobile","publishedAt":"2026-12-20T10:00:00.000Z","sha256":"' +
        SHA +
        '","sizeBytes":12345678,"url":"https://github.com/crossx256/mourn/releases/download/v1.6.4/Mourn-mobile-1.6.4.apk","versionCode":1060004,"versionName":"1.6.4"}',
    );
  });

  test('trusted public keys parse comma and JSON forms and reject garbage', () => {
    const key = 'B'.repeat(88);
    expect(parseTrustedPublicKeys(`k1:${key},bad`)).toEqual({ k1: key });
    expect(parseTrustedPublicKeys(JSON.stringify({ k2: key }))).toEqual({ k2: key });
    expect(parseTrustedPublicKeys('not a key')).toEqual({});
    expect(parseTrustedPublicKeys('')).toEqual({});
  });

  test('endpoint and APK URL restrictions enforce HTTPS and trusted origins', () => {
    expect(validateUpdateEndpoint('https://mourn.live/api/v1/updates/android/stable')).toBeTruthy();
    expect(validateUpdateEndpoint('http://mourn.live/api/v1/updates/android/stable')).toBeNull();
    expect(validateUpdateEndpoint('https://evil.example/api/v1/updates/android/stable')).toBeNull();
    expect(validateUpdateEndpoint('https://mourn.live/other')).toBeNull();
    expect(validateUpdateUrl(makeMetadata().url, ['github.com'])).toBeTruthy();
    expect(validateUpdateUrl('http://github.com/x.apk', ['github.com'])).toBeNull();
    expect(validateUpdateUrl('https://github.com.evil.example/x.apk', ['github.com'])).toBeNull();
    expect(validateUpdateUrl('https://github.com/crossx256/mourn/releases/latest/download/x.apk', ['github.com'])).toBeNull();
    expect(validateUpdateUrl('https://github.com/x.apk?token=1', ['github.com'])).toBeNull();
    expect(validateUpdateUrl('https://user@github.com/x.apk', ['github.com'])).toBeNull();
  });
});

describe('update checks', () => {
  test('returns current on 204 (no eligible published APK)', async () => {
    const h = makeHarness({ fetchStatus: 204 });
    const result = await h.updater.checkForUpdate({ manual: true });
    expect(result.status).toBe('current');
    expect(h.native.downloadAndVerify).not.toHaveBeenCalled();
  });

  test('malformed, expired, wrongly signed and unknown-key metadata never offer an update', async () => {
    let h = makeHarness({ fetchStatus: 200, fetchBody: '{not json' });
    expect((await h.updater.checkForUpdate({ manual: true })).status).toBe('error');
    expect(h.updater.getState().errorCode).toBe('MALFORMED_METADATA');

    h = makeHarness({ metadata: signedMetadata({ expiresAt: new Date(NOW - 1000).toISOString() }) });
    let result = await h.updater.checkForUpdate({ manual: true });
    expect(result.status).toBe('error');
    expect(result.errorCode).toBe('EXPIRED_METADATA');

    h = makeHarness({
      verifySignature: async () => ({ valid: false }),
    });
    result = await h.updater.checkForUpdate({ manual: true });
    expect(result.status).toBe('error');
    expect(result.errorCode).toBe('INVALID_SIGNATURE');

    const unknownKeyMetadata = signedMetadata();
    unknownKeyMetadata.signature.keyId = 'other-key';
    h = makeHarness({ metadata: unknownKeyMetadata });
    result = await h.updater.checkForUpdate({ manual: true });
    expect(result.status).toBe('error');
    expect(result.errorCode).toBe('UNKNOWN_SIGNING_KEY');
  });

  test('metadata detached signature verifies against a real P-256 key using canonical JSON', async () => {
    const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const metadata = makeMetadata();
    const canonical = canonicalMetadataJson(metadata);
    const signature = nodeCrypto
      .sign('sha256', Buffer.from(canonical, 'utf8'), { key: privateKey, dsaEncoding: 'der' })
      .toString('base64');
    const signed: SignedAndroidUpdateMetadata = {
      ...metadata,
      signature: { algorithm: 'ECDSA-P256-SHA256', keyId: 'k1', value: signature },
    };
    const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const h = makeHarness({
      metadata: signed,
      trustedPublicKeys: { k1: spki },
      verifySignature: async (input) => ({
        valid: nodeCrypto.verify(
          'sha256',
          Buffer.from(input.canonical, 'utf8'),
          { key: nodeCrypto.createPublicKey({ key: Buffer.from(input.publicKey, 'base64'), format: 'der', type: 'spki' }), dsaEncoding: 'der' },
          Buffer.from(input.signature, 'base64'),
        ),
      }),
    });
    const result = await h.updater.checkForUpdate({ manual: true });
    expect(result.status).toBe('available');

    // Flipping a signed field after issuance must fail verification.
    const tampered: SignedAndroidUpdateMetadata = {
      ...signed,
      versionCode: signed.versionCode + 100,
      signature: { ...signed.signature, value: signature },
    };
    const ht = makeHarness({
      metadata: tampered,
      trustedPublicKeys: { k1: spki },
      verifySignature: async (input) => ({
        valid: nodeCrypto.verify(
          'sha256',
          Buffer.from(input.canonical, 'utf8'),
          { key: nodeCrypto.createPublicKey({ key: Buffer.from(input.publicKey, 'base64'), format: 'der', type: 'spki' }), dsaEncoding: 'der' },
          Buffer.from(input.signature, 'base64'),
        ),
      }),
    });
    const failed = await ht.updater.checkForUpdate({ manual: true });
    expect(failed.status).toBe('error');
    expect(failed.errorCode).toBe('INVALID_SIGNATURE');
  });

  test('downgrade and same-version metadata are not offered', async () => {
    let h = makeHarness({ metadata: signedMetadata({ versionCode: 1060003, versionName: '1.6.3' }) });
    h.installed.versionCode = 1060003;
    h.installed.versionName = '1.6.3';
    let result = await h.updater.checkForUpdate({ manual: true });
    expect(result.status).toBe('current');
    expect(h.native.downloadAndVerify).not.toHaveBeenCalled();

    h = makeHarness({ metadata: signedMetadata({ versionCode: 1060000, versionName: '1.6.0' }) });
    h.installed.versionCode = 1060003;
    result = await h.updater.checkForUpdate({ manual: true });
    expect(result.status).toBe('current');
  });

  test('wrong package, untrusted installed signer, incompatible SDK, bad URL and bad sizes are rejected', async () => {
    let h = makeHarness({ metadata: signedMetadata({ packageName: 'com.evil.app' }) });
    expect((await h.updater.checkForUpdate({ manual: true })).errorCode).toBe('PACKAGE_MISMATCH');

    h = makeHarness();
    h.installed.signerSha256 = ['0'.repeat(64)];
    expect((await h.updater.checkForUpdate({ manual: true })).errorCode).toBe('SIGNER_UNTRUSTED');
    expect(h.fetchMock).not.toHaveBeenCalled();

    h = makeHarness({ metadata: signedMetadata({ minSdk: 99 }) });
    let result = await h.updater.checkForUpdate({ manual: true });
    expect(result.status).toBe('current');
    expect(result.errorCode).toBe('SDK_UNSUPPORTED');

    h = makeHarness({
      metadata: signedMetadata({ url: 'https://github.com.evil.example/Mourn-mobile-1.6.4.apk' }),
    });
    expect((await h.updater.checkForUpdate({ manual: true })).errorCode).toBe('INVALID_URL');

    h = makeHarness({ metadata: signedMetadata({ sizeBytes: 500 }) });
    expect((await h.updater.checkForUpdate({ manual: true })).errorCode).toBe('INVALID_SIZE');

    h = makeHarness({ metadata: signedMetadata({ sha256: 'short' }) });
    expect((await h.updater.checkForUpdate({ manual: true })).errorCode).toBe('INVALID_DIGEST');
  });

  test('untrusted endpoint and missing trusted keys fail closed without fetching', async () => {
    let h = makeHarness({ endpoint: 'http://mourn.live/api/v1/updates/android/stable' });
    let result = await h.updater.checkForUpdate({ manual: true });
    expect(result.errorCode).toBe('INVALID_ENDPOINT');
    expect(h.fetchMock).not.toHaveBeenCalled();

    h = makeHarness({ trustedPublicKeys: {} });
    result = await h.updater.checkForUpdate({ manual: true });
    expect(result.errorCode).toBe('NO_TRUSTED_KEYS');
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  test('automatic check is nonblocking, cooldown-gated, and manual check bypasses cooldown', async () => {
    let clock = NOW;
    const h = makeHarness({ now: () => clock });
    let result = await h.updater.runUpdateFlow();
    expect(result.status).not.toBe('cooldown');
    expect(h.fetchMock).toHaveBeenCalledTimes(1);

    result = await h.updater.checkForUpdate();
    expect(result.status).toBe('cooldown');
    expect(h.fetchMock).toHaveBeenCalledTimes(1);

    clock = NOW + 7 * 60 * 60 * 1000;
    const manualMetadata = makeMetadata({ expiresAt: new Date(clock + 60 * 60 * 1000).toISOString() });
    const h2 = makeHarness({ metadata: signedMetadata(manualMetadata), now: () => clock });
    await h2.updater.checkForUpdate();
    expect(h2.fetchMock).toHaveBeenCalledTimes(1);
    await h2.updater.checkForUpdate({ manual: true });
    expect(h2.fetchMock).toHaveBeenCalledTimes(2);
  });

  test('concurrent checks share one in-flight request', async () => {
    let resolveFetch: ((value: MetadataHttpResponse) => void) | null = null;
    const pendingFetch = new Promise<MetadataHttpResponse>((resolve) => {
      resolveFetch = resolve;
    });
    const h = makeHarness({
      fetchFn: () => pendingFetch,
    });
    const first = h.updater.checkForUpdate({ manual: true });
    const second = h.updater.checkForUpdate({ manual: true });
    await vi.waitFor(() => expect(h.fetchMock).toHaveBeenCalledTimes(1));
    resolveFetch?.(jsonResponse(200, signedMetadata()));
    const [a, b] = await Promise.all([first, second]);
    expect(a.status).toBe('available');
    expect(b.status).toBe('available');
    expect(h.fetchMock).toHaveBeenCalledTimes(1);
  });

  test('defers during calls, onboarding and unsaved edits without fetching', async () => {
    for (const [flag, reason] of [
      ['inCall', 'call'],
      ['onboarding', 'onboarding'],
      ['unsavedEdits', 'unsaved-edits'],
    ] as const) {
      const h = makeHarness();
      h.blocking[flag] = true;
      const result = await h.updater.runUpdateFlow();
      expect(result.status).toBe('deferred');
      expect(result.deferredReason).toBe(reason);
      expect(h.fetchMock).not.toHaveBeenCalled();
      expect(h.native.downloadAndVerify).not.toHaveBeenCalled();
    }
  });
});

describe('automatic download and installer handoff', () => {
  test('unmetered auto flow downloads, reports progress, then asks before system installer', async () => {
    const h = makeHarness();
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('installing');
    expect(h.prompts.map((p) => p.kind)).toEqual(['install']);
    expect(h.native.downloadAndVerify).toHaveBeenCalledTimes(1);
    expect(h.native.installPending).toHaveBeenCalledWith({ trustedSignerSha256: ANDROID_TRUSTED_SIGNER_SHA256 });
    const request = h.downloadRequest!;
    expect(request.allowedHosts).toContain('github.com');
    expect(request.maxBytes).toBeLessThanOrEqual(300 * 1024 * 1024);
    expect(request.maxDurationMs).toBeLessThanOrEqual(15 * 60 * 1000);
    expect(request.trustedSignerSha256).toEqual(ANDROID_TRUSTED_SIGNER_SHA256);
    expect(h.progress.length).toBeGreaterThan(0);
  });

  test('metered network asks before downloading; later snoozes without downloading', async () => {
    let clock = NOW;
    const h = makeHarness({
      decisions: ['later'],
      now: () => clock,
      metadata: signedMetadata({ expiresAt: new Date(NOW + 25 * 60 * 60 * 1000).toISOString() }),
    });
    h.system.network.metered = true;
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('snoozed');
    expect(h.prompts[0]?.kind).toBe('metered');
    expect(h.native.downloadAndVerify).not.toHaveBeenCalled();

    // After cooldown, the stored snooze still suppresses automatic nagging.
    clock = NOW + 7 * 60 * 60 * 1000;
    const autoAgain = await h.updater.runUpdateFlow();
    expect(autoAgain.status).toBe('snoozed');
    expect(h.prompts).toHaveLength(1);
  });

  test('metered network proceeds when the user agrees', async () => {
    const h = makeHarness({ decisions: ['continue', 'continue'] });
    h.system.network.metered = true;
    const result = await h.updater.runUpdateFlow();
    expect(h.prompts.map((p) => p.kind)).toEqual(['metered', 'install']);
    expect(result.status).toBe('installing');
    expect(h.native.installPending).toHaveBeenCalledTimes(1);
  });

  test('autoDownloadOnUnmetered=false asks instead of downloading silently', async () => {
    const h = makeHarness({ autoDownloadOnUnmetered: false, decisions: ['later'] });
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('snoozed');
    expect(h.prompts[0]?.kind).toBe('available');
    expect(h.native.downloadAndVerify).not.toHaveBeenCalled();
  });

  test('install is never silent: later keeps pending and does not call installer', async () => {
    const h = makeHarness({ decisions: ['later'] });
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('snoozed');
    expect(h.native.downloadAndVerify).toHaveBeenCalledTimes(1);
    expect(h.native.installPending).not.toHaveBeenCalled();
    expect(h.native.clearPending).not.toHaveBeenCalled();
  });

  test('cancel at install prompt clears the downloaded file and never installs', async () => {
    const h = makeHarness({ decisions: ['cancel'] });
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('cancelled');
    expect(h.native.clearPending).toHaveBeenCalled();
    expect(h.native.installPending).not.toHaveBeenCalled();
  });

  test('defers installer during call even after download completes', async () => {
    const h = makeHarness();
    const original = h.native.downloadAndVerify;
    h.native.downloadAndVerify = vi.fn(async (req: DownloadRequest) => {
      h.blocking.inCall = true;
      return original(req);
    });
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('deferred');
    expect(result.deferredReason).toBe('call');
    expect(h.prompts.map((p) => p.kind)).not.toContain('install');
    expect(h.native.installPending).not.toHaveBeenCalled();
  });

  test('offline defers without downloading', async () => {
    const h = makeHarness();
    h.system.network.connected = false;
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('deferred');
    expect(result.deferredReason).toBe('offline');
    expect(h.native.downloadAndVerify).not.toHaveBeenCalled();
  });

  test('low storage is handled with storage prompt and recovers only after space is freed', async () => {
    let h = makeHarness({ decisions: ['later'] });
    h.system.freeStorageBytes = 1024;
    let result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('snoozed');
    expect(h.prompts[0]?.kind).toBe('storage');
    expect(h.native.downloadAndVerify).not.toHaveBeenCalled();

    h = makeHarness({ decisions: ['retry'] });
    h.system.freeStorageBytes = 1024;
    result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('error');
    expect(result.errorCode).toBe('INSUFFICIENT_STORAGE');
    expect(h.native.downloadAndVerify).not.toHaveBeenCalled();
  });

  test('reuses an already verified pending download without re-downloading', async () => {
    const metadata = signedMetadata();
    const h = makeHarness({ metadata });
    h.pending = {
      exists: true,
      sha256: metadata.sha256,
      versionCode: metadata.versionCode,
      versionName: metadata.versionName,
      packageName: metadata.packageName,
      sizeBytes: metadata.sizeBytes,
      minSdk: metadata.minSdk,
    };
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('installing');
    expect(h.native.downloadAndVerify).not.toHaveBeenCalled();
    expect(h.native.installPending).toHaveBeenCalledTimes(1);
  });
});

describe('download failures, tamper, retries and cancellation', () => {
  test('tampered APK (digest/size/signer mismatch) fails closed and clears pending', async () => {
    for (const code of ['DIGEST_MISMATCH', 'SIZE_MISMATCH', 'SIGNER_MISMATCH', 'TRUNCATED']) {
      const err = { code, message: 'verification failed' };
      const h = makeHarness({
        download: async () => {
          throw err;
        },
      });
      const result = await h.updater.runUpdateFlow();
      if (code === 'TRUNCATED') {
        // Unknown native failure is treated as retryable; default decision is continue->retry once then error.
        expect(result.status).toBe('error');
      } else {
        expect(result.status).toBe('error');
        expect(result.errorCode).toBe(code);
      }
      expect(h.native.installPending).not.toHaveBeenCalled();
      expect(h.native.clearPending).toHaveBeenCalled();
    }
  });

  test('truncated download result is rejected before any installer handoff', async () => {
    const h = makeHarness({
      download: async (req) => ({
        verified: true,
        packageName: req.packageName,
        versionCode: req.versionCode,
        versionName: req.versionName,
        sha256: req.expectedSha256,
        sizeBytes: req.expectedSizeBytes - 4096,
        signerSha256: [TRUSTED_SIGNER],
      }),
    });
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('error');
    expect(result.errorCode).toBe('VERIFICATION_FAILED');
    expect(h.native.installPending).not.toHaveBeenCalled();
    expect(h.native.clearPending).toHaveBeenCalled();
  });

  test('unexpected downloaded signer or package result fails verification', async () => {
    let h = makeHarness({
      download: async (req) => ({
        verified: true,
        packageName: req.packageName,
        versionCode: req.versionCode,
        versionName: req.versionName,
        sha256: req.expectedSha256,
        sizeBytes: req.expectedSizeBytes,
        signerSha256: ['f'.repeat(64)],
      }),
    });
    let result = await h.updater.runUpdateFlow();
    expect(result.errorCode).toBe('VERIFICATION_FAILED');
    expect(h.native.installPending).not.toHaveBeenCalled();

    h = makeHarness({
      download: async (req) => ({
        verified: true,
        packageName: 'com.evil.app',
        versionCode: req.versionCode,
        versionName: req.versionName,
        sha256: req.expectedSha256,
        sizeBytes: req.expectedSizeBytes,
        signerSha256: [TRUSTED_SIGNER],
      }),
    });
    result = await h.updater.runUpdateFlow();
    expect(result.errorCode).toBe('VERIFICATION_FAILED');
  });

  test('network interruption retries after user retry and succeeds', async () => {
    let calls = 0;
    const h = makeHarness({
      decisions: ['retry', 'continue'],
      download: async (req) => {
        calls += 1;
        if (calls === 1) throw { code: 'NETWORK_ERROR', message: 'interrupted' };
        return {
          verified: true,
          packageName: req.packageName,
          versionCode: req.versionCode,
          versionName: req.versionName,
          sha256: req.expectedSha256,
          sizeBytes: req.expectedSizeBytes,
          signerSha256: [TRUSTED_SIGNER],
        };
      },
    });
    const result = await h.updater.runUpdateFlow();
    expect(calls).toBe(2);
    expect(h.prompts.map((p) => p.kind)).toEqual(['retry', 'install']);
    expect(result.status).toBe('installing');
  });

  test('network interruption followed by later snoozes without installing', async () => {
    const h = makeHarness({
      decisions: ['later'],
      download: async () => {
        throw { code: 'NETWORK_ERROR', message: 'interrupted' };
      },
    });
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('snoozed');
    expect(h.native.installPending).not.toHaveBeenCalled();
  });

  test('cancel aborts an in-flight download and cleans up', async () => {
    let rejectDownload: ((error: unknown) => void) | null = null;
    const h = makeHarness({
      decisions: ['continue'],
      download: () =>
        new Promise((_, reject) => {
          rejectDownload = reject;
        }),
    });
    const flow = h.updater.runUpdateFlow({ manual: true });
    await vi.waitFor(() => expect(h.native.downloadAndVerify).toHaveBeenCalledTimes(1));
    await h.updater.cancel();
    expect(h.native.cancelDownload).toHaveBeenCalledTimes(1);
    expect(h.updater.getState().status).toBe('cancelled');
    rejectDownload?.({ code: 'CANCELLED', message: 'Download cancelled' });
    const result = await flow;
    expect(result.status).toBe('cancelled');
    expect(h.native.installPending).not.toHaveBeenCalled();
  });
});

describe('install permission, return and recheck', () => {
  test('per-source install permission is requested only when needed and denial does not install', async () => {
    const h = makeHarness({ decisions: ['continue', 'later'] });
    h.permission = { granted: false, requiresPermission: true };
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('snoozed');
    expect(h.prompts.map((p) => p.kind)).toEqual(['install', 'permission']);
    expect(h.native.openInstallPermissionSettings).not.toHaveBeenCalled();
    expect(h.native.installPending).not.toHaveBeenCalled();
  });

  test('opening permission settings waits for return, then continues only after grant', async () => {
    const h = makeHarness({ decisions: ['continue', 'continue', 'continue'] });
    h.permission = { granted: false, requiresPermission: true };
    const result = await h.updater.runUpdateFlow();
    expect(result.status).toBe('awaiting-permission');
    expect(h.native.openInstallPermissionSettings).toHaveBeenCalledTimes(1);
    expect(h.native.installPending).not.toHaveBeenCalled();

    // Return while permission still denied: no installer, no spin loop.
    let resumed = await h.updater.onResume();
    expect(resumed.status).toBe('awaiting-permission');
    expect(h.native.installPending).not.toHaveBeenCalled();

    // Grant permission and return: explicit install confirmation is asked again.
    h.permission = { granted: true, requiresPermission: true };
    resumed = await h.updater.onResume();
    expect(h.prompts.filter((p) => p.kind === 'install')).toHaveLength(2);
    expect(resumed.status).toBe('installing');
    expect(h.native.installPending).toHaveBeenCalledTimes(1);
  });

  test('return from system installer rechecks installed version and reports success', async () => {
    const h = makeHarness();
    await h.updater.runUpdateFlow();
    expect(h.updater.getState().status).toBe('installing');
    const metadata = signedMetadata();
    h.pending = {
      exists: true,
      sha256: metadata.sha256,
      versionCode: metadata.versionCode,
      versionName: metadata.versionName,
      packageName: metadata.packageName,
      sizeBytes: metadata.sizeBytes,
      minSdk: metadata.minSdk,
    };
    h.installed.versionCode = metadata.versionCode;
    h.installed.versionName = metadata.versionName;
    const result = await h.updater.onResume();
    expect(result.status).toBe('installed');
    expect(h.native.clearPending).toHaveBeenCalled();
    expect(h.installResults).toHaveLength(1);
    expect(h.installResults[0]?.updated).toBe(true);
  });

  test('return without version change offers retry/later and never uninstalls or wipes data', async () => {
    const h = makeHarness({ decisions: ['continue', 'later'] });
    await h.updater.runUpdateFlow();
    expect(h.updater.getState().status).toBe('installing');
    const result = await h.updater.onResume();
    expect(result.status).toBe('snoozed');
    expect(h.prompts.at(-1)?.kind).toBe('retry');
    expect(h.native.installPending).toHaveBeenCalledTimes(1);
    // No destructive fallback exists in the native bridge: only the pending
    // download file can be cleared, never app data or uninstall.
    expect(Object.keys(h.native)).not.toContain('uninstallApp');
    expect(Object.keys(h.native)).not.toContain('clearAppData');
  });
});
