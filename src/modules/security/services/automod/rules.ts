import type { IncidentSeverity, IncidentType, RuleAction, SecurityRuleType } from '@prisma/client';
import { matchesAny, REPUTATION_PROVIDERS } from './domains';
import { countEmojis, countLines, longestRun } from './text';
import { findBannedTerm, findForbiddenFile, type PreparedText } from './words';

export interface RuleInfo {
  label: string;
  /** Ce que mesure le seuil, pour l'affichage. */
  thresholdLabel: string | null;
  defaultThreshold: number | null;
  defaultWindowSeconds: number | null;
  incident: IncidentType;
  severity: IncidentSeverity;
  /** Règle vérifiée aussi quand un message est modifié (règles qui ne dépendent que du contenu). */
  onEdit: boolean;
}

export const RULES: Record<SecurityRuleType, RuleInfo> = {
  SPAM_RATE: {
    label: 'Messages trop rapides',
    thresholdLabel: 'messages',
    defaultThreshold: 8,
    defaultWindowSeconds: 5,
    incident: 'SPAM',
    severity: 'WARNING',
    onEdit: false,
  },
  SPAM_DUPLICATE: {
    label: 'Messages identiques répétés',
    thresholdLabel: 'messages identiques',
    defaultThreshold: 3,
    defaultWindowSeconds: 30,
    incident: 'SPAM',
    severity: 'WARNING',
    onEdit: false,
  },
  SPAM_EMOJI: {
    label: 'Spam d’emojis',
    thresholdLabel: 'emojis par message',
    defaultThreshold: 15,
    defaultWindowSeconds: null,
    incident: 'SPAM',
    severity: 'WARNING',
    onEdit: true,
  },
  SPAM_FLOOD: {
    label: 'Flood',
    thresholdLabel: 'lignes par message',
    defaultThreshold: 15,
    defaultWindowSeconds: null,
    incident: 'SPAM',
    severity: 'WARNING',
    onEdit: true,
  },
  SPAM_LINKS: {
    label: 'Spam de liens',
    thresholdLabel: 'messages avec lien',
    defaultThreshold: 4,
    defaultWindowSeconds: 30,
    incident: 'SPAM',
    severity: 'WARNING',
    onEdit: false,
  },
  INVITES: {
    label: 'Invitations Discord',
    thresholdLabel: null,
    defaultThreshold: null,
    defaultWindowSeconds: null,
    incident: 'SPAM',
    severity: 'WARNING',
    onEdit: true,
  },
  LINK_BLACKLIST: {
    label: 'Domaines interdits',
    thresholdLabel: null,
    defaultThreshold: null,
    defaultWindowSeconds: null,
    incident: 'DANGEROUS_LINK',
    severity: 'WARNING',
    onEdit: true,
  },
  LINK_PHISHING: {
    label: 'Phishing (imitation de sites connus)',
    thresholdLabel: null,
    defaultThreshold: null,
    defaultWindowSeconds: null,
    incident: 'DANGEROUS_LINK',
    severity: 'IMPORTANT',
    onEdit: true,
  },
  MASS_MENTION: {
    label: 'Mentions abusives',
    thresholdLabel: 'mentions par message',
    defaultThreshold: 5,
    defaultWindowSeconds: 30,
    incident: 'MASS_MENTION',
    severity: 'WARNING',
    onEdit: true,
  },
  BANNED_WORDS: {
    label: 'Mots interdits',
    thresholdLabel: null,
    defaultThreshold: null,
    defaultWindowSeconds: null,
    incident: 'BANNED_CONTENT',
    severity: 'WARNING',
    onEdit: true,
  },
  FORBIDDEN_FILES: {
    label: 'Fichiers interdits',
    thresholdLabel: null,
    defaultThreshold: null,
    defaultWindowSeconds: null,
    incident: 'BANNED_CONTENT',
    severity: 'IMPORTANT',
    onEdit: false,
  },
};

/** Ordre d'examen : les menaces les plus graves d'abord. */
export const RULE_ORDER: SecurityRuleType[] = [
  'LINK_PHISHING',
  'FORBIDDEN_FILES',
  'LINK_BLACKLIST',
  'INVITES',
  'BANNED_WORDS',
  'MASS_MENTION',
  'SPAM_RATE',
  'SPAM_DUPLICATE',
  'SPAM_LINKS',
  'SPAM_EMOJI',
  'SPAM_FLOOD',
];

export const ACTION_LABELS: Record<RuleAction, string> = {
  OBSERVE: 'Observer (incident seulement)',
  DELETE: 'Supprimer le message',
  WARN: 'Supprimer et avertir',
  TIMEOUT: 'Supprimer et exclure temporairement',
  QUARANTINE: 'Supprimer et mettre en quarantaine',
};

export const ACTIONS: RuleAction[] = ['OBSERVE', 'DELETE', 'WARN', 'TIMEOUT', 'QUARANTINE'];

/** Message récent d'un membre, gardé en mémoire le temps des fenêtres d'observation. */
export interface TrackedMessage {
  at: number;
  messageId: string;
  channelId: string;
  normalized: string;
  mentions: number;
  hasLink: boolean;
}

/** Ce qu'on sait du message examiné. */
export interface MessageFacts {
  content: string;
  hosts: string[];
  inviteCodes: string[];
  mentions: number;
  everyoneAttempt: boolean;
  /** Noms des fichiers joints. */
  attachments: string[];
  /** Texte préparé pour la recherche des mots interdits (calculé à la première demande). */
  prepared(): PreparedText;
  /** Messages récents du membre, celui-ci compris (le plus récent en dernier). */
  history: TrackedMessage[];
  now: number;
}

export interface RuleSettings {
  threshold: number;
  windowSeconds: number;
}

export interface Violation {
  detail: string;
  /** Messages à supprimer (par défaut, seulement le message examiné). */
  messages: { messageId: string; channelId: string }[];
  /** Type d'incident, s'il diffère de celui de la règle (contournement, par exemple). */
  incident?: IncidentType;
}

export interface DetectionContext {
  allowedDomains: string[];
  blockedDomains: string[];
  blockedExtensions: string[];
  bannedTerms(): Promise<readonly { term: string; partial: boolean }[]>;
  /** Serveur visé par chaque invitation (`null` si l'invitation est invalide ou inaccessible). */
  resolveInvite(code: string): Promise<string | null>;
  guildId: string;
}

const inWindow = (facts: MessageFacts, seconds: number) =>
  facts.history.filter((entry) => facts.now - entry.at < seconds * 1000);
const asTargets = (entries: TrackedMessage[]) =>
  entries.map(({ messageId, channelId }) => ({ messageId, channelId }));

/** Examine un message selon une règle : la violation constatée, ou `null`. */
export async function detect(
  type: SecurityRuleType,
  facts: MessageFacts,
  settings: RuleSettings,
  context: DetectionContext,
): Promise<Violation | null> {
  const current = facts.history.at(-1);
  const self = current ? [{ messageId: current.messageId, channelId: current.channelId }] : [];
  const checkedHosts = facts.hosts.filter((host) => !matchesAny(host, context.allowedDomains));

  switch (type) {
    case 'LINK_PHISHING': {
      for (const host of checkedHosts) {
        for (const provider of REPUTATION_PROVIDERS) {
          const verdict = await provider.check(host);
          if (verdict) return { detail: `${host} : ${verdict.reason}`, messages: self };
        }
      }
      return null;
    }
    case 'LINK_BLACKLIST': {
      for (const host of checkedHosts) {
        const domain = matchesAny(host, context.blockedDomains);
        if (domain) return { detail: `domaine interdit ${domain}`, messages: self };
      }
      return null;
    }
    case 'INVITES': {
      for (const code of facts.inviteCodes) {
        // Les invitations vers ce serveur restent autorisées.
        if ((await context.resolveInvite(code)) !== context.guildId)
          return { detail: `invitation discord.gg/${code}`, messages: self };
      }
      return null;
    }
    case 'FORBIDDEN_FILES': {
      const file = findForbiddenFile(facts.attachments, context.blockedExtensions);
      return file ? { detail: `fichier interdit .${file.extension}`, messages: self } : null;
    }
    case 'BANNED_WORDS': {
      const terms = await context.bannedTerms();
      if (terms.length === 0 || !facts.content) return null;
      const match = findBannedTerm(facts.prepared(), terms);
      if (!match) return null;
      return match.evasion
        ? {
            detail: `mot interdit « ${match.term} » déguisé`,
            messages: self,
            incident: 'RULE_EVASION',
          }
        : { detail: `mot interdit « ${match.term} »`, messages: self };
    }
    case 'MASS_MENTION': {
      if (facts.everyoneAttempt)
        return {
          detail: 'tentative de mention @everyone / @here sans autorisation',
          messages: self,
        };
      if (facts.mentions >= settings.threshold)
        return { detail: `${facts.mentions} mentions dans un message`, messages: self };
      const recent = inWindow(facts, settings.windowSeconds);
      const total = recent.reduce((sum, entry) => sum + entry.mentions, 0);
      if (total >= settings.threshold * 2) {
        return {
          detail: `${total} mentions en ${settings.windowSeconds} s`,
          messages: asTargets(recent.filter((entry) => entry.mentions > 0)),
        };
      }
      return null;
    }
    case 'SPAM_RATE': {
      const recent = inWindow(facts, settings.windowSeconds);
      return recent.length >= settings.threshold
        ? {
            detail: `${recent.length} messages en ${settings.windowSeconds} s`,
            messages: asTargets(recent),
          }
        : null;
    }
    case 'SPAM_DUPLICATE': {
      if (!current?.normalized) return null;
      const same = inWindow(facts, settings.windowSeconds).filter(
        (entry) => entry.normalized === current.normalized,
      );
      const channels = new Set(same.map((entry) => entry.channelId)).size;
      return same.length >= settings.threshold
        ? {
            detail: `${same.length} messages identiques en ${settings.windowSeconds} s${channels > 1 ? ` dans ${channels} salons` : ''}`,
            messages: asTargets(same),
          }
        : null;
    }
    case 'SPAM_LINKS': {
      const withLinks = inWindow(facts, settings.windowSeconds).filter((entry) => entry.hasLink);
      return withLinks.length >= settings.threshold
        ? {
            detail: `${withLinks.length} messages avec lien en ${settings.windowSeconds} s`,
            messages: asTargets(withLinks),
          }
        : null;
    }
    case 'SPAM_EMOJI': {
      const emojis = countEmojis(facts.content);
      return emojis >= settings.threshold
        ? { detail: `${emojis} emojis dans un message`, messages: self }
        : null;
    }
    case 'SPAM_FLOOD': {
      const lines = countLines(facts.content);
      if (lines >= settings.threshold)
        return { detail: `${lines} lignes dans un message`, messages: self };
      const run = longestRun(facts.content);
      return run >= 50
        ? { detail: `${run} caractères identiques à la suite`, messages: self }
        : null;
    }
  }
}
