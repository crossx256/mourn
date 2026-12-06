const sequence = [
  'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft',
  'ArrowRight', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
];

type ShortcutEvent = Pick<KeyboardEvent,
  'key' | 'target' | 'repeat' | 'isComposing' | 'ctrlKey' | 'metaKey' |
  'altKey' | 'shiftKey' | 'defaultPrevented'>;

export function createDeveloperShortcut(open: () => void, now = Date.now) {
  let progress = 0;
  let startedAt = 0;
  return (event: ShortcutEvent) => {
    const target = event.target as Element | null;
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey ||
      event.altKey || event.shiftKey ||
      target?.closest?.('input, textarea, select, [contenteditable], [role="textbox"]')) {
      progress = 0;
      return;
    }
    if (event.repeat) return;
    const time = now();
    if (time - startedAt > 10_000) progress = 0;
    if (event.key !== sequence[progress]) progress = 0;
    if (event.key !== sequence[progress]) return;
    if (progress === 0) startedAt = time;
    if (++progress === sequence.length) {
      progress = 0;
      open();
    }
  };
}
