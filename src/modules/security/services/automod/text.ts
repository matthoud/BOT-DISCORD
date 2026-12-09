/** Analyse du texte d'un message, sans dépendance à Discord (fonctions pures, faciles à tester). */

/** Texte comparable : minuscules, sans accents ni espaces superflus. */
export function normalizeContent(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/giu;
const INVITE_PATTERN =
  /(?:https?:\/\/)?(?:www\.)?(?:discord(?:app)?\.com\/invite|discord\.gg)\/([a-z0-9-]{2,32})/giu;

/** Adresses web du message (avec http:// ou https://). */
export function extractUrls(text: string): string[] {
  return [...text.matchAll(URL_PATTERN)].map((match) => match[0].replace(/[).,;:!?\]]+$/u, ''));
}

/** Nom d'hôte d'une adresse, en minuscules et sans point final ; `null` si l'adresse est illisible. */
export function hostnameOf(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/u, '');
    return host.includes('.') ? host : null;
  } catch {
    return null;
  }
}

/** Codes des invitations Discord présentes dans le message. */
export function extractInviteCodes(text: string): string[] {
  return [...new Set([...text.matchAll(INVITE_PATTERN)].map((match) => match[1]!))];
}

const ZWJ = String.fromCodePoint(0x200d);
const EMOJI_PATTERN = new RegExp(
  `\\p{Extended_Pictographic}(?:${ZWJ}\\p{Extended_Pictographic})*|<a?:\\w{2,32}:\\d{17,20}>`,
  'gu',
);

/** Nombre d'emojis (Unicode et emojis personnalisés du serveur). */
export function countEmojis(text: string): number {
  return text.match(EMOJI_PATTERN)?.length ?? 0;
}

export function countLines(text: string): number {
  return text.length === 0 ? 0 : text.split('\n').length;
}

/** Plus longue suite d'un même caractère (« aaaaaaa… »). */
export function longestRun(text: string): number {
  let longest = 0;
  let current = 0;
  let previous = '';
  for (const char of text) {
    current = char === previous ? current + 1 : 1;
    previous = char;
    if (current > longest) longest = current;
  }
  return longest;
}

/** Tentative de mention @everyone ou @here dans le texte. */
export function mentionsEveryone(text: string): boolean {
  // Ni au milieu d'un mot (adresse e-mail « x@here.fr »), ni suivi d'un nom de domaine.
  return /(?:^|[^\w.@])@(?:everyone|here)(?!\.?\w)/u.test(text);
}
