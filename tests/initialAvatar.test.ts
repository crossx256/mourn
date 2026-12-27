import { describe, expect, it } from 'vitest';
import { initialAvatar } from '../src/utils/initialAvatar';

describe('stand-in avatar', () => {
  it('is drawn locally with the first letter', () => {
    const url = initialAvatar('  krul');
    expect(url.startsWith('data:image/svg+xml,')).toBe(true);
    expect(decodeURIComponent(url)).toContain('>K</text>');
  });
  it('never lets a name break out of the drawing', () => {
    expect(decodeURIComponent(initialAvatar('<script'))).toContain('>?</text>');
    expect(decodeURIComponent(initialAvatar(null))).toContain('>?</text>');
  });
});
