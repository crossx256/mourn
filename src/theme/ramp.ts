export const ACCENTS = [
  '#ff0000',
  '#ff8000',
  '#ffff00',
  '#00ff00',
  '#00ffff',
  '#0080ff',
  '#8000ff',
  '#ff00ff',
] as const;
// Swatches are shortcuts, not the validation boundary: pickers emit strict RGB hex.
export const isAllowedAccent = (x: unknown): x is string =>
  typeof x === 'string' && x.length === 7 && /^#[0-9a-f]{6}$/.test(x);
