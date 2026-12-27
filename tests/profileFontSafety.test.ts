import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyUploadedFont, UPLOADED_FONT_FAMILY } from '../src/utils/googleFonts';

class FakeStyle {
  id = '';
  textContent = '';
  remove() {
    styles.delete(this.id);
  }
}

const styles = new Map<string, FakeStyle>();

beforeEach(() => {
  styles.clear();
  vi.stubGlobal('window', { location: { origin: 'https://mourn.live' } });
  vi.stubGlobal('document', {
    getElementById: (id: string) => styles.get(id) || null,
    createElement: () => new FakeStyle(),
    head: { appendChild: (element: FakeStyle) => styles.set(element.id, element) },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('uploaded profile font safety', () => {
  it('ignores unsafe font URL schemes and clears any previous style', () => {
    const before = new FakeStyle();
    before.id = 'mourndash-custom-font-face';
    before.textContent = 'old';
    styles.set(before.id, before);

    expect(applyUploadedFont('javascript:alert(1)')).toBe('clear');
    expect(styles.has('mourndash-custom-font-face')).toBe(false);
  });

  it('uses the matching format hint and only accepts http(s) URLs', () => {
    expect(applyUploadedFont('https://cdn.mourn.live/fonts/MyFont.woff2')).toBe('uploaded');
    const style = styles.get('mourndash-custom-font-face');
    expect(style?.textContent).toContain(`font-family:'${UPLOADED_FONT_FAMILY}'`);
    expect(style?.textContent).toContain("format('woff2')");
    expect(style?.textContent).toContain('font-display:swap');
  });

  it('removes the style when the profile clears its custom font', () => {
    expect(applyUploadedFont(null)).toBe('clear');
    expect(styles.has('mourndash-custom-font-face')).toBe(false);
  });
});
