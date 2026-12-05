import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { get, set } from 'idb-keyval';
import { useAuthStore } from '../src/stores/auth';
import { useVaultStore } from '../src/stores/vault';
import type { LinkUserDevice } from '../src/types/links';

vi.mock('idb-keyval', () => ({ get: vi.fn(), set: vi.fn(), del: vi.fn() }));
vi.mock('../src/composables/useBlobAttachmentCache', () => ({ purgeAttachmentMessage: vi.fn() }));

const own = { id: 'message', senderId: 'alice', senderDeviceId: 'device-a', isSender: true, plaintext: 'hello', timestamp: 100 };
const devices = [{ id: 'bob-device', devicePub: 'bb' }] as LinkUserDevice[];

beforeEach(() => {
  vi.resetAllMocks();
  setActivePinia(createPinia());
  Object.assign(useAuthStore(), { user: { id: 'alice' }, isLoggedIn: true });
});

it('keeps the original message available when delete cannot be sent', async () => {
  const vault = useVaultStore();
  vault.messages.link = [own];
  vault.messageLoadState.link = 'ready';
  vi.spyOn(vault, 'loadChatSettings').mockResolvedValue(null);
  vi.spyOn(vault, 'sendMessage').mockRejectedValue(new Error('transport failed'));
  await expect(vault.deleteMessagesForEveryone('link', 'bob', devices, [own.id])).rejects.toThrow('transport failed');
  expect(vault.messages.link).toEqual([own]);
  expect(vault.wasMessageDeleted('link', own.id)).toBe(false);
});

it('persists a delete before an unopened thread can reload it', async () => {
  const vault = useVaultStore();
  vi.spyOn(vault, 'loadChatSettings').mockResolvedValue(null);
  const key = 'vault_messages_link_uid_alice';
  vi.mocked(get).mockImplementation(async (name) => name === key ? [own] : undefined);
  await vault.deleteMessageById('link', own.id);
  expect(set).toHaveBeenCalledWith(key, []);
  expect(vault.messages.link).toEqual([]);
});

it('only applies an early relay notice to a row owned by the authenticated sender', async () => {
  const vault = useVaultStore();
  vi.spyOn(vault, 'loadChatSettings').mockResolvedValue(null);
  const key = 'vault_messages_link_uid_alice';
  vi.mocked(get).mockImplementation(async (name) => name === key ? [own] : undefined);
  await vault.applyDeleteNotice('link', own.id, 'bob');
  expect(vault.messages.link).toMatchObject([own]);
  expect(vault.wasMessageDeleted('link', own.id, 'alice')).toBe(false);
  await vault.applyDeleteNotice('link', own.id, 'alice');
  expect(set).toHaveBeenLastCalledWith(key, []);
  expect(vault.messages.link).toEqual([]);
});
