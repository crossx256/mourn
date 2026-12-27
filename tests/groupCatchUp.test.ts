/**
 * The four ways a Suite used to stop working for someone who was away, driven
 * through the real store and real MLS against a scripted server.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import sodium from 'libsodium-wrappers';
import type { MlsGroupRecord, PendingKeyPackageRecord } from '../src/crypto/mlsDb';

const f = vi.hoisted(() => ({
  record: null as MlsGroupRecord | null,
  pending: null as PendingKeyPackageRecord | null,
  auth: { user: { id: 'me' }, isLoggedIn: true, authOperationGeneration: 0, fetchCsrfToken: async () => {}, csrfToken: 'csrf' },
}));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => f.auth }));
vi.mock('../src/stores/vault', () => ({ useVaultStore: () => ({ deviceId: 'me-device' }) }));
vi.mock('../src/boot/axios', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('idb-keyval', () => ({ get: vi.fn() }));
vi.mock('../src/crypto/groupLocalVault', () => ({ encryptGroups: vi.fn(), decryptGroups: vi.fn() }));
vi.mock('../src/utils/notificationSound', () => ({ playNotificationSound: vi.fn() }));
vi.mock('../src/crypto/mlsDb', () => ({
  getGroupState: async () => structuredClone(f.record),
  putGroupState: async (record: MlsGroupRecord, _uid: string, check: () => void, base: string | null) => {
    check();
    expect(base).toBe(f.record?.revision ?? null);
    const revision = crypto.randomUUID();
    f.record = structuredClone({ ...record, revision });
    return revision;
  },
  getPendingKeyPackage: async () => f.pending,
  deletePendingKeyPackage: async () => { f.pending = null; },
  b64ToBytes: (text: string) => Uint8Array.from(Buffer.from(text, 'base64')),
  bytesToB64: (bytes: Uint8Array) => Buffer.from(bytes).toString('base64'),
}));
import { api } from '../src/boot/axios';
import { MlsGroupClient, makeCredentialValidator, mlsGroupIdBytes, type MlsKeyPackagePair } from '../src/crypto/mlsGroup';
import { useGroupStore } from '../src/stores/groupStore';

interface Person { device: string; identityPub: string; keys: { publicKey: Uint8Array; signKey: Uint8Array } }
interface Row { id: string; senderId: string; senderDeviceId: string; epoch: number; ciphertext: string; createdAt: string }

/** A server that only stores what it is given, like the real one. */
class Server {
  commits: { epoch: number; commit: string; senderDeviceId: string }[] = [];
  rows: Row[] = [];
  welcome = '';
  current: Person[] = [];
  former: Person[] = [];
  owner!: MlsGroupClient;
  readonly people = new Map<string, Person>();

  person(device: string): Person {
    let person = this.people.get(device);
    if (!person) {
      const keys = sodium.crypto_sign_keypair();
      person = { device, identityPub: sodium.to_hex(keys.publicKey), keys: { publicKey: keys.publicKey, signKey: keys.privateKey } };
      this.people.set(device, person);
    }
    return person;
  }
  private validator() {
    return makeCredentialValidator(new Map([...this.people.values()].map(p => [p.device, p.identityPub])));
  }
  async start() {
    const owner = this.person('owner-device');
    this.owner = (await MlsGroupClient.create(mlsGroupIdBytes('suite'), owner.device, owner.keys, this.validator())).client;
    this.current = [owner];
  }
  async add(device: string): Promise<MlsKeyPackagePair> {
    const person = this.person(device);
    const pair = await MlsGroupClient.generateKeyPackagePair(device, person.keys);
    this.owner.setAuthenticationService(this.validator());
    const { commitB64, welcomeB64 } = await this.owner.addMember(pair.publicPackageB64);
    this.commits.push({ epoch: this.owner.epoch, commit: commitB64, senderDeviceId: 'owner-device' });
    this.former = this.former.filter(p => p.device !== device);
    this.current.push(person);
    if (device === 'me-device') {
      this.welcome = welcomeB64;
      f.pending = { publicPackageB64: pair.publicPackageB64, privatePackage: {
        hpkePrivateKey: Buffer.from(pair.privatePackage.hpkePrivateKey).toString('base64'),
        initPrivateKey: Buffer.from(pair.privatePackage.initPrivateKey).toString('base64'),
        signaturePrivateKey: Buffer.from(pair.privatePackage.signaturePrivateKey).toString('base64'),
      } };
    }
    return pair;
  }
  /** Leaves the roster. `commit: false` is an owner who has not noticed yet. */
  async remove(device: string, { commit = true } = {}) {
    this.former.push(this.person(device));
    this.current = this.current.filter(p => p.device !== device);
    if (!commit) return;
    const { commitB64 } = await this.owner.removeMember(device);
    this.commits.push({ epoch: this.owner.epoch, commit: commitB64, senderDeviceId: 'owner-device' });
  }
  async say(text: string) {
    const ciphertext = await this.owner.encrypt(JSON.stringify({ v: 1, type: 'message', id: text, text }));
    this.rows.push({ id: 'row-' + this.rows.length, senderId: 'owner', senderDeviceId: 'owner-device', epoch: this.owner.epoch,
      ciphertext, createdAt: new Date(Date.UTC(2026, 0, 1, 0, this.rows.length)).toISOString() });
  }
  serve() {
    vi.mocked(api.get).mockImplementation(async (url, options) => {
      const route = String(url);
      const params = (options?.params ?? {}) as Record<string, string>;
      if (route.endsWith('/mls/welcome')) return { data: { welcomeBlob: this.welcome } };
      if (route.endsWith('/mls/active-members')) {
        const list = (people: Person[]) => people.map(p => ({ deviceId: p.device, identityPub: p.identityPub }));
        return { data: { members: list(this.current), ...(params.history === '1' ? { formerDevices: list(this.former) } : {}) } };
      }
      if (route.endsWith('/mls/commits')) {
        return { data: { currentEpoch: this.owner.epoch, commits: this.commits.filter(c => c.epoch > Number(params.afterEpoch)) } };
      }
      if (route.endsWith('/messages')) {
        const from = params.after ? this.rows.findIndex(row => row.id === params.after) + 1 : 0;
        return { data: { messages: this.rows.slice(from, from + 100) } };
      }
      throw new Error(`Unexpected route: ${route}`);
    });
  }
}

const texts = () => useGroupStore().messages.suite?.map(m => m.undecryptable ? '?' : m.content);
/** A restart: memory is gone, the encrypted checkpoint and pending keys stay. */
function restart() {
  useGroupStore().reset();
  setActivePinia(createPinia());
  return useGroupStore();
}

let server: Server;
beforeEach(async () => {
  await sodium.ready;
  setActivePinia(createPinia());
  vi.stubGlobal('localStorage', { getItem: () => null });
  f.record = null; f.pending = null;
  vi.mocked(api.get).mockReset();
  server = new Server();
  await server.start();
  server.serve();
});
afterEach(() => { useGroupStore().reset(); vi.unstubAllGlobals(); });

async function joinAndRead() {
  await server.add('me-device');
  await server.say('hello');
  expect(await useGroupStore().retryMlsRestore('suite')).toBe(true);
  await useGroupStore().fetchHistory('suite');
  expect(texts()).toEqual(['hello']);
}

describe('catching up a Suite after being away', () => {
  it('reads every message across more membership changes than MLS keeps keys for', async () => {
    await joinAndRead();
    const sent = ['hello'];
    for (let i = 0; i < 8; i++) {
      await server.say(`before change ${i}`);
      sent.push(`before change ${i}`);
      await server.add(`device-${i}`);
    }
    await restart().fetchHistory('suite');
    expect(texts()).toEqual(sent);
  });

  it('marks what it can never read and carries on', async () => {
    await joinAndRead();
    await server.say('broken');
    server.rows.at(-1)!.ciphertext = server.rows[0]!.ciphertext;
    await server.say('still readable');
    await restart().fetchHistory('suite');
    expect(texts()).toEqual(['hello', '?', 'still readable']);
    await server.say('later');
    await restart().fetchHistory('suite');
    expect(texts()).toEqual(['hello', '?', 'still readable', 'later']);
  });

  it('replays the addition of someone who has since left', async () => {
    await joinAndRead();
    await server.add('visitor');
    await server.say('while the visitor was here');
    await server.remove('visitor');
    await server.say('after they left');
    const store = restart();
    await store.fetchHistory('suite');
    expect(store.mlsState.suite).toBe('ready');
    expect(texts()).toEqual(['hello', 'while the visitor was here', 'after they left']);
  });

  it('joins while someone who left is still in the tree', async () => {
    await server.add('visitor');
    await server.remove('visitor', { commit: false });
    await server.add('me-device');
    await server.say('welcome');
    const store = useGroupStore();
    expect(await store.retryMlsRestore('suite')).toBe(true);
    await store.fetchHistory('suite');
    expect(texts()).toEqual(['welcome']);
  });

  it('rejoins after being removed and invited again', async () => {
    await joinAndRead();
    await server.remove('me-device');
    await server.say('not for me');
    await server.add('me-device');
    await server.say('welcome back');
    server.rows.splice(1, 1); // The server only returns what was sent since rejoining.
    const store = restart();
    expect(await store.retryMlsRestore('suite')).toBe(true);
    await store.fetchHistory('suite');
    expect(texts()).toEqual(['hello', 'welcome back']);
    expect(f.pending).toBeNull();
  });
});
