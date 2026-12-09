import { PermissionFlagsBits } from 'discord.js';
import { afterEach, describe, expect, it } from 'vitest';

process.env.DISCORD_TOKEN = 'jeton-de-test';
process.env.DISCORD_CLIENT_ID = '123456789012345678';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'fatal';

import {
  recordJoin,
  resetJoinWindow,
  targetLevel,
} from '../src/modules/security/services/antiraid.service';
import { readLockState } from '../src/modules/security/services/lockdown';
import {
  accountRisk,
  isAtLeastRisk,
  isRecentAccount,
} from '../src/modules/security/services/new-accounts';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const created = (msAgo: number) => new Date(NOW - msAgo);

describe('niveaux anti-raid', () => {
  const config = { raidJoinThreshold: 10, raidRecentAccountThreshold: 5 };

  it('monte par paliers : moitié du seuil, seuil, double du seuil', () => {
    expect(targetLevel({ total: 4, recent: 0 }, config)).toBe('NORMAL');
    expect(targetLevel({ total: 5, recent: 0 }, config)).toBe('VIGILANCE');
    expect(targetLevel({ total: 10, recent: 0 }, config)).toBe('ALERT');
    expect(targetLevel({ total: 20, recent: 0 }, config)).toBe('LOCKDOWN');
  });

  it('déclenche l’alerte sur les comptes récents, sauf si ce critère est désactivé', () => {
    expect(targetLevel({ total: 5, recent: 5 }, config)).toBe('ALERT');
    expect(targetLevel({ total: 3, recent: 3 }, config)).toBe('VIGILANCE');
    expect(targetLevel({ total: 5, recent: 5 }, { ...config, raidRecentAccountThreshold: 0 })).toBe(
      'VIGILANCE',
    );
  });

  afterEach(() => resetJoinWindow());

  it('ne compte que les arrivées encore dans la fenêtre, par serveur', () => {
    expect(recordJoin('g', { at: 0, userId: 'a', recent: true }, 30).total).toBe(1);
    expect(recordJoin('g', { at: 10_000, userId: 'b', recent: false }, 30)).toEqual({
      total: 2,
      recent: 1,
      userIds: ['a', 'b'],
    });
    expect(recordJoin('autre', { at: 10_000, userId: 'c', recent: false }, 30).total).toBe(1);
    // 31 s après la première arrivée, elle sort de la fenêtre.
    expect(recordJoin('g', { at: 31_000, userId: 'd', recent: false }, 30).userIds).toEqual([
      'b',
      'd',
    ]);
  });
});

describe('comptes récents', () => {
  it('estime le risque à partir de l’âge du compte et de l’avatar', () => {
    expect(accountRisk(created(2 * 3_600_000), true, 7, NOW)).toBe('HIGH');
    expect(accountRisk(created(3 * DAY), true, 7, NOW)).toBe('MEDIUM');
    expect(accountRisk(created(10 * DAY), false, 7, NOW)).toBe('LOW');
    expect(accountRisk(created(10 * DAY), true, 7, NOW)).toBeNull();
    expect(accountRisk(created(30 * DAY), false, 7, NOW)).toBeNull();
    expect(accountRisk(created(3_600_000), false, 0, NOW)).toBeNull();
  });

  it('compare un risque à un seuil, « jamais » compris', () => {
    expect(isAtLeastRisk('HIGH', 'MEDIUM')).toBe(true);
    expect(isAtLeastRisk('LOW', 'MEDIUM')).toBe(false);
    expect(isAtLeastRisk('HIGH', null)).toBe(false);
    expect(isRecentAccount(created(2 * DAY), 7, NOW)).toBe(true);
    expect(isRecentAccount(created(8 * DAY), 7, NOW)).toBe(false);
  });
});

describe('verrouillage', () => {
  it('lit l’état d’origine des permissions d’écriture de @everyone', () => {
    const bits = (flags: bigint[]) => ({ has: (flag: bigint) => flags.includes(flag) });
    expect(
      readLockState(
        bits([PermissionFlagsBits.SendMessages]),
        bits([PermissionFlagsBits.AddReactions]),
      ),
    ).toEqual({
      SendMessages: true,
      SendMessagesInThreads: null,
      CreatePublicThreads: null,
      AddReactions: false,
    });
  });
});
