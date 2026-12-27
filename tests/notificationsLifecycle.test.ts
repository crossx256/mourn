import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { api } from '../src/boot/axios';
import { useAuthStore } from '../src/stores/auth';
import { useNotificationsStore } from '../src/stores/notifications';

const sound = vi.hoisted(() => ({ play: vi.fn(async () => {}) }));
vi.mock('../src/utils/notificationSound', () => ({ playNotificationSound: sound.play }));

beforeEach(() => {
  setActivePinia(createPinia());
  Object.assign(useAuthStore(), { user: { id: 'alice' }, isLoggedIn: true });
  sound.play.mockClear();
});
afterEach(() => vi.restoreAllMocks());

it('does not repopulate private notifications after an account switch/reset', async () => {
  let finish!: (response: unknown) => void;
  vi.spyOn(api, 'get').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const store = useNotificationsStore();
  const request = store.fetchNotifications();
  Object.assign(useAuthStore(), { user: { id: 'bob' }, authOperationGeneration: 1 });
  store.$reset();
  finish({ data: { data: [{ id: 'private-alice', isRead: true }] } });
  await expect(request).rejects.toThrow('superseded');
  expect(store.notifications).toEqual([]);
  expect(store.loading).toBe(false);
});

it('a fresh unread notification sounds once on normal reconciliation', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { data: [{ id: 'notice-1', type: 'OTHER', title: 'x', message: 'y', data: {}, isRead: false, createdAt: '2026-01-01T00:00:00Z' }] },
  });
  await useNotificationsStore().fetchNotifications();
  expect(sound.play).toHaveBeenCalledOnce();
});

it('push-triggered silent reconciliation does not ring a second time', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { data: [{ id: 'notice-1', type: 'OTHER', title: 'x', message: 'y', data: {}, isRead: false, createdAt: '2026-01-01T00:00:00Z' }] },
  });
  const store = useNotificationsStore();
  await store.fetchNotifications({ silent: true });
  expect(store.notifications).toHaveLength(1);
  expect(sound.play).not.toHaveBeenCalled();
});

it('does not send an old account mutation after CSRF refresh resumes in a new account', async () => {
  let finish!: () => void;
  vi.spyOn(useAuthStore(), 'fetchCsrfToken').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true } });
  const request = useNotificationsStore().markAsRead('alice-notification');
  Object.assign(useAuthStore(), { user: { id: 'bob' }, authOperationGeneration: 1 });
  finish();
  await expect(request).rejects.toThrow('superseded');
  expect(post).not.toHaveBeenCalled();
});
