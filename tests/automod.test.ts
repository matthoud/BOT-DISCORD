import { describe, expect, it } from 'vitest';

process.env.DISCORD_TOKEN = 'jeton-de-test';
process.env.DISCORD_CLIENT_ID = '123456789012345678';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'fatal';

import { takeSanctionSlot } from '../src/modules/security/services/automod/automod.service';
import {
  extensionOf,
  findBannedTerm,
  findForbiddenFile,
  normalizeExtension,
  normalizeTerm,
  prepareText,
} from '../src/modules/security/services/automod/words';
import {
  detectLookalike,
  levenshtein,
  matchesDomain,
  normalizeDomainInput,
  skeleton,
} from '../src/modules/security/services/automod/domains';
import {
  detect,
  type DetectionContext,
  type MessageFacts,
  type TrackedMessage,
} from '../src/modules/security/services/automod/rules';
import {
  countEmojis,
  extractInviteCodes,
  extractUrls,
  hostnameOf,
  longestRun,
  mentionsEveryone,
  normalizeContent,
} from '../src/modules/security/services/automod/text';

describe('analyse du texte', () => {
  it('extrait liens, hôtes et invitations', () => {
    expect(extractUrls('voir https://exemple.fr/page, et (http://a.b.com).')).toEqual([
      'https://exemple.fr/page',
      'http://a.b.com',
    ]);
    expect(hostnameOf('https://WWW.Exemple.FR./x')).toBe('www.exemple.fr');
    expect(hostnameOf('https://localhost')).toBeNull();
    expect(
      extractInviteCodes(
        'rejoins discord.gg/abc123 ou https://discord.com/invite/XyZ et discord.gg/abc123',
      ),
    ).toEqual(['abc123', 'XyZ']);
  });

  it('compte emojis, répétitions et mentions générales', () => {
    expect(countEmojis('😀😀 👍🏽 <:pepe:123456789012345678> 👨‍👩‍👧')).toBe(5);
    expect(longestRun('salut aaaaaaa !')).toBe(7);
    expect(mentionsEveryone('coucou @everyone')).toBe(true);
    expect(mentionsEveryone('mon.adresse@here.fr')).toBe(false);
    expect(mentionsEveryone('@here.')).toBe(true);
    expect(mentionsEveryone('venez @here, vite')).toBe(true);
    expect(mentionsEveryone('contact@everyone.com')).toBe(false);
    expect(normalizeContent('  Ça   VA  ')).toBe('ca va');
  });
});

describe('domaines', () => {
  it('lit un domaine saisi et le compare avec ses sous-domaines', () => {
    expect(normalizeDomainInput('https://www.Exemple.fr/page')).toBe('exemple.fr');
    expect(normalizeDomainInput('*.exemple.fr')).toBe('exemple.fr');
    expect(normalizeDomainInput('pas un domaine')).toBeNull();
    expect(normalizeDomainInput('localhost')).toBeNull();
    expect(matchesDomain('cdn.exemple.fr', 'exemple.fr')).toBe(true);
    expect(matchesDomain('exemple.fr.pirate.io', 'exemple.fr')).toBe(false);
  });

  it('repère les imitations de sites connus', () => {
    for (const host of [
      'disc0rd.gift',
      'dlscord.com',
      'discord-nitro.com',
      'steamcommunlty.com',
      'steamcommunity.ru',
      'paypa1.com',
      'xn--dscord-3ye.com',
    ]) {
      expect(detectLookalike(host), host).not.toBeNull();
    }
    expect(skeleton('d1sc0rd')).toBe('dlscord');
    expect(levenshtein('dlscord', 'discord')).toBe(1);
  });

  it('ne signale jamais un domaine officiel ni un domaine simplement inconnu', () => {
    for (const host of [
      'discord.com',
      'cdn.discordapp.com',
      'store.steampowered.com',
      'www.youtube.com',
      'exemple.fr',
      'team.com',
      'discordjs.guide',
      'github.com',
      'jeuxvideo.com',
    ]) {
      expect(detectLookalike(host), host).toBeNull();
    }
  });
});

const tracked = (index: number, overrides: Partial<TrackedMessage> = {}): TrackedMessage => ({
  at: 1_000_000 + index * 100,
  messageId: `m${index}`,
  channelId: 'c1',
  normalized: `message ${index}`,
  mentions: 0,
  hasLink: false,
  ...overrides,
});

const facts = (history: TrackedMessage[], overrides: Partial<MessageFacts> = {}): MessageFacts => {
  const content = overrides.content ?? '';
  return {
    content,
    hosts: [],
    inviteCodes: [],
    mentions: 0,
    everyoneAttempt: false,
    attachments: [],
    prepared: () => prepareText(content),
    history,
    now: history.at(-1)!.at,
    ...overrides,
  };
};

const context = (overrides: Partial<DetectionContext> = {}): DetectionContext => ({
  allowedDomains: [],
  blockedDomains: [],
  blockedExtensions: [],
  bannedTerms: async () => [],
  resolveInvite: async () => null,
  guildId: 'g',
  ...overrides,
});

describe('règles', () => {
  const settings = { threshold: 3, windowSeconds: 5 };

  it('messages trop rapides : supprime toute la rafale', async () => {
    const burst = [tracked(1), tracked(2), tracked(3)];
    const violation = await detect('SPAM_RATE', facts(burst), settings, context());
    expect(violation?.messages.map((m) => m.messageId)).toEqual(['m1', 'm2', 'm3']);
    expect(await detect('SPAM_RATE', facts(burst.slice(0, 2)), settings, context())).toBeNull();
  });

  it('messages identiques, y compris dans plusieurs salons', async () => {
    const copies = [
      tracked(1, { normalized: 'achetez', channelId: 'a' }),
      tracked(2),
      tracked(3, { normalized: 'achetez', channelId: 'b' }),
      tracked(4, { normalized: 'achetez', channelId: 'c' }),
    ];
    const violation = await detect('SPAM_DUPLICATE', facts(copies), settings, context());
    expect(violation?.detail).toContain('dans 3 salons');
    expect(violation?.messages).toHaveLength(3);
  });

  it('emojis, flood et rafales de liens', async () => {
    const one = [tracked(1)];
    expect(
      await detect('SPAM_EMOJI', facts(one, { content: '😀😀😀' }), settings, context()),
    ).not.toBeNull();
    expect(
      await detect('SPAM_FLOOD', facts(one, { content: 'a\nb\nc' }), settings, context()),
    ).not.toBeNull();
    expect(
      await detect(
        'SPAM_FLOOD',
        facts(one, { content: 'x'.repeat(60) }),
        { threshold: 15, windowSeconds: 5 },
        context(),
      ),
    ).not.toBeNull();
    const links = [
      tracked(1, { hasLink: true }),
      tracked(2, { hasLink: true }),
      tracked(3, { hasLink: true }),
    ];
    expect(await detect('SPAM_LINKS', facts(links), settings, context())).not.toBeNull();
  });

  it('domaines interdits et phishing, la liste blanche ayant le dernier mot', async () => {
    const one = [tracked(1)];
    const blocked = context({ blockedDomains: ['casino.example'] });
    expect(
      await detect(
        'LINK_BLACKLIST',
        facts(one, { hosts: ['win.casino.example'] }),
        settings,
        blocked,
      ),
    ).not.toBeNull();
    expect(
      await detect('LINK_BLACKLIST', facts(one, { hosts: ['exemple.fr'] }), settings, blocked),
    ).toBeNull();
    expect(
      await detect(
        'LINK_PHISHING',
        facts(one, { hosts: ['discord-nitro.com'] }),
        settings,
        context(),
      ),
    ).not.toBeNull();
    expect(
      await detect(
        'LINK_PHISHING',
        facts(one, { hosts: ['discord-nitro.com'] }),
        settings,
        context({ allowedDomains: ['discord-nitro.com'] }),
      ),
    ).toBeNull();
  });

  it('invitations : seules celles vers ce serveur passent', async () => {
    const one = [tracked(1)];
    const ctx = context({ resolveInvite: async (code) => (code === 'maison' ? 'g' : 'autre') });
    expect(
      await detect('INVITES', facts(one, { inviteCodes: ['maison'] }), settings, ctx),
    ).toBeNull();
    expect(
      await detect('INVITES', facts(one, { inviteCodes: ['maison', 'pub'] }), settings, ctx),
    ).not.toBeNull();
  });

  it('mentions : dans un message, cumulées, ou @everyone sans autorisation', async () => {
    const one = [tracked(1)];
    expect(
      await detect('MASS_MENTION', facts(one, { mentions: 3 }), settings, context()),
    ).not.toBeNull();
    expect(
      await detect('MASS_MENTION', facts(one, { everyoneAttempt: true }), settings, context()),
    ).not.toBeNull();
    const spread = [
      tracked(1, { mentions: 2 }),
      tracked(2, { mentions: 2 }),
      tracked(3, { mentions: 2 }),
    ];
    expect(
      await detect('MASS_MENTION', facts(spread, { mentions: 2 }), settings, context()),
    ).not.toBeNull();
    expect(
      await detect('MASS_MENTION', facts(one, { mentions: 2 }), settings, context()),
    ).toBeNull();
  });

  it('une seule sanction par incident pendant une minute', () => {
    expect(takeSanctionSlot('g:u:SPAM', 0)).toBe(true);
    expect(takeSanctionSlot('g:u:SPAM', 30_000)).toBe(false);
    expect(takeSanctionSlot('g:u:LINK', 30_000)).toBe(true);
    expect(takeSanctionSlot('g:u:SPAM', 61_000)).toBe(true);
  });
});

describe('mots interdits', () => {
  const terms = [
    { term: 'connard', partial: false },
    { term: 'va te faire', partial: false },
    { term: 'con', partial: false },
  ];
  const find = (text: string, list = terms) => findBannedTerm(prepareText(text), list);

  it('normalise les termes saisis', () => {
    expect(normalizeTerm('  CONNÂRD ')).toBe('connard');
    expect(normalizeTerm('Va  te, faire !')).toBe('va te faire');
    expect(normalizeTerm('!!! ...')).toBeNull();
    expect(normalizeTerm('a'.repeat(101))).toBeNull();
  });

  it('trouve un mot entier, sans tenir compte des majuscules ni des accents', () => {
    expect(find('Quel CONNÂRD celui-là')).toEqual({ term: 'connard', evasion: false });
    expect(find("t'es con.")).toEqual({ term: 'con', evasion: false });
  });

  it('ne bloque pas un mot plus long qui contient le terme', () => {
    expect(find('Un bon conseil, une contribution, du contenu')).toBeNull();
    expect(find('Contactez-nous par écrit')).toBeNull();
  });

  it('trouve une expression entière, mot pour mot', () => {
    expect(find('Mais va te faire voir')).toEqual({ term: 'va te faire', evasion: false });
    expect(find('va, te ; faire')).toEqual({ term: 'va te faire', evasion: false });
    expect(find('Je vais te faire un gâteau')).toBeNull();
  });

  it('repère les déguisements et les signale comme contournement', () => {
    for (const text of [
      'c0nn4rd',
      'c.o.n.n.a.r.d',
      'C O N N A R D',
      'connnnnnard',
      'c-o-n',
      '©onnard',
    ]) {
      expect(find(text, terms)?.evasion, text).toBe(text === '©onnard' ? undefined : true);
    }
  });

  it('un terme partiel est cherché aussi dans les mots', () => {
    const list = [{ term: 'arnaque', partial: true }];
    expect(find('Encore des arnaqueurs', list)).toEqual({ term: 'arnaque', evasion: false });
    expect(find('4rn4qu3urs !', list)).toEqual({ term: 'arnaque', evasion: true });
  });

  it('les nombres ordinaires ne déclenchent rien', () => {
    expect(find('Rendez-vous le 14 à 18h, salle 3', terms)).toBeNull();
  });
});

describe('fichiers interdits', () => {
  it('normalise les extensions saisies', () => {
    expect(normalizeExtension('.EXE')).toBe('exe');
    expect(normalizeExtension('ps1')).toBe('ps1');
    expect(normalizeExtension('e x e')).toBeNull();
    expect(normalizeExtension('')).toBeNull();
  });

  it('retient la dernière extension du nom', () => {
    expect(extensionOf('photo.jpg.exe')).toBe('exe');
    expect(extensionOf('SETUP.EXE')).toBe('exe');
    expect(extensionOf('setup.exe.')).toBe('exe');
    expect(extensionOf('LISEZMOI')).toBeNull();
  });

  it('signale le premier fichier interdit', () => {
    expect(findForbiddenFile(['a.png', 'b.jpg.scr'], ['exe', 'scr'])).toEqual({
      filename: 'b.jpg.scr',
      extension: 'scr',
    });
    expect(findForbiddenFile(['a.png', 'notes.txt'], ['exe'])).toBeNull();
  });
});

describe('règles de contenu', () => {
  const one = [tracked(1)];

  it('mots interdits : incident de contournement si le terme est déguisé', async () => {
    const ctx = context({ bannedTerms: async () => [{ term: 'connard', partial: false }] });
    const plain = await detect(
      'BANNED_WORDS',
      facts(one, { content: 'espèce de connard' }),
      { threshold: 1, windowSeconds: 1 },
      ctx,
    );
    expect(plain?.incident).toBeUndefined();
    expect(plain?.detail).toContain('connard');
    const disguised = await detect(
      'BANNED_WORDS',
      facts(one, { content: 'c.o.n.n.a.r.d' }),
      { threshold: 1, windowSeconds: 1 },
      ctx,
    );
    expect(disguised?.incident).toBe('RULE_EVASION');
    expect(
      await detect(
        'BANNED_WORDS',
        facts(one, { content: 'bonjour' }),
        { threshold: 1, windowSeconds: 1 },
        ctx,
      ),
    ).toBeNull();
  });

  it('mots interdits : rien sans liste', async () => {
    expect(
      await detect(
        'BANNED_WORDS',
        facts(one, { content: 'connard' }),
        { threshold: 1, windowSeconds: 1 },
        context(),
      ),
    ).toBeNull();
  });

  it('fichiers interdits : selon la liste du serveur', async () => {
    const ctx = context({ blockedExtensions: ['exe'] });
    const hit = await detect(
      'FORBIDDEN_FILES',
      facts(one, { attachments: ['jeu.exe'] }),
      { threshold: 1, windowSeconds: 1 },
      ctx,
    );
    expect(hit?.detail).toBe('fichier interdit .exe');
    expect(
      await detect(
        'FORBIDDEN_FILES',
        facts(one, { attachments: ['jeu.zip'] }),
        { threshold: 1, windowSeconds: 1 },
        ctx,
      ),
    ).toBeNull();
  });
});
