import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

it('allows the main desktop window, but not the tray, to set webview zoom', () => {
  const directory = new URL('../src-tauri/capabilities/', import.meta.url);
  const zoom = 'core:webview:allow-set-webview-zoom';
  const grants = readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(new URL(name, directory), 'utf8')) as {
      windows?: string[];
      permissions: unknown[];
    })
    .filter(({ permissions }) => permissions.includes(zoom));

  expect(grants.map(({ windows }) => windows)).toEqual([['main']]);
});
