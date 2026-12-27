import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useDashboardStore } from '../src/stores/dashboard';

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  auth: {
    isLoggedIn: true,
    csrfToken: 'csrf',
    authOperationGeneration: 1,
    fetchCsrfToken: () => Promise.resolve(),
  },
}));
vi.mock('boot/axios', () => ({ api: { post: mocks.post } }));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => mocks.auth }));
vi.mock('src/stores/publicProfile', () => ({
  usePublicProfileStore: () => ({ invalidate: () => undefined }),
}));

const UPLOAD = '/api/v1/profile/upload';
const UPDATE = '/api/v1/profile/update';
const png = (name = 'a.png') => new File(['x'], name, { type: 'image/png' });
const calls = (url: string) => mocks.post.mock.calls.filter(([target]) => target === url);
const savedProfile = () => calls(UPDATE).at(-1)![1].profile;
const uploaded = (url: string) => ({ data: { success: true, data: { url } } });

let previews: Set<string>;

beforeEach(() => {
  setActivePinia(createPinia());
  mocks.auth.authOperationGeneration = 1;
  previews = new Set();
  let next = 0;
  URL.createObjectURL = () => {
    const url = `blob:preview-${++next}`;
    previews.add(url);
    return url;
  };
  URL.revokeObjectURL = (url) => void previews.delete(url);
  mocks.post.mockReset();
  mocks.post.mockImplementation((url: string, body: FormData) =>
    Promise.resolve(
      url === UPLOAD
        ? uploaded(`https://cdn.test/${(body.get('file') as File).name}`)
        : { data: { success: true } },
    ),
  );
});

describe('pictures chosen in the dashboard', () => {
  it('uploads only the last picture tried, and only on save', async () => {
    const store = useDashboardStore();
    for (const name of ['one.png', 'two.png', 'three.png']) {
      expect(store.stagePicture(png(name), 'profilePicture')).toBe(true);
    }
    store.stagePicture(png('bg.png'), 'backgroundImage');
    expect(mocks.post).not.toHaveBeenCalled();
    expect(store.hasUnsavedChanges).toBe(true);
    expect(previews.size).toBe(2);

    expect(await store.saveProfile()).toBe(true);
    expect(calls(UPLOAD)).toHaveLength(2);
    expect(savedProfile().profilePicture).toBe('https://cdn.test/three.png');
    expect(savedProfile().backgroundImage).toBe('https://cdn.test/bg.png');
    expect(store.hasUnsavedChanges).toBe(false);
    expect(previews.size).toBe(0);
  });

  it('uploads nothing after a revert, a discard or a pasted link', async () => {
    const store = useDashboardStore();
    store.stagePicture(png(), 'profilePicture');
    store.revertChanges();
    expect(store.profile.profilePicture).toBeNull();

    store.stagePicture(png(), 'backgroundImage');
    store.discardStagedPicture('backgroundImage');
    expect(store.hasUnsavedChanges).toBe(false);

    store.stagePicture(png(), 'profilePicture');
    store.updateField('profilePicture', 'https://cdn.test/pasted.png');
    expect(await store.saveProfile()).toBe(true);
    expect(calls(UPLOAD)).toHaveLength(0);
    expect(savedProfile().profilePicture).toBe('https://cdn.test/pasted.png');
    expect(previews.size).toBe(0);
  });

  it('keeps the preview for a retry when the upload fails, and never saves a preview address', async () => {
    const store = useDashboardStore();
    store.stagePicture(png(), 'profilePicture');
    mocks.post.mockRejectedValueOnce({ response: { data: { error: 'too many uploads' } } });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await store.saveProfile()).toBe(false);
    expect(store.error).toBe('too many uploads');
    expect(calls(UPDATE)).toHaveLength(0);
    expect(store.isPictureStaged('profilePicture')).toBe(true);
    expect(store.isSaving).toBe(false);

    expect((await store.createPreset('look')).success).toBe(false);
    expect(await store.saveProfile()).toBe(true);
    expect(savedProfile().profilePicture).toBe('https://cdn.test/a.png');
  });

  it('uses the newer picture when one is chosen during an upload', async () => {
    const store = useDashboardStore();
    store.stagePicture(png('old.png'), 'profilePicture');
    mocks.post.mockImplementationOnce(() => {
      store.stagePicture(png('new.png'), 'profilePicture');
      return Promise.resolve(uploaded('https://cdn.test/old.png'));
    });
    expect(await store.saveProfile()).toBe(true);
    expect(savedProfile().profilePicture).toBe('https://cdn.test/new.png');
  });

  it('does not save to another account after switching mid-upload', async () => {
    const store = useDashboardStore();
    store.stagePicture(png(), 'profilePicture');
    mocks.post.mockImplementationOnce(() => {
      mocks.auth.authOperationGeneration = 2;
      store.$reset();
      return Promise.resolve(uploaded('https://cdn.test/a.png'));
    });
    expect(await store.saveProfile()).toBe(false);
    expect(calls(UPDATE)).toHaveLength(0);
    expect(store.profile.profilePicture).toBeNull();
  });

  it('refuses unusable files before anything is uploaded', () => {
    const store = useDashboardStore();
    const svg = new File(['x'], 'a.svg', { type: 'image/svg+xml' });
    const huge = png();
    Object.defineProperty(huge, 'size', { value: 21 * 1024 * 1024 });
    expect(store.stagePicture(svg, 'profilePicture')).toBe(false);
    expect(store.stagePicture(huge, 'profilePicture')).toBe(false);
    expect(store.stagePicture(png(), 'backgroundGif')).toBe(false);
    expect(store.hasUnsavedChanges).toBe(false);
  });

  it('gives uploads enough time for server-side media processing and CDN retries', async () => {
    const store = useDashboardStore();
    store.stagePicture(png(), 'profilePicture');
    mocks.post.mockRejectedValueOnce({ code: 'ECONNABORTED' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await store.saveProfile()).toBe(false);
    const uploadCall = calls(UPLOAD)[0]!;
    expect(uploadCall[2]).toMatchObject({ timeout: 150_000 });
    expect(store.error).toBe('Upload timed out. Please try again.');
    expect(store.isPictureStaged('profilePicture')).toBe(true);
  });
});
