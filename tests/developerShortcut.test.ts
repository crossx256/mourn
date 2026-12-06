import { expect, it, vi } from 'vitest';
import { createDeveloperShortcut } from '../src/utils/developerShortcut';

const sequence = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
const event = (key: string, target: EventTarget | null = null, repeat = false) => ({ key, target, repeat, isComposing: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false });

it('opens only after the full ten-arrow sequence and does not re-trigger on repeat', () => {
  const open = vi.fn();
  const handle = createDeveloperShortcut(open);
  sequence.slice(0, 9).forEach(key => handle(event(key)));
  expect(open).not.toHaveBeenCalled();
  handle(event(sequence[9]!, null, true));
  expect(open).not.toHaveBeenCalled();
  handle(event(sequence[9]!));
  handle(event(sequence[9]!));
  expect(open).toHaveBeenCalledOnce();
});

it('ignores editors and clears partial sequences after another key or a long pause', () => {
  const open = vi.fn();
  let now = 0;
  const handle = createDeveloperShortcut(open, () => now);
  const editor = { closest: () => ({}) } as unknown as EventTarget;
  sequence.forEach(key => handle(event(key, editor)));
  sequence.slice(0, 9).forEach(key => handle(event(key)));
  handle(event('Escape'));
  handle(event(sequence[9]!));
  sequence.slice(0, 9).forEach(key => handle(event(key)));
  now = 20_000;
  handle(event(sequence[9]!));
  expect(open).not.toHaveBeenCalled();
});
