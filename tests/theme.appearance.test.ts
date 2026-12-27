import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  readAppearancePreference,
  writeAppearancePreference,
} from '../src/theme/preferences';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');
afterEach(() => vi.unstubAllGlobals());

describe('appearance preference validation', () => {
  it('defaults missing and invalid values to modern while preserving explicit legacy', () => {
    expect(DEFAULT_APPEARANCE).toBe('modern');
    for (const value of [undefined, null, '', 'Modern', 'LEGACY', 'square', 0, true, {}])
      expect(normalizeAppearance(value)).toBe('modern');
    expect(normalizeAppearance('legacy')).toBe('legacy');
    expect(normalizeAppearance('modern')).toBe('modern');
  });

  it('persists explicit legacy across restarts and recovers from unavailable storage', () => {
    const memory = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, value),
    });
    expect(readAppearancePreference()).toBe('modern');
    expect(writeAppearancePreference('legacy')).toBe('legacy');
    expect(memory.get(APPEARANCE_STORAGE_KEY)).toBe('legacy');
    expect(readAppearancePreference()).toBe('legacy');
    memory.set(APPEARANCE_STORAGE_KEY, 'bogus');
    expect(readAppearancePreference()).toBe('modern');
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('unavailable');
      },
      setItem: () => {
        throw new Error('unavailable');
      },
    });
    expect(readAppearancePreference()).toBe('modern');
    expect(writeAppearancePreference('legacy')).toBe('legacy');
  });
});

describe('appearance CSS token policy', () => {
  const tokens = read('src/css/theme-tokens.scss');

  it('defines Modern role radii and collapses them to 0 only for Legacy', () => {
    for (const [name, value] of [
      ['sm', '4px'],
      ['control', '8px'],
      ['panel', '12px'],
      ['dialog', '16px'],
    ] as const) {
      expect(tokens).toMatch(new RegExp(`--m-radius-${name}:\\s*${value};`));
      expect(tokens).toMatch(
        new RegExp(`:root\\[data-appearance='legacy'\\][\\s\\S]*?--m-radius-${name}:\\s*0px;`),
      );
    }
    expect(tokens).toContain("--m-radius-dialog: 16px;");
  });

  it('keeps CSS token definitions available before theme colors apply', () => {
    const global = tokens.split('data-client-theme')[0] ?? '';
    for (const name of ['sm', 'control', 'panel', 'dialog'])
      expect(global).toContain(`--m-radius-${name}:`);
  });
});

describe('hard-coded corner guard', () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(join(root, dir))) {
      const rel = join(dir, entry);
      if (statSync(join(root, rel)).isDirectory()) walk(rel, out);
      else if (/\.(vue|scss|css)$/.test(entry)) out.push(rel);
    }
    return out;
  }

  it('allows literal 0 corners only for creator-owned profile geometry', () => {
    const allowed = new Set([
      'src/css/profile.scss:.profile-picture.shape-square',
      'src/components/profile/ProfileLinkList.vue:.profile-links.layout-list .profile-link',
    ]);
    const found: string[] = [];
    for (const rel of [...walk('src'), ...walk('public')]) {
      const lines = readFileSync(join(root, rel), 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (!/border-radius\s*:\s*0(?:px)?\b/.test(line)) return;
        const context = lines
          .slice(Math.max(0, index - 4), index)
          .map((item) => item.trim())
          .join(' ');
        let selector = 'unclassified';
        if (context.includes('.profile-picture.shape-square')) selector = '.profile-picture.shape-square';
        else if (context.includes('.profile-links.layout-list .profile-link'))
          selector = '.profile-links.layout-list .profile-link';
        const key = `${relative('.', rel).split(sep).join('/')}:${selector}`;
        if (!allowed.has(key)) found.push(`${key} (${rel}:${index + 1})`);
      });
    }
    expect(found).toEqual([]);
  });

  it('has no Quasar square props left outside the user profile-picture shape', () => {
    const squareProps: string[] = [];
    for (const rel of walk('src').filter((path) => path.endsWith('.vue'))) {
      const source = readFileSync(join(root, rel), 'utf8');
      const template = source.match(/<template>([\s\S]*)<\/template>/)?.[1] ?? '';
      for (const match of template.matchAll(/<q-([a-z-]+)(?=[\s/>])([^>]*)>/gs)) {
        if (match[1] === 'avatar') continue;
        if (/(?<![\w:-])square(?=\s|=|\/?>)/.test(match[2] ?? ''))
          squareProps.push(`${rel}: <q-${match[1]}>`);
      }
    }
    expect(squareProps).toEqual([]);
  });
});
