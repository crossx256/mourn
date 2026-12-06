import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { api } from 'boot/axios';
import { useAuthStore } from '../src/stores/auth';
import { useLinksStore } from '../src/stores/links';

beforeEach(() => {
  vi.restoreAllMocks();
  setActivePinia(createPinia());
  Object.assign(useAuthStore(), { user: { id: 'alice' }, isLoggedIn: true });
});

it('coalesces concurrent and consecutive messaging refreshes without lighting the list spinner', async () => {
  const store = useLinksStore();
  const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { data: [] } });
  const burst = Promise.all([store.refreshLinksForMessaging(), store.refreshLinksForMessaging()]);
  expect(store.linksLoading).toBe(false);
  await burst;
  await store.refreshLinksForMessaging();
  expect(get).toHaveBeenCalledTimes(1);
  await store.refreshLinksForMessaging({ force: true });
  expect(get).toHaveBeenCalledTimes(2);
});

it('does not consider failures or a prior account generation fresh', async () => {
  const store = useLinksStore();
  const get = vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ data: { data: [] } });
  await store.refreshLinksForMessaging();
  await store.refreshLinksForMessaging();
  expect(get).toHaveBeenCalledTimes(2);
  useAuthStore().authOperationGeneration++;
  await store.refreshLinksForMessaging();
  expect(get).toHaveBeenCalledTimes(3);
});

it('allows one immediate missing-device recovery without refetching for every unresolved frame', async () => {
  const store = useLinksStore();
  const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { data: [] } });
  await store.refreshLinksForMessaging();
  await store.refreshLinksForMessaging({ missingPeer: true });
  await store.refreshLinksForMessaging({ missingPeer: true });
  expect(get).toHaveBeenCalledTimes(2);
});
