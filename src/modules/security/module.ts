import { pruneIncidents } from '../../core/database/repositories/security.repository';
import { logger } from '../../core/logger';
import { scheduler } from '../../core/scheduler';
import type { BotModule } from '../../types';
import { registerMessageGuard } from '../../core/messages/guards';
import { processSecurityLevels } from './services/antiraid.service';
import { automodGuard } from './services/automod/automod.service';
import { releaseExpiredQuarantines } from './services/quarantine.service';
import { processExpiredVerifications } from './services/verification.service';
import { pruneVerifications } from '../../core/database/repositories/verification.repository';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Durée de conservation des incidents de sécurité. */
export const INCIDENT_RETENTION_DAYS = 180;

const securityModule: BotModule = {
  id: 'security',
  name: 'Sécurité',
  description: 'Incidents de sécurité, alertes au staff et protections automatiques du serveur.',
  emoji: '🔒',
  canDisable: true,
  // Aucune protection ne s'applique sans décision d'un administrateur : `/module enable`.
  defaultEnabled: false,
  init() {
    // Anti-spam, anti-lien et anti-mentions : chaque message est examiné une fois.
    registerMessageGuard('security:automod', automodGuard);
    scheduler.register({
      name: 'security:verification',
      intervalSeconds: 60,
      run: ({ client }) => processExpiredVerifications(client),
    });
    scheduler.register({
      name: 'security:raid',
      intervalSeconds: 30,
      run: ({ client }) => processSecurityLevels(client),
    });
    scheduler.register({
      name: 'security:quarantine',
      intervalSeconds: 60,
      run: ({ client }) => releaseExpiredQuarantines(client),
    });
    scheduler.register({
      name: 'security:prune',
      intervalSeconds: 24 * 60 * 60,
      run: async () => {
        const removed = await pruneIncidents(
          new Date(Date.now() - INCIDENT_RETENTION_DAYS * DAY_MS),
        );
        if (removed > 0) logger.info({ removed }, 'Anciens incidents de sécurité supprimés');
        // Vérifications terminées (validées ou arrivées à échéance) conservées 30 jours.
        const verifications = await pruneVerifications(new Date(Date.now() - 30 * DAY_MS));
        if (verifications > 0) logger.info({ verifications }, 'Anciennes vérifications supprimées');
      },
    });
  },
};

export default securityModule;
