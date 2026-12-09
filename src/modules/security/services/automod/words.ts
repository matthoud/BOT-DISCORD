/**
 * Mots interdits et fichiers interdits : fonctions pures, sans dépendance à Discord.
 *
 * Un terme est cherché deux fois :
 * 1. dans le texte tel quel (minuscules, sans accents), mot par mot ;
 * 2. dans une forme « anti-contournement » : chiffres et symboles remplacés par la lettre qu'ils
 *    imitent (`c0nn4rd`), lettres isolées recollées (`c.o.n.n.a.r.d`), lettres répétées réduites
 *    (`connnnard`). Un terme trouvé seulement de cette façon est une tentative de contournement.
 *
 * La recherche se fait par mots entiers, sauf pour les termes marqués « partiels » : interdire
 * « con » ne bloque pas « conseil ».
 */

export const TERM_MAX_LENGTH = 100;

/** Extensions interdites par défaut (identiques à la valeur par défaut de la base). */
export const DEFAULT_BLOCKED_EXTENSIONS = [
  'exe',
  'scr',
  'bat',
  'cmd',
  'com',
  'msi',
  'vbs',
  'jar',
  'ps1',
  'pif',
  'hta',
  'lnk',
  'reg',
];

const LEET: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '@': 'a',
  $: 's',
  '€': 'e',
  '!': 'i',
  '|': 'i',
};
const LEET_PATTERN = /[0134578@$€!|]/gu;
const SEPARATORS = /[^\p{L}\p{N}]+/u;

function stripAccents(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

function tokens(text: string): string[] {
  return text.split(SEPARATORS).filter(Boolean);
}

/** Forme comparable d'un terme saisi par le staff, ou `null` s'il ne contient ni lettre ni chiffre. */
export function normalizeTerm(input: string): string | null {
  const words = tokens(stripAccents(input));
  const term = words.join(' ');
  return term.length > 0 && term.length <= TERM_MAX_LENGTH ? term : null;
}

const squeeze = (word: string) => word.replace(/(.)\1+/gu, '$1');

/** Mots de la forme anti-contournement d'un texte. */
function evasionTokens(text: string): string[] {
  const words = tokens(stripAccents(text).replace(LEET_PATTERN, (char) => LEET[char] ?? char));
  // Lettres isolées recollées : « c o n n a r d » → « connard » (au moins trois à la suite).
  const merged: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length >= 3) merged.push(run.join(''));
    else merged.push(...run);
    run = [];
  };
  for (const word of words) {
    if (word.length === 1) run.push(word);
    else {
      flush();
      merged.push(word);
    }
  }
  flush();
  return merged.map(squeeze);
}

/** Texte d'un message préparé une fois pour être comparé à tous les termes. */
export interface PreparedText {
  plain: string[];
  evasion: string[];
}

export function prepareText(text: string): PreparedText {
  return { plain: tokens(stripAccents(text)), evasion: evasionTokens(text) };
}

function contains(haystack: string[], needle: string[], partial: boolean): boolean {
  if (needle.length === 0) return false;
  if (partial) return ` ${haystack.join(' ')} `.includes(needle.join(' '));
  outer: for (let start = 0; start + needle.length <= haystack.length; start++) {
    for (let index = 0; index < needle.length; index++) {
      if (haystack[start + index] !== needle[index]) continue outer;
    }
    return true;
  }
  return false;
}

export interface TermMatch {
  term: string;
  /** Vrai si le terme n'a été trouvé qu'après la normalisation anti-contournement. */
  evasion: boolean;
}

/** Premier terme interdit présent dans le texte, ou `null`. */
export function findBannedTerm(
  text: PreparedText,
  terms: readonly { term: string; partial: boolean }[],
): TermMatch | null {
  for (const { term, partial } of terms) {
    if (contains(text.plain, tokens(term), partial)) return { term, evasion: false };
  }
  for (const { term, partial } of terms) {
    if (contains(text.evasion, evasionTokens(term), partial)) return { term, evasion: true };
  }
  return null;
}

/** Forme comparable d'une extension saisie (« .EXE » → « exe »), ou `null` si elle est invalide. */
export function normalizeExtension(input: string): string | null {
  const extension = input.trim().toLowerCase().replace(/^\.+/u, '');
  return /^[a-z0-9]{1,10}$/u.test(extension) ? extension : null;
}

/** Extension d'un nom de fichier (la dernière : « photo.jpg.exe » → « exe »). */
export function extensionOf(filename: string): string | null {
  const match = /\.([^.]+)$/u.exec(filename.trim().replace(/[.\s]+$/u, ''));
  return match ? match[1]!.toLowerCase() : null;
}

/** Premier fichier dont l'extension est interdite, ou `null`. */
export function findForbiddenFile(
  filenames: readonly string[],
  blocked: readonly string[],
): { filename: string; extension: string } | null {
  for (const filename of filenames) {
    const extension = extensionOf(filename);
    if (extension && blocked.includes(extension)) return { filename, extension };
  }
  return null;
}
