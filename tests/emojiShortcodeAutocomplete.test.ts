import { nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { useEmojiShortcodeAutocomplete } from '../src/composables/useEmojiShortcodeAutocomplete';

function composer(text = '') {
  const draft = ref(text);
  const autocomplete = useEmojiShortcodeAutocomplete(draft, 'suggestions');
  const input = {
    tagName: 'TEXTAREA',
    value: text,
    selectionStart: text.length,
    selectionEnd: text.length,
    setSelectionRange: vi.fn(),
    setRangeText(replacement: string, start: number, end: number) {
      this.value = this.value.slice(0, start) + replacement + this.value.slice(end);
      this.selectionStart = this.selectionEnd = start + replacement.length;
    },
    ownerDocument: { activeElement: null as unknown },
  };
  input.ownerDocument.activeElement = input;
  function edit(value: string, start = value.length, end = start, inputType = 'insertText') {
    Object.assign(input, { value, selectionStart: start, selectionEnd: end });
    autocomplete.inputEvents.inputCapture({ target: input, inputType, data: value[start - 1] } as unknown as InputEvent);
    draft.value = input.value;
  }
  function key(value: string, modifiers = {}) {
    const event = { key: value, target: input, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...modifiers };
    const consumed = autocomplete.onKeydown(event as unknown as KeyboardEvent);
    expect(event.preventDefault).toHaveBeenCalledTimes(consumed ? 1 : 0);
    return consumed;
  }
  return { draft, autocomplete, input, edit, key };
}

describe('local emoji shortcode autocomplete', () => {
  it('accepts the highlighted suggestion instead of sending, preserving text around the caret', async () => {
    const { draft, autocomplete, input, edit, key } = composer();
    edit('Hey :HEARt eyes', 8);
    expect(autocomplete.suggestions.value[0]).toMatchObject({ name: 'heart', emoji: '❤️' });
    expect(key('Enter')).toBe(true);
    expect(draft.value).toBe('Hey ❤️ eyes');
    input.value = draft.value;
    await nextTick();
    expect(input.setSelectionRange).toHaveBeenCalledWith(6, 6);
    expect(key('Enter')).toBe(false);
  });

  it('lets users navigate, accept with Tab, and dismiss without changing the draft', () => {
    const { draft, autocomplete, edit, key } = composer();
    edit(':h');
    expect(autocomplete.suggestions.value.length).toBeGreaterThan(1);
    expect(key('ArrowDown')).toBe(true);
    const second = autocomplete.suggestions.value[1];
    expect(key('Tab')).toBe(true);
    expect(draft.value).toBe(second?.emoji);
    edit(':fire');
    expect(key('Escape')).toBe(true);
    expect(key('Enter')).toBe(false);
    expect(draft.value).toBe(':fire');
  });

  it('replaces known exact shortcodes on the closing colon but not pasted text', () => {
    const { draft, edit } = composer();
    edit('Nice :THUMBSUP:', undefined, undefined, 'insertFromPaste');
    expect(draft.value).toBe('Nice :THUMBSUP:');
    edit('Nice :THUMBSUP:');
    expect(draft.value).toBe('Nice 👍');
    edit(':not_a_real_emoji:');
    expect(draft.value).toBe(':not_a_real_emoji:');
  });

  it('does not intercept IME, newline, or ordinary text, including URL and time colons', () => {
    const { autocomplete, edit, key } = composer();
    edit(':fire');
    expect(key('Enter', { isComposing: true })).toBe(false);
    expect(key('Enter', { keyCode: 229 })).toBe(false);
    expect(key('Enter', { shiftKey: true })).toBe(false);
    for (const text of ['https://example.test/:fire', '12:30', 'topic:fire', '::fire', ':unknown']) {
      edit(text);
      expect(autocomplete.suggestions.value).toEqual([]);
      expect(key('Enter')).toBe(false);
    }
    edit(':fire', 1, 3);
    expect(autocomplete.suggestions.value).toEqual([]);
  });

  it('accepts a clicked suggestion but rejects stale options after a draft or caret change', () => {
    const { draft, autocomplete, input, edit } = composer();
    edit(':fire');
    input.selectionStart = 0;
    input.selectionEnd = 0;
    autocomplete.choose(0);
    expect(draft.value).toBe(':fire');
    edit('Wow (:fire:) there', 10);
    autocomplete.choose(0);
    expect(draft.value).toBe('Wow (🔥) there');
    edit(':heart');
    draft.value = 'a new draft';
    autocomplete.choose(0);
    expect(draft.value).toBe('a new draft');
  });
});
