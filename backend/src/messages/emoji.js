// Emoji shortcodes (":soccer:" → ⚽) for keyboards without an emoji picker.
// Real emoji characters are always supported as-is; this is only a convenience.
export const EMOJI = Object.freeze({
  // faces
  smile: '😄', grin: '😁', joy: '😂', laughing: '😆', wink: '😉', blush: '😊', heart_eyes: '😍',
  thinking: '🤔', sunglasses: '😎', cry: '😢', sob: '😭', angry: '😠', scream: '😱', sleeping: '😴',
  hugs: '🤗', pray: '🙏', clap: '👏', wave: '👋', ok_hand: '👌', muscle: '💪', raised_hands: '🙌',
  thumbsup: '👍', '+1': '👍', thumbsdown: '👎', '-1': '👎', point_right: '👉', point_down: '👇', eyes: '👀',
  // hearts & symbols
  heart: '❤️', blue_heart: '💙', green_heart: '💚', yellow_heart: '💛', purple_heart: '💜', broken_heart: '💔',
  sparkles: '✨', star: '⭐', fire: '🔥', boom: '💥', hundred: '💯', '100': '💯', check: '✅', white_check_mark: '✅',
  x: '❌', warning: '⚠️', exclamation: '❗', question: '❓', bangbang: '‼️', red_circle: '🔴', green_circle: '🟢',
  // objects & notices
  loudspeaker: '📢', mega: '📣', bell: '🔔', calendar: '📅', date: '📅', clock: '🕒', alarm_clock: '⏰',
  hourglass: '⏳', pushpin: '📌', memo: '📝', clipboard: '📋', books: '📚', bulb: '💡', gift: '🎁',
  tada: '🎉', confetti_ball: '🎊', balloon: '🎈', birthday: '🎂', trophy: '🏆', medal: '🏅', moneybag: '💰',
  phone: '📱', email: '📧', link: '🔗', lock: '🔒', key: '🔑', house: '🏠', car: '🚗', rocket: '🚀',
  // sport, food, nature
  soccer: '⚽', football: '⚽', basketball: '🏀', tennis: '🎾', running: '🏃', pizza: '🍕', coffee: '☕',
  cake: '🍰', tea: '🍵', sunny: '☀️', sun: '☀️', cloud: '☁️', umbrella: '☔', snowflake: '❄️', rainbow: '🌈',
  moon: '🌙', earth: '🌍', seedling: '🌱', rose: '🌹', sunflower: '🌻', mosque: '🕌', kaaba: '🕋',
  crescent_moon: '🌙', dates: '🌴',
});

// A shortcode must start with a letter, so times like "10:30:00" are never touched.
const SHORTCODE_RE = /:([a-z][a-z0-9_+-]*|[+-]1|100):/gi;

/** Replace known :shortcodes: with emoji; unknown ones are left untouched. */
export function expandShortcodes(text) {
  return String(text).replace(SHORTCODE_RE, (whole, code) => EMOJI[code.toLowerCase()] ?? whole);
}

/** Shortcodes that look intentional but are not known (for preview warnings). */
export function unknownShortcodes(text) {
  const out = new Set();
  for (const m of String(text).matchAll(SHORTCODE_RE)) {
    if (!EMOJI[m[1].toLowerCase()]) out.add(m[0]);
  }
  return [...out];
}

export function listEmoji() {
  return Object.entries(EMOJI).map(([code, emoji]) => ({ code: `:${code}:`, emoji }));
}
