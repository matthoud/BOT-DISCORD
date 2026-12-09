import type { GuildConfig, ModerationCase } from '@prisma/client';
import type { Interaction } from 'discord.js';
import { describe, expect, it } from 'vitest';

process.env.DISCORD_TOKEN = 'jeton-de-test';
process.env.DISCORD_CLIENT_ID = '123456789012345678';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'fatal';

import type { BotClient } from '../src/core/client';
import { handleInteraction } from '../src/core/handlers/interactions';
import {
  appealComponents,
  appealDeadline,
  appealNotice,
  isAppealOpen,
} from '../src/modules/moderation/services/appeal.presenter';
import {
  describeRule,
  PRESET_RULES,
} from '../src/modules/moderation/services/autosanction.service';

const config = (overrides: Partial<GuildConfig> = {}): GuildConfig => ({
  guildId: 'g1',
  caseCounter: 0,
  dmOnSanction: true,
  timezone: 'Europe/Paris',
  warningExpiryDays: 0,
  appealChannelId: 'staff',
  appealWindowDays: 14,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const moderationCase = (overrides: Partial<ModerationCase> = {}): ModerationCase => ({
  id: 7,
  guildId: 'g1',
  caseNumber: 3,
  type: 'WARN',
  targetId: 'u1',
  targetTag: 'u1#0001',
  moderatorId: 'm1',
  reason: 'test',
  duration: null,
  expiresAt: null,
  resolved: true,
  createdAt: new Date('2026-12-01T12:00:00Z'),
  ...overrides,
});

describe('contestation : présentation', () => {
  const now = new Date('2026-12-05T12:00:00Z').getTime();

  it('ouverte pour un avertissement, une exclusion ou un bannissement récent', () => {
    for (const type of ['WARN', 'TIMEOUT', 'BAN'] as const) {
      expect(isAppealOpen(config(), moderationCase({ type }), now), type).toBe(true);
    }
    expect(isAppealOpen(config(), moderationCase({ type: 'KICK' }), now)).toBe(false);
    expect(isAppealOpen(config(), moderationCase({ type: 'UNBAN' }), now)).toBe(false);
  });

  it('fermée sans salon du staff ou après le délai', () => {
    expect(isAppealOpen(config({ appealChannelId: null }), moderationCase(), now)).toBe(false);
    const deadline = appealDeadline(config(), moderationCase());
    expect(deadline.toISOString()).toBe('2026-12-15T12:00:00.000Z');
    expect(isAppealOpen(config(), moderationCase(), deadline.getTime())).toBe(false);
  });

  it('le bouton désigne le serveur puis le cas', () => {
    const [row] = appealComponents(config(), moderationCase({ createdAt: new Date() }));
    const button = row!.toJSON().components[0] as { custom_id: string };
    expect(button.custom_id).toBe('moderation:appeal|g1|7');
    expect(appealNotice(config({ appealChannelId: null }), moderationCase())).toBeNull();
  });

  it('échelle type du cahier des charges', () => {
    expect(PRESET_RULES.map((rule) => `${rule.threshold}: ${describeRule(rule)}`)).toEqual([
      '2: Avertissement renforcé',
      '3: Exclusion temporaire de 10 minutes',
      '4: Exclusion temporaire de 1 heure',
      '5: Intervention du staff',
    ]);
  });
});

describe('interactions en message privé', () => {
  function setup(withDirect: boolean) {
    const calls: { guildId: string; args: string[] }[] = [];
    const errors: string[] = [];
    const handler = {
      id: 'moderation:appeal',
      moduleId: 'moderation',
      execute: async () => {
        calls.push({ guildId: 'en-serveur', args: [] });
      },
      ...(withDirect
        ? {
            executeDirect: async (_: unknown, guild: { id: string }, args: string[]) => {
              calls.push({ guildId: guild.id, args });
            },
          }
        : {}),
    };
    const client = {
      components: new Map([[handler.id, handler]]),
      // Module indispensable : aucune lecture de la base pour savoir s'il est actif.
      modules: new Map([['moderation', { canDisable: false }]]),
      guilds: { cache: new Map([['g1', { id: 'g1' }]]) },
    } as unknown as BotClient;
    const interaction = (customId: string) =>
      ({
        customId,
        guildId: null,
        user: { id: 'u1' },
        isChatInputCommand: () => false,
        isAutocomplete: () => false,
        isMessageComponent: () => true,
        isModalSubmit: () => false,
        inCachedGuild: () => false,
        inGuild: () => false,
        isRepliable: () => true,
        replied: false,
        deferred: false,
        reply: async ({ embeds }: { embeds: { data: { description?: string } }[] }) => {
          errors.push(embeds[0]?.data.description ?? '');
        },
      }) as unknown as Interaction;
    return { client, interaction, calls, errors };
  }

  it('transmet au gestionnaire prévu pour les messages privés, sans l’identifiant du serveur', async () => {
    const { client, interaction, calls } = setup(true);
    await handleInteraction(client, interaction('moderation:appeal|g1|7'));
    expect(calls).toEqual([{ guildId: 'g1', args: ['7'] }]);
  });

  it('ignore les composants qui ne le prévoient pas', async () => {
    const { client, interaction, calls, errors } = setup(false);
    await handleInteraction(client, interaction('moderation:appeal|g1|7'));
    expect(calls).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('refuse un serveur où le bot n’est plus', async () => {
    const { client, interaction, calls, errors } = setup(true);
    await handleInteraction(client, interaction('moderation:appeal|g-inconnu|7'));
    expect(calls).toEqual([]);
    expect(errors[0]).toContain("n'est plus présent");
  });
});
