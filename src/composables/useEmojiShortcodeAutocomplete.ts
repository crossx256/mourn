import { computed, nextTick, ref, useId, type Ref } from 'vue';
import { MESSAGING_EMOJI_SHORTCODES } from '../utils/messagingEmoji';

const shortcodes = new Map(MESSAGING_EMOJI_SHORTCODES.map(({ name, emoji }) => [name, emoji]));
const tokenBeforeCaret = /(?:^|[\s([{"']):([a-z0-9_+-]+)$/i;
const completeBeforeCaret = /(?:^|[\s([{"']):([a-z0-9_+-]+):$/i;
const tokenAfterCaret = /^[a-z0-9_+-]*:?/i;
const noSuggestions: typeof MESSAGING_EMOJI_SHORTCODES = [];

export function useEmojiShortcodeAutocomplete(draft: Ref<string>, listId = useId()) {
  const activeIndex = ref(0);
  const active = ref<{ text: string; start: number; end: number; caret: number; query: string }>();
  let lastSelection: { input: HTMLTextAreaElement; text: string; start: number; end: number } | undefined;
  let composing = false;

  const suggestions = computed(() => {
    const token = active.value;
    if (!token || token.text !== draft.value) return noSuggestions;
    const matches = MESSAGING_EMOJI_SHORTCODES.filter(({ name }) => name.startsWith(token.query));
    // Prefer an exact name, even when a longer name appears earlier in the palette.
    return matches.sort((a, b) => Number(b.name === token.query) - Number(a.name === token.query)).slice(0, 6);
  });

  function dismiss() {
    active.value = undefined;
    activeIndex.value = 0;
  }

  function reset() {
    lastSelection = undefined;
    composing = false;
    dismiss();
  }

  function textarea(event: Event) {
    const input = event.target as HTMLTextAreaElement | null;
    return input?.tagName === 'TEXTAREA' ? input : null;
  }

  function sync(event: Event) {
    const input = textarea(event);
    if (!input || composing) return;
    const { value: text, selectionStart: start, selectionEnd: end } = input;
    if (lastSelection?.input === input && lastSelection.text === text && lastSelection.start === start && lastSelection.end === end) return;
    lastSelection = { input, text, start, end };
    dismiss();
    if (start !== end) return;

    const name = tokenBeforeCaret.exec(text.slice(0, start))?.[1];
    if (!name) return;
    active.value = {
      text,
      start: start - name.length - 1,
      end: start + (tokenAfterCaret.exec(text.slice(start))?.[0].length ?? 0),
      caret: start,
      query: name.toLowerCase(),
    };
  }

  function onInput(event: InputEvent) {
    const input = textarea(event);
    if (!input || composing || event.isComposing) return;
    if (event.inputType === 'insertText' && event.data === ':' && input.selectionStart === input.selectionEnd) {
      const caret = input.selectionStart;
      const name = completeBeforeCaret.exec(input.value.slice(0, caret))?.[1];
      const emoji = name && shortcodes.get(name.toLowerCase());
      if (emoji) {
        // Capture before QInput reads the event, so its model receives the Unicode text.
        input.setRangeText(emoji, caret - name.length - 2, caret, 'end');
      }
    }
    sync(event);
  }

  function choose(index: number) {
    const token = active.value;
    const input = lastSelection?.input;
    const suggestion = suggestions.value[index];
    dismiss();
    if (!token || !input || !suggestion || input.ownerDocument.activeElement !== input ||
        input.value !== token.text || input.selectionStart !== token.caret || input.selectionEnd !== token.caret) return;

    const updated = token.text.slice(0, token.start) + suggestion.emoji + token.text.slice(token.end);
    const caret = token.start + suggestion.emoji.length;
    draft.value = updated;
    void nextTick(() => {
      if (draft.value === updated && input.value === updated && input.ownerDocument.activeElement === input) {
        input.setSelectionRange(caret, caret);
      }
    });
  }

  function onKeydown(event: KeyboardEvent): boolean {
    if (composing || event.isComposing || event.keyCode === 229 || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
    sync(event);
    const count = suggestions.value.length;
    if (!count) return false;
    switch (event.key) {
      case 'ArrowDown':
        activeIndex.value = (activeIndex.value + 1) % count;
        break;
      case 'ArrowUp':
        activeIndex.value = (activeIndex.value + count - 1) % count;
        break;
      case 'Enter':
      case 'Tab':
        choose(activeIndex.value);
        break;
      case 'Escape':
        dismiss();
        event.stopPropagation();
        break;
      default:
        return false;
    }
    event.preventDefault();
    return true;
  }

  const inputEvents = {
    inputCapture: onInput,
    compositionstartCapture: () => {
      composing = true;
      dismiss();
    },
    compositionendCapture: (event: CompositionEvent) => {
      composing = false;
      lastSelection = undefined;
      sync(event);
    },
    click: sync,
    keyup: (event: KeyboardEvent) => {
      if (!event.isComposing && event.keyCode !== 229) sync(event);
    },
    select: sync,
    blur: reset,
  };

  const inputAttrs = computed(() => ({
    'aria-autocomplete': 'list',
    'aria-controls': suggestions.value.length ? listId : undefined,
    'aria-activedescendant': suggestions.value.length ? `${listId}-${activeIndex.value}` : undefined,
  }));

  return { listId, activeIndex, suggestions, inputEvents, inputAttrs, onKeydown, choose, reset };
}
