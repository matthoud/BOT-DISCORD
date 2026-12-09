import { domainToASCII, domainToUnicode } from 'node:url';

/**
 * Domaines : listes du serveur et détection des imitations de sites connus.
 * Un domaine inconnu n'est jamais considéré comme dangereux pour cette seule raison.
 */

/** Lit un domaine saisi (`exemple.fr`, `https://exemple.fr/page`, `*.exemple.fr`) ; `null` s'il est invalide. */
export function normalizeDomainInput(input: string): string | null {
  let text = input.trim().toLowerCase().replace(/^\*\./u, '');
  if (/^[a-z][a-z0-9+.-]*:\/\//u.test(text)) {
    try {
      text = new URL(text).hostname;
    } catch {
      return null;
    }
  }
  text = text
    .split('/')[0]!
    .replace(/\.$/u, '')
    .replace(/^www\./u, '');
  const ascii = domainToASCII(text);
  if (!ascii || ascii.length > 253 || !ascii.includes('.')) return null;
  if (!ascii.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label)))
    return null;
  return ascii;
}

/** Vrai si l'hôte est ce domaine ou l'un de ses sous-domaines. */
export function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function matchesAny(host: string, domains: readonly string[]): string | undefined {
  return domains.find((domain) => matchesDomain(host, domain));
}

interface Brand {
  name: string;
  /** Libellés imités (« discord », « steamcommunity »…). */
  labels: string[];
  official: string[];
  /** Vrai si le nom suffit à repérer une usurpation (« discord-nitro.com ») : réservé aux noms très distinctifs. */
  distinctive: boolean;
}

/** Sites souvent imités par le phishing visant les communautés Discord et gaming. */
export const BRANDS: readonly Brand[] = [
  {
    name: 'Discord',
    labels: ['discord', 'discordapp'],
    official: [
      'discord.com',
      'discord.gg',
      'discordapp.com',
      'discordapp.net',
      'discord.media',
      'discord.new',
      'discord.gift',
      'discordstatus.com',
      'discord.dev',
    ],
    distinctive: true,
  },
  {
    name: 'Steam',
    labels: ['steamcommunity', 'steampowered'],
    official: [
      'steamcommunity.com',
      'steampowered.com',
      'steamstatic.com',
      'steamgames.com',
      'steam-chat.com',
      'valvesoftware.com',
      'steamdeck.com',
    ],
    distinctive: true,
  },
  { name: 'PayPal', labels: ['paypal'], official: ['paypal.com', 'paypal.me'], distinctive: true },
  {
    name: 'Epic Games',
    labels: ['epicgames'],
    official: ['epicgames.com', 'unrealengine.com', 'fortnite.com'],
    distinctive: true,
  },
  { name: 'Twitch', labels: ['twitch'], official: ['twitch.tv'], distinctive: false },
  {
    name: 'YouTube',
    labels: ['youtube'],
    official: ['youtube.com', 'youtu.be'],
    distinctive: false,
  },
  { name: 'Roblox', labels: ['roblox'], official: ['roblox.com'], distinctive: false },
  {
    name: 'Microsoft',
    labels: ['microsoft', 'xbox'],
    official: ['microsoft.com', 'live.com', 'xbox.com'],
    distinctive: false,
  },
];

/** Caractères souvent substitués pour imiter un nom (chiffres, lettres cyrilliques et grecques). */
const CONFUSABLES: Record<string, string> = {
  '0': 'o',
  '1': 'l',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  а: 'a',
  е: 'e',
  о: 'o',
  р: 'p',
  с: 'c',
  у: 'y',
  х: 'x',
  і: 'i',
  ј: 'j',
  ѕ: 's',
  ԁ: 'd',
  ӏ: 'l',
  һ: 'h',
  ν: 'v',
  ο: 'o',
  α: 'a',
  ε: 'e',
  ι: 'i',
  κ: 'k',
  ρ: 'p',
  τ: 't',
  υ: 'u',
};

/** Forme « squelette » d'un libellé : confusables remplacés, `rn` → `m`, `vv` → `w`, tirets retirés. */
export function skeleton(label: string): string {
  const mapped = [...label.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()]
    .map((char) => CONFUSABLES[char] ?? char)
    .join('');
  return mapped.replace(/rn/gu, 'm').replace(/vv/gu, 'w').replace(/-/gu, '');
}

/** Distance d'édition (insertions, suppressions, substitutions). */
export function levenshtein(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length]!;
}

export interface DomainVerdict {
  /** Explication lisible par le staff. */
  reason: string;
}

/**
 * Indices d'imitation d'un site connu. Un domaine officiel n'est jamais signalé ; un domaine
 * inconnu ne l'est que s'il ressemble à l'un de ces sites.
 */
export function detectLookalike(host: string): DomainVerdict | null {
  for (const brand of BRANDS) if (matchesAny(host, brand.official)) return null;
  const unicodeHost = domainToUnicode(host) || host;
  const labels = unicodeHost.split('.').slice(0, -1);
  for (const label of labels) {
    // Le libellé entier, puis chacun de ses morceaux : « disc0rd-gift » contient « disc0rd ».
    const parts = [...new Set([label, ...label.split('-').filter(Boolean)])];
    for (const part of parts) {
      const shape = skeleton(part);
      for (const brand of BRANDS) {
        for (const name of brand.labels) {
          // Caractères substitués : « disc0rd », « paypa1 », « discоrd » (o cyrillique).
          if (shape === name && part !== name) {
            return { reason: `imite ${brand.name} (« ${part} » ressemble à « ${name} »)` };
          }
          // Faute de frappe volontaire sur un nom long : « dlscord », « steamcomunity ».
          if (name.length >= 7 && part !== name) {
            const distance = levenshtein(shape, name);
            if (distance === 1 || (distance === 2 && shape.length === name.length)) {
              return { reason: `imite ${brand.name} (« ${part} » ressemble à « ${name} »)` };
            }
          }
          // Nom exact hors des domaines officiels : « discord-nitro.com », « steamcommunity.ru ».
          if (brand.distinctive && part === name) {
            return { reason: `utilise le nom ${brand.name} sans être un domaine officiel` };
          }
        }
      }
    }
  }
  return null;
}

/**
 * Source d'avis sur un domaine. La détection locale (imitations) est la seule aujourd'hui ;
 * un service externe de réputation pourra s'ajouter en implémentant cette interface.
 */
export interface DomainReputationProvider {
  id: string;
  check(host: string): Promise<DomainVerdict | null>;
}

export const REPUTATION_PROVIDERS: readonly DomainReputationProvider[] = [
  { id: 'lookalike', check: async (host) => detectLookalike(host) },
];
