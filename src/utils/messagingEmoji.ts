const quickEmoji = {
  heart: '❤️',
  joy: '😂',
  thumbsup: '👍',
  open_mouth: '😮',
  cry: '😢',
  fire: '🔥',
} as const;

const emojiByName = {
  ...quickEmoji,
  skull: '💀',
  sob: '😭',
  pleading_face: '🥺',
  heart_eyes: '😍',
  rofl: '🤣',
  sunglasses: '😎',
  thinking: '🤔',
  thumbsdown: '👎',
  tada: '🎉',
  '100': '💯',
  pray: '🙏',
  smiling_imp: '😈',
  clown: '🤡',
  broken_heart: '💔',
  sparkles: '✨',
  eyes: '👀',
  saluting_face: '🫡',
  handshake: '🤝',
  flushed: '😳',
  hot_face: '🥵',
  vomiting_face: '🤮',
  zap: '⚡',
  black_heart: '🖤',
  drop_of_blood: '🩸',
  chains: '⛓️',
  dove: '🕊️',
  headstone: '🪦',
  melting_face: '🫠',
  triumph: '😤',
  exploding_head: '🤯',
  ghost: '👻',
  purple_heart: '💜',
  pink_heart: '🩷',
} as const;

const { '100': hundred, ...namedEmoji } = emojiByName;
const emojiEntries: Array<[string, string]> = Object.entries(namedEmoji);
emojiEntries.splice(14, 0, ['100', hundred]);

export const QUICK_EMOJIS: string[] = Object.values(quickEmoji);
export const ALL_EMOJIS: string[] = emojiEntries.map(([, emoji]) => emoji);

const shortcodeAliases = {
  '+1': quickEmoji.thumbsup,
  '-1': emojiByName.thumbsdown,
  thumbs_up: quickEmoji.thumbsup,
  thumbs_down: emojiByName.thumbsdown,
  rolling_on_the_floor_laughing: emojiByName.rofl,
  face_vomiting: emojiByName.vomiting_face,
  thinking_face: emojiByName.thinking,
  clown_face: emojiByName.clown,
  dove_of_peace: emojiByName.dove,
};

export const MESSAGING_EMOJI_SHORTCODES = [...emojiEntries, ...Object.entries(shortcodeAliases)].map(
  ([name, emoji]) => ({ name, emoji }),
);

const EMOJI_ASSET_BASE = 'https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/';
const emojiUrlCache = new Map<string, string>();

export function messagingEmojiUrl(emoji: string): string {
  const cached = emojiUrlCache.get(emoji);
  if (cached) return cached;

  const codepoint = Array.from(emoji)
    .map((character) => character.codePointAt(0))
    .filter((value): value is number => typeof value === 'number' && value !== 0xfe0f)
    .map((value) => value.toString(16))
    .join('-');
  const url = `${EMOJI_ASSET_BASE}${codepoint}.svg`;
  emojiUrlCache.set(emoji, url);
  return url;
}
