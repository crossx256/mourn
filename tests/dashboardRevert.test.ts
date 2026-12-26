import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useDashboardStore } from '../src/stores/dashboard';

// Exercise the real local store actions without booting auth, HTTP or native code.
vi.mock('boot/axios', () => ({ api: {} }));
vi.mock('../src/stores/auth', () => ({
  useAuthStore: () => {
    throw new Error('Auth is not used by local profile editing');
  },
}));
vi.mock('src/utils/accountLifecycle', () => ({
  captureAccountOperation: () => {
    throw new Error('Account operations are not used by local profile editing');
  },
}));

function loadDashboard() {
  const store = useDashboardStore();
  store.applyDashboardData({
    user: {
      id: 'user-1',
      username: 'original',
      email: null,
      emailVerified: false,
      isDonator: false,
      isBanned: false,
      isAdmin: false,
      createdAt: '',
      referralCount: 0,
      referredBy: null,
    },
    profile: {
      ...store.profile,
      socialLinks: { github: 'https://github.com/original' },
      socialIcons: { github: { kind: 'emoji', value: '🐈' } },
      profileLinks: [
        {
          id: 'l_12345678',
          kind: 'link',
          title: 'Original link',
          subtitle: null,
          url: 'https://github.com/original',
          icon: { kind: 'emoji', value: '🐈' },
          thumb: null,
          style: 'inherit',
          accent: null,
          featured: false,
          visible: true,
        },
      ],
      badges: ['donator'],
    },
  });
  return store;
}

type DashboardStore = ReturnType<typeof useDashboardStore>;

beforeEach(() => setActivePinia(createPinia()));

describe('dashboard profile revert', () => {
  it('restores the loaded social link through edit → revert → edit → revert', () => {
    const store = loadDashboard();
    const baseline = JSON.stringify(store.originalProfile);
    expect(store.isDirty).toBe(false);
    expect(store.hasUnsavedChanges).toBe(false);

    for (const edit of ['first-edit', 'second-edit']) {
      store.updateSocialLink('github', `https://github.com/${edit}`);
      expect(store.profile.socialLinks?.github).toBe(`https://github.com/${edit}`);
      expect(store.originalProfile.socialLinks?.github).toBe('https://github.com/original');
      expect(store.isDirty).toBe(true);
      expect(store.hasUnsavedChanges).toBe(true);

      store.revertChanges();
      expect(store.profile.socialLinks?.github).toBe('https://github.com/original');
      expect(JSON.stringify(store.originalProfile)).toBe(baseline);
      expect(store.profile).toEqual(store.originalProfile);
      expect(store.isDirty).toBe(false);
      expect(store.hasUnsavedChanges).toBe(false);
    }
  });

  it.each<{
    name: string;
    reference: (store: DashboardStore) => unknown;
    baselineReference: (store: DashboardStore) => unknown;
    edit: (store: DashboardStore) => void;
  }>([
    {
      name: 'profile link rows',
      reference: (store) => store.profile.profileLinks?.[0],
      baselineReference: (store) => store.originalProfile.profileLinks?.[0],
      edit: (store) => {
        store.profile.profileLinks![0]!.title = 'Edited link';
      },
    },
    {
      name: 'profile link icons',
      reference: (store) => store.profile.profileLinks?.[0]?.icon,
      baselineReference: (store) => store.originalProfile.profileLinks?.[0]?.icon,
      edit: (store) => {
        store.profile.profileLinks![0]!.icon.value = '⭐';
      },
    },
    {
      name: 'social icons',
      reference: (store) => store.profile.socialIcons?.github,
      baselineReference: (store) => store.originalProfile.socialIcons?.github,
      edit: (store) => {
        store.profile.socialIcons!.github!.value = '⭐';
      },
    },
    {
      name: 'badges',
      reference: (store) => store.profile.badges,
      baselineReference: (store) => store.originalProfile.badges,
      edit: (store) => {
        store.profile.badges!.push('developer');
      },
    },
  ])(
    'isolates $name from the baseline after every revert',
    ({ reference, baselineReference, edit }) => {
      const store = loadDashboard();
      const baseline = JSON.stringify(store.originalProfile);
      store.updateField('bio', 'An unsaved edit');

      for (let cycle = 0; cycle < 2; cycle++) {
        store.revertChanges();
        expect(reference(store)).not.toBe(baselineReference(store));
        expect(store.profile.profileLinks).not.toBe(store.originalProfile.profileLinks);
        expect(store.profile.socialIcons).not.toBe(store.originalProfile.socialIcons);
        expect(store.isDirty).toBe(false);
        expect(store.hasUnsavedChanges).toBe(false);

        // Nested bindings can mutate objects directly; isDirty must still see them.
        edit(store);
        expect(JSON.stringify(store.originalProfile)).toBe(baseline);
        expect(store.isDirty).toBe(true);
        // Existing actions refresh the explicit flag; no new watcher is required.
        store.updateField('displayName', store.profile.displayName);
        expect(store.hasUnsavedChanges).toBe(true);
      }

      store.revertChanges();
      expect(JSON.stringify(store.originalProfile)).toBe(baseline);
      expect(store.profile).toEqual(store.originalProfile);
      expect(store.isDirty).toBe(false);
      expect(store.hasUnsavedChanges).toBe(false);
    },
  );

  it('clears dirty flags when edits return to their loaded baseline', () => {
    const store = loadDashboard();
    store.updateField('bio', 'Edited bio');
    expect(store.isDirty).toBe(true);
    expect(store.hasUnsavedChanges).toBe(true);
    store.updateField('bio', null);
    expect(store.isDirty).toBe(false);
    expect(store.hasUnsavedChanges).toBe(false);

    store.revertChanges();
    store.updateSocialLink('github', 'https://github.com/edited');
    expect(store.isDirty).toBe(true);
    expect(store.hasUnsavedChanges).toBe(true);
    store.updateSocialLink('github', 'https://github.com/original');
    expect(store.isDirty).toBe(false);
    expect(store.hasUnsavedChanges).toBe(false);
  });
});
