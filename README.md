# Bot Discord modulaire

Bot Discord communautaire et gaming, pensé pour plusieurs serveurs et pour accueillir de nouveaux
modules sans toucher à l'existant : administration, modération, logs, bienvenue, divertissement,
niveaux, économie, suggestions, sondages, événements, flux RSS et jeux gratuits.

- **Langage** : TypeScript (Node.js 22 recommandé, ≥ 20.12)
- **Discord** : discord.js v14 (commandes slash, boutons, menus, modals)
- **Données** : PostgreSQL + Prisma
- **Logs techniques** : Pino

Documentation complémentaire :

- [docs/commandes.md](docs/commandes.md) : référence complète des commandes et de leurs options,
  générée à partir du code (`npm run docs:commands`) ;
- [docs/sources-gaming.md](docs/sources-gaming.md) : sources des données gaming, conditions
  d'utilisation, sources écartées et ajout d'une source ;
- [docs/tests-discord.md](docs/tests-discord.md) : vérifications à faire sur Discord après un
  déploiement.

## Sommaire

1. [Fonctionnalités](#fonctionnalités)
2. [Créer le bot sur le Developer Portal](#créer-le-bot-sur-le-developer-portal)
3. [Installation en développement](#installation-en-développement)
4. [Configuration du fichier .env](#configuration-du-fichier-env)
5. [Base de données](#base-de-données)
6. [Lancement](#lancement)
7. [Premiers pas sur un serveur](#premiers-pas-sur-un-serveur)
8. [Déploiement sur Debian](#déploiement-sur-debian)
9. [Mise à jour du bot](#mise-à-jour-du-bot)
10. [Architecture](#architecture)
11. [Sanctions progressives et contestations](#sanctions-progressives-et-contestations)
12. [Module Niveaux](#module-niveaux)
13. [Module Économie](#module-économie)
14. [Module Suggestions](#module-suggestions)
15. [Module Sondages](#module-sondages)
16. [Module Événements](#module-événements)
17. [Module Flux RSS](#module-flux-rss)
18. [Module Gaming](#module-gaming)
19. [Module Sécurité](#module-sécurité)
20. [Ajouter une commande](#ajouter-une-commande)
21. [Créer un module](#créer-un-module)
22. [Permissions](#permissions)
23. [Tests et qualité](#tests-et-qualité)
24. [Dépannage](#dépannage)

## Fonctionnalités

| Module | Commandes |
|---|---|
| 🛠️ Administration | `/serverinfo` `/userinfo` `/avatar` `/role add\|remove\|info` `/clear` `/slowmode` `/lock` `/unlock` `/nick` `/announce` |
| 🛡️ Modération | `/ban` `/unban` `/kick` `/timeout` `/untimeout` `/warn` `/warnings` `/clearwarnings` `/history` `/sanctions add\|remove\|list\|preset\|validity\|appeals` |
| 📜 Logs | `/logs setup\|test` |
| 👋 Bienvenue | `/welcome setup` |
| 🎉 Divertissement | `/8ball` `/coinflip` `/dice` `/meme` `/joke` `/ship` `/hug` `/slap` `/choose` |
| 📊 Sondages | `/poll create` `/poll results` |
| 🧰 Utilitaires | `/help` `/ping` `/config view\|dm-sanctions\|timezone` `/module list\|enable\|disable` `/permissions allow\|deny\|reset\|list` `/preferences mp` |
| ⭐ Niveaux *(à activer)* | `/rank [membre]` `/leaderboard` `/level config` `/level rewards add\|remove\|list` |
| 🪙 Économie *(à activer)* | `/balance [membre]` `/daily` `/weekly` `/pay` `/shop` `/buy` `/inventory [membre]` `/economy leaderboard\|history` `/economy-admin config\|give\|take` `/shop-admin add\|edit\|remove` |
| 💡 Suggestions *(à activer)* | `/suggest` `/suggestions list\|view` `/suggestions-admin config` |
| 📅 Événements *(à activer)* | `/event list` `/event-admin create\|edit\|delete` `/reminder create\|list\|delete` |
| 🎮 Gaming *(à activer)* | `/gaming free\|sources` `/gaming-admin setup\|config\|filters\|mention\|test\|pause\|resume` |
| 📡 Flux RSS *(à activer)* | `/rss add\|remove\|list\|info\|test\|pause\|resume\|refresh\|edit\|filters` `/rss config view\|category-add\|category-edit\|category-remove` |
| 🔒 Sécurité *(à activer)* | `/security status\|incidents\|incident\|raid-start\|raid-end\|verifications` `/security-admin config\|alerts\|exempt-add\|exempt-remove\|test-alert\|quarantine-setup\|antiraid\|raid-channel-add\|raid-channel-remove\|new-accounts\|verification-setup\|verification-disable\|rule\|rules\|whitelist\|blacklist\|words\|extensions` `/quarantine add\|remove\|list\|info` |

Les modules marqués *(à activer)* sont inactifs sur un serveur tant qu'un administrateur n'a pas
lancé `/module enable`.

Points notables :

- **Niveaux** : chaque message rapporte de l'XP (15 à 25 par défaut, un gain par minute au plus).
  `/level config` ouvre un panneau pour régler les gains, la progression, le message et le salon
  des annonces, ainsi que les salons et rôles qui ne rapportent pas d'XP. `/level rewards` attribue
  un rôle à un niveau donné. `/rank` affiche une carte en image, `/leaderboard` les 100 premiers.
  Détail dans [Module Niveaux](#module-niveaux).
- **Économie** : une monnaie propre à chaque serveur, des récompenses quotidienne et hebdomadaire,
  des gains en discutant, des paiements entre membres, une boutique (articles et rôles) et un
  inventaire. Un solde ne peut jamais devenir négatif. Détail dans
  [Module Économie](#module-économie).
- **Suggestions** : `/suggest` publie l'idée d'un membre dans un salon dédié, où chacun vote par
  boutons ; le staff accepte, refuse ou répond depuis le message. Détail dans
  [Module Suggestions](#module-suggestions).
- **Sondages** : `/poll create` publie un sondage à boutons (2 à 10 réponses, choix unique ou
  multiple, durée de 1 minute à 30 jours, résultats en direct ou à la clôture). Détail dans
  [Module Sondages](#module-sondages).
- **Événements** : annonce avec date, description, image, inscriptions par boutons, nombre de
  places et rappel automatique avant le début ; rappels personnels avec `/reminder`. Les dates
  sont lues dans le fuseau horaire du serveur. Détail dans [Module Événements](#module-événements).
- **Flux RSS** : n'importe quel flux RSS ou Atom publié dans un salon, avec filtres par mots-clés,
  auteurs et catégories, mots prioritaires, catégories d'affichage et aucun doublon. Détail dans
  [Module Flux RSS](#module-flux-rss).

- **Modération** : chaque action exige une raison, reçoit un numéro de cas propre au serveur, est
  enregistrée en base et publiée dans le salon de logs de modération. La hiérarchie des rôles est
  vérifiée pour le modérateur *et* pour le bot. `/ban` accepte une durée (`7j`, `12h`…) : le
  débannissement est alors automatique, même après un redémarrage.
- **Sanctions automatiques** : `/sanctions add seuil:3 action:Exclusion temporaire duree:1h`
  applique la sanction quand un membre atteint 3 avertissements actifs. Voir
  [Sanctions progressives et contestations](#sanctions-progressives-et-contestations).
- **Logs** : cinq catégories (membres, messages, salons, rôles, modération), un salon par catégorie.
- **Bienvenue** : messages d'arrivée et de départ avec `{user}`, `{username}`, `{server}`,
  `{memberCount}`, rôle automatique, aperçu avant activation.
- **Multi-serveurs** : toutes les données sont isolées par `guildId`. Chaque module (sauf
  Utilitaires) s'active ou se désactive par serveur avec `/module`.

## Créer le bot sur le Developer Portal

1. Ouvrez <https://discord.com/developers/applications> puis **New Application**.
2. **General Information** : copiez l'**Application ID** → variable `DISCORD_CLIENT_ID`.
3. **Bot** → **Reset Token** : copiez le token → variable `DISCORD_TOKEN`. Il n'est affiché
   qu'une fois. Ne le partagez jamais et ne le commitez jamais.

### Intents

Dans **Bot → Privileged Gateway Intents**, activez :

| Intent | Utilité |
|---|---|
| **Server Members Intent** | Arrivées et départs, changements de pseudo et de rôles, bienvenue |
| **Message Content Intent** | Afficher le contenu des messages modifiés ou supprimés dans les logs |

Sans ces deux intents, le bot refuse de se connecter (erreur `Used disallowed intents`).
Les intents non privilégiés (`Guilds`, `GuildModeration`, `GuildMessages`) sont demandés
automatiquement.

### Invitation (OAuth2)

Dans **OAuth2 → URL Generator** :

- **Scopes** : `bot` et `applications.commands`.
- **Bot Permissions** :

| Permission | Utilisée par |
|---|---|
| Voir les salons, Envoyer des messages, Intégrer des liens, Voir l'historique des messages | Toutes les réponses, logs, bienvenue |
| Gérer les messages | `/clear` |
| Gérer les salons | `/slowmode` |
| Gérer les rôles | `/role`, `/lock`, `/unlock`, rôle automatique, récompenses de niveau, rôles vendus en boutique |
| Gérer les pseudos | `/nick` |
| Expulser des membres | `/kick` |
| Bannir des membres | `/ban`, `/unban` |
| Exclure temporairement des membres | `/timeout`, `/untimeout` |
| Mentionner @everyone, @here et tous les rôles | Facultatif : `/announce` avec mention, et rôle mentionné par les flux RSS ou les annonces gaming lorsqu'il n'est pas « mentionnable » |

Ouvrez l'URL générée pour inviter le bot.

> **Important** : dans **Paramètres du serveur → Rôles**, placez le rôle du bot **au-dessus** des
> rôles qu'il doit gérer ou sanctionner. Discord interdit à un bot d'agir sur un rôle supérieur ou
> égal au sien.

## Installation en développement

Prérequis : Node.js 22 (≥ 20.12), npm, et PostgreSQL (ou Docker pour le lancer).

```bash
git clone <url-du-depot> discord-bot
cd discord-bot
npm install
cp .env.example .env      # sous Windows : copy .env.example .env
```

## Configuration du fichier .env

| Variable | Obligatoire | Description |
|---|---|---|
| `DISCORD_TOKEN` | oui | Token du bot |
| `DISCORD_CLIENT_ID` | oui | ID de l'application |
| `DEV_GUILD_ID` | non | ID d'un serveur de test : les commandes n'y sont déployées que là, instantanément. Laisser vide en production |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | avec Docker | Identifiants de la base créée par Docker Compose |
| `DATABASE_URL` | oui | URL PostgreSQL utilisée par Prisma |
| `NODE_ENV` | non | `development` (défaut) ou `production` |
| `LOG_LEVEL` | non | `fatal`, `error`, `warn`, `info` (défaut), `debug`, `trace` |

La configuration est validée au démarrage : une variable manquante ou invalide arrête le bot avec
un message qui nomme la variable (jamais sa valeur). Le fichier `.env` est ignoré par git.

## Base de données

### Option A : PostgreSQL avec Docker (recommandé en développement)

```bash
docker compose up -d db
```

La base écoute sur `127.0.0.1:5432` avec les identifiants `POSTGRES_*` du `.env`. Vérifiez que
`DATABASE_URL` utilise les mêmes.

### Option B : PostgreSQL installé sur Debian

```bash
sudo apt update && sudo apt install -y postgresql
sudo -u postgres psql -c "CREATE USER discordbot WITH PASSWORD 'un-mot-de-passe-solide';"
sudo -u postgres psql -c "CREATE DATABASE discordbot OWNER discordbot;"
```

Puis dans `.env` :
`DATABASE_URL=postgresql://discordbot:un-mot-de-passe-solide@localhost:5432/discordbot?schema=public`

### Initialisation

```bash
npm run db:deploy     # applique les migrations de prisma/migrations
```

Après une modification de `prisma/schema.prisma`, créez une migration avec
`npm run db:migrate -- --name description_du_changement`, puis commitez le dossier généré.

## Lancement

```bash
npm run commands:deploy   # enregistre les commandes slash auprès de Discord
npm run dev               # lance le bot avec rechargement automatique
```

`commands:deploy` n'est à relancer que lorsqu'une commande est ajoutée, supprimée ou que ses
options changent. Avec `DEV_GUILD_ID`, l'effet est immédiat ; sans, le déploiement est global et
peut mettre jusqu'à une heure à se propager. `npm run commands:deploy -- --clear` supprime les
commandes de la cible (utile pour retirer les commandes du serveur de test avant un déploiement
global, afin d'éviter les doublons).

Production, sans Docker :

```bash
npm run build                  # compile vers dist/
npm run commands:deploy:prod
npm start
```

## Premiers pas sur un serveur

1. `/help` : vue d'ensemble des modules et commandes.
2. `/logs setup` : choisissez un salon par catégorie de logs, puis `/logs test` pour vérifier que
   chaque salon reçoit bien un message (la commande indique la cause en cas de problème).
3. `/welcome setup` : choisissez le salon, ajustez les messages, cliquez sur **Aperçu**, puis **Activer**.
4. `/sanctions add` : définissez vos sanctions automatiques.
5. `/config timezone` : fuseau horaire du serveur (`Europe/Paris` par défaut), utilisé pour les
   dates des événements et des rappels.
6. `/module list` puis `/module enable` pour les modules à activer (niveaux, économie, suggestions,
   événements, flux RSS, gaming), et leur configuration : `/level config`, `/economy-admin config`,
   `/suggestions-admin config`, `/rss add`, `/gaming-admin setup`.
7. `/config view` : résumé de la configuration du serveur.

## Déploiement sur Debian

### Avec Docker Compose (le plus simple)

```bash
sudo apt update && sudo apt install -y docker.io docker-compose-v2 git
git clone <url-du-depot> /opt/discord-bot && cd /opt/discord-bot
cp .env.example .env && nano .env          # token, ID, mot de passe de la base
chmod 600 .env
docker compose up -d --build
docker compose run --rm bot node dist/scripts/deploy-commands.js
docker compose logs -f bot
```

Le conteneur applique les migrations à chaque démarrage, tourne sous un utilisateur sans
privilèges et redémarre automatiquement. Dans le réseau Docker, `DATABASE_URL` est redéfinie
automatiquement pour pointer vers le service `db`. Les données PostgreSQL sont dans le volume
`db_data`, les logs dans `bot_logs`.

Sauvegarde de la base :

```bash
docker compose exec db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > sauvegarde.sql
```

### Sans Docker (systemd)

**Installation existante, dans n'importe quel dossier** (par exemple `/discord-bot`) : depuis le
dossier du bot, une seule fois, arrêtez le bot s'il tourne déjà à la main, puis lancez

```bash
sudo bash scripts/install-service.sh
```

Le script compile le bot, crée le service `discord-bot` adapté au dossier et à son propriétaire,
puis le démarre. Le bot démarre ensuite avec le serveur, applique les migrations en attente et
redémarre s'il s'arrête ; si la base n'est pas encore prête au démarrage, il réessaie toutes les
10 secondes. Après une mise à jour : `npm run build` puis `systemctl restart discord-bot`.

**Nouvelle installation avec un utilisateur dédié**, dans `/opt/discord-bot` :

```bash
# Node.js 22 (dépôt NodeSource) et PostgreSQL
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs postgresql git

# Utilisateur dédié, sans shell
sudo useradd --system --home /opt/discord-bot --shell /usr/sbin/nologin discordbot
sudo git clone <url-du-depot> /opt/discord-bot
sudo chown -R discordbot:discordbot /opt/discord-bot
cd /opt/discord-bot

sudo -u discordbot cp .env.example .env
sudo -u discordbot nano .env && sudo chmod 600 .env    # voir « Base de données », option B

sudo -u discordbot npm ci
sudo -u discordbot npm run build
sudo -u discordbot npm run commands:deploy:prod

sudo cp scripts/discord-bot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now discord-bot
journalctl -u discord-bot -f
```

Le service applique les migrations avant chaque démarrage et relance le bot en cas d'arrêt.

Les logs techniques sont écrits au format JSON sur la sortie standard et dans `logs/bot.log`.
Pour limiter la taille de ce fichier, créez `/etc/logrotate.d/discord-bot` :

```text
/opt/discord-bot/logs/*.log {
  weekly
  rotate 8
  compress
  missingok
  notifempty
  copytruncate
}
```

## Mise à jour du bot

Avant une mise à jour qui contient une migration (nouveau dossier dans `prisma/migrations`),
sauvegardez la base. Les migrations ne font qu'ajouter des tables, des colonnes et des contraintes ;
elles ne suppriment aucune donnée.

```bash
# Avec Docker
docker compose exec db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > sauvegarde-$(date +%F).sql
# Sans Docker
sudo -u postgres pg_dump <nom-de-la-base> > sauvegarde-$(date +%F).sql
```

Avec Docker :

```bash
cd /opt/discord-bot && git pull
docker compose up -d --build                                        # migrations appliquées au démarrage
docker compose run --rm bot node dist/scripts/deploy-commands.js    # si des commandes ont changé
```

Avec systemd :

```bash
cd /opt/discord-bot
sudo -u discordbot git pull
sudo -u discordbot npm ci                       # dépendances + régénération du client Prisma
sudo -u discordbot npm run build
sudo -u discordbot npm run commands:deploy:prod # si des commandes ont changé
sudo systemctl restart discord-bot              # migrations appliquées avant le démarrage
```

Installation lancée à la main (dossier quelconque, par exemple `/discord-bot`) : la séquence
complète, sans risque si une étape n'était pas nécessaire, est :

```bash
cd /discord-bot
git pull
npm install            # nouvelles dépendances ; régénère aussi le client Prisma
npm run db:deploy      # applique les migrations en attente
npm run commands:deploy
npm run build          # en mode compilé (npm start)
# puis redémarrer le bot
```

Chaque étape oubliée a un symptôme reconnaissable (voir [Dépannage](#dépannage)) : module
introuvable sans `npm install`, table absente sans `db:deploy`, commande invisible sans
`commands:deploy`, ancien comportement sans redémarrage.

Toute la configuration étant en base, un redémarrage ne fait rien perdre : les échéances (rappels,
sondages, bannissements temporaires, flux RSS, offres gaming) sont rattrapées au démarrage, sans
doublon. Seuls les cooldowns en cours sont remis à zéro.

**Petit serveur.** `npm install` et `npm run build` demandent plus de mémoire que le bot lui-même
(environ 150 Mo en fonctionnement). Si l'installation s'arrête sur « Killed », ajoutez un fichier
d'échange :

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## Architecture

```text
src/
├── index.ts                 Point d'entrée : chargement, connexion, arrêt propre
├── core/                    Socle commun, indépendant des fonctionnalités
│   ├── client.ts            Client Discord (intents, registres)
│   ├── config/env.ts        Lecture et validation du .env
│   ├── logger/              Logger Pino avec masquage des secrets
│   ├── database/            Client Prisma + repositories (seul accès à la base)
│   ├── handlers/            Chargement des modules, routage des interactions et événements
│   ├── permissions/         Garde d'accès, hiérarchie des rôles, libellés
│   ├── cooldowns/           Cooldowns par commande, membre et serveur
│   ├── scheduler/           Planificateur unique des tâches périodiques
│   ├── http/                Client HTTP sécurisé pour tous les appels vers des sites externes
│   ├── errors/              BotError + gestion globale des erreurs
│   ├── events/bus.ts        Bus interne pour la communication entre modules
│   └── ui/                  Embeds, couleurs, confirmation, pagination, customId
├── modules/                 Une fonctionnalité = un dossier
│   └── <module>/
│       ├── module.ts        Manifeste (id, nom, désactivable ou non, init)
│       ├── commands/        Commandes slash
│       ├── events/          Écouteurs d'événements Discord
│       ├── components/      Boutons, menus et modals persistants
│       └── services/        Logique métier du module
├── scripts/                 Déploiement des commandes, génération de docs/commandes.md
├── types/                   Contrats : Command, BotEvent, ComponentHandler, BotModule
└── utils/                   Fonctions génériques (durées, formatage, cache, fuseaux horaires)
prisma/                      Schéma et migrations
tests/                       Tests unitaires ; tests/integration/ : tests sur une vraie base
docs/                        Référence des commandes, sources gaming, tests Discord
scripts/                     Unité systemd
```

### Parcours d'une commande

Toutes les commandes passent par `core/handlers/interactions.ts`, dans cet ordre :

1. le module est-il activé sur ce serveur ?
2. le membre a-t-il le droit (permissions Discord et règles `/permissions`) ?
3. le bot a-t-il les permissions nécessaires dans le salon ?
4. le cooldown est-il écoulé ?
5. exécution ; toute erreur est interceptée, journalisée et traduite en message clair.

Une commande **déclare** ses exigences (`userPermissions`, `botPermissions`, `cooldown`) : elle ne
les vérifie pas elle-même. Les contrôles de hiérarchie (`assertCanActOn`, `assertCanManageRole`)
sont appelés par la commande, car ils dépendent de la cible.

### Composants interactifs

- **Persistants** (`components/`) : le `customId` vaut `module:action|argument`. Ils fonctionnent
  encore après un redémarrage. Exemple : les menus de `/logs setup`.
- **Temporaires** : identifiants préfixés `tmp:`, gérés par un collecteur local (confirmation,
  pagination). Ils expirent d'eux-mêmes.
- **En message privé** : toute interaction hors serveur est ignorée, sauf pour un composant qui
  déclare `executeDirect` (le bouton « Contester »). Son `customId` commence par l'identifiant du
  serveur : le cœur vérifie que le bot y est encore et que le module y est actif, et le gestionnaire
  vérifie lui-même que l'utilisateur a le droit d'agir.

### Tâches périodiques

Toutes les tâches de fond passent par le planificateur de `core/scheduler/` : aucun module ne crée
son propre minuteur. Un module déclare ses tâches dans la fonction `init` de son manifeste :

```ts
import { scheduler } from '../../core/scheduler';

scheduler.register({
  name: 'tickets:fermeture-auto',   // unique, de la forme module:tache
  intervalSeconds: 300,
  timeoutSeconds: 60,               // facultatif, 5 minutes par défaut
  run: async ({ client, signal }) => { /* … */ },
});
```

Le planificateur garantit que :

- une tâche ne s'exécute jamais deux fois en même temps ;
- une tâche en échec est retentée avec un délai qui double à chaque échec (une heure au plus, ou
  l'intervalle s'il est plus long), sans retarder les autres ;
- une tâche trop longue est considérée en échec et son `signal` est annulé ;
- l'échéance de chaque tâche est enregistrée dans la table `ScheduledTask` : après un redémarrage,
  une tâche en retard repart aussitôt et les autres attendent leur heure.

Les tâches démarrent une fois le bot connecté à Discord. Chaque échec est journalisé avec le nom
de la tâche et le délai avant la prochaine tentative.

### Appels vers des sites externes

Tout appel HTTP sortant passe par `httpClient` (`core/http/client.ts`), jamais par `fetch`
directement. Les adresses sont traitées comme non fiables :

- seuls HTTP et HTTPS sont acceptés, sans identifiants dans l'adresse ;
- les adresses privées, locales et réservées sont refusées, y compris après une redirection ou
  lorsqu'un nom de domaine public pointe vers une adresse interne ;
- la durée (10 s par défaut) et la taille de la réponse (2 Mo par défaut, avant comme après
  décompression) sont bornées ;
- les requêtes vers un même hôte sont espacées d'une seconde ;
- `getJson(url, schema)` valide la réponse avec un schéma zod avant de la retourner.

Les erreurs sont des `HttpError` dont le message, en français, peut être montré à l'utilisateur.

### Modèle de données

| Table | Contenu |
|---|---|
| `GuildConfig` | Racine d'un serveur : préférences générales, fuseau horaire, compteur de cas |
| `ScheduledTask` | État des tâches périodiques (globale, sans lien avec un serveur) |
| `UserConfig` | Préférences d'un utilisateur |
| `ModuleConfig` | Activation et réglages d'un module pour un serveur |
| `ModerationCase` | Chaque action de modération, numérotée par serveur |
| `Warning` | Avertissements (actifs ou effacés), reliés à leur cas |
| `SanctionRule` | Sanctions automatiques par seuil d'avertissements |
| `SanctionAppeal` | Contestation d'une sanction par le membre (une par cas), et décision du staff |
| `WelcomeConfig` | Configuration de la bienvenue |
| `LoggingConfig` | Salon de logs par catégorie |
| `CustomPermission` | Rôles autorisés ou refusés par commande |
| `LevelConfig` | Réglages des niveaux : gains, progression, annonces, salons et rôles exclus |
| `UserExperience` | XP, nombre de messages et dernier niveau constaté d'un membre sur un serveur |
| `LevelReward` | Rôle attribué à un niveau (un rôle par niveau, un niveau par rôle) |
| `EconomyConfig` | Réglages de l'économie : monnaie, récompenses, gains en discutant |
| `EconomyAccount` | Portefeuille d'un membre sur un serveur, dates des dernières récompenses |
| `EconomyTransaction` | Historique des mouvements (conservé 180 jours) |
| `ShopItem` | Article de la boutique : prix, rôle éventuel, stock, limite par membre |
| `InventoryItem` | Exemplaires d'un article possédés par un membre |
| `SuggestionConfig` | Salon des suggestions, rôle de staff, compteur de numérotation |
| `Suggestion` | Suggestion numérotée par serveur : texte, statut, message public, réponse du staff |
| `SuggestionVote` | Vote d'un membre sur une suggestion (un seul par membre) |
| `Poll` | Sondage : question, mode, échéance, date de clôture, message public |
| `PollOption` | Réponse proposée dans un sondage |
| `PollVote` | Vote d'un membre pour une réponse |
| `Event` | Événement : date, annonce, capacité, échéance et état du rappel |
| `EventParticipant` | Réponse d'un membre à un événement (une seule par membre) |
| `Reminder` | Rappel personnel : échéance, salon d'origine, état de l'envoi |
| `RssFeed` | Flux suivi : adresse, salon, présentation, filtres, échéance, état et dernière erreur |
| `RssItem` | Empreinte d'un article déjà vu dans un flux (anti-doublon) |
| `RssCategory` | Catégorie de flux créée par un serveur : nom, emoji, couleur, mise en page |
| `GamingOffer` | Offre gratuite détectée chez un fournisseur (commune à tous les serveurs) |
| `GamingConfig` | Salons, filtres, mention et état des annonces gaming d'un serveur |
| `GamingAnnouncement` | Offre annoncée (ou écartée par les filtres) sur un serveur : jamais deux fois |

Toutes les tables d'un serveur référencent `GuildConfig` (suppression en cascade). Les requêtes
passent exclusivement par Prisma, avec des paramètres liés : aucune requête SQL n'est construite
par concaténation.

## Sanctions progressives et contestations

**Échelle de sanctions.** `/sanctions add seuil:… action:… [duree]` associe une sanction à un
nombre d'avertissements actifs. Actions possibles :

| Action | Effet |
|---|---|
| Avertissement renforcé | message privé plus ferme : nombre d'avertissements et étape suivante |
| Exclusion temporaire | durée obligatoire, 28 jours au plus |
| Expulsion | — |
| Bannissement | définitif, ou temporaire avec une durée (1 an au plus) |
| Intervention du staff | aucune sanction : incident « important » et alerte du module Sécurité, note dans la réponse à `/warn` |

`/sanctions preset` installe l'échelle type : rien de plus au 1er avertissement, avertissement
renforcé au 2e, exclusion de 10 minutes au 3e, d'une heure au 4e, intervention du staff au 5e. Les
seuils déjà réglés à ces niveaux ne sont remplacés qu'après confirmation. Avant toute sanction, le
bot vérifie ses permissions et la hiérarchie des rôles : un membre hors de portée n'est pas
sanctionné, et la réponse le signale. Si le module Sécurité est actif, chaque sanction automatique
devient un incident « Sanction automatique ».

**Validité des avertissements.** `/sanctions validity jours:30` : un avertissement ne compte plus
pour les sanctions 30 jours après avoir été donné. Par défaut, il n'expire jamais. La durée
s'applique aussi aux avertissements déjà donnés. Un avertissement expiré n'est ni supprimé ni
modifié : il reste dans `/history`, et `/warnings` indique combien ont expiré. Remise à zéro :
`/clearwarnings`.

**Contestations.** `/sanctions appeals salon:#… [delai] [desactiver]` les active :
1. Le message privé d'un avertissement, d'une exclusion temporaire ou d'un bannissement porte un
   bouton « Contester », valable `delai` jours (14 par défaut). Une expulsion, déjà terminée, ne se
   conteste pas.
2. Le membre explique sa demande dans un formulaire (10 à 1 000 caractères). Une seule
   contestation par sanction.
3. La demande arrive dans le salon du staff avec « Accepter » et « Refuser » (permission
   « Exclure temporairement des membres » ; « Bannir des membres » pour annuler un bannissement).
   Un seul membre du staff tranche, même en cas de clics simultanés, et personne ne tranche sa
   propre contestation.
4. Acceptée, la sanction est annulée : avertissement désactivé (cas « Avertissement annulé »),
   exclusion levée ou débannissement. Ce qui est déjà terminé n'est pas refait. Le membre est
   prévenu de la décision par message privé si possible.

Le bouton fonctionne en message privé, hors du serveur : un membre exclu ou banni ne peut plus y
utiliser de commandes. Le bot vérifie à chaque étape que la personne est bien le membre
sanctionné, que le délai court encore et que le module Modération est actif. Les messages privés
de sanction doivent être activés (`/config dm-sanctions`). Si le salon du staff est inaccessible,
la contestation n'est pas enregistrée et le membre est invité à réessayer.

## Module Niveaux

Activation : `/module enable module:Niveaux`, puis `/level config`.

**Gain d'XP.** Un message rapporte un nombre d'XP tiré au hasard entre le minimum et le maximum
configurés. Ne rapportent rien : les messages des bots, ceux envoyés dans un salon exclu (ou dans
un fil d'un salon exclu), ceux d'un membre portant un rôle exclu, et ceux envoyés avant la fin du
délai depuis le dernier gain du membre. Ce délai est gardé en mémoire : il repart de zéro après un
redémarrage du bot.

**Progression.** Passer du niveau *n* au niveau *n + 1* coûte `base + pas × n` XP (100 et 50 par
défaut : 100 XP pour le niveau 1, 250 au total pour le niveau 2, 450 pour le niveau 3…). Le niveau
est toujours recalculé à partir de l'XP total : modifier la progression change donc le niveau de
tous les membres, sans perte d'XP et sans annonce.

**Annonces.** Le message de passage de niveau accepte `{user}`, `{username}`, `{level}`, `{xp}` et
`{server}`. Il est publié dans le salon choisi, ou à défaut là où le membre vient d'écrire. Seul le
membre concerné peut y être mentionné. Les annonces se coupent d'un bouton dans le panneau.

**Récompenses.** `/level rewards add niveau:10 role:@Habitué` attribue le rôle à ceux qui
atteignent le niveau 10. Le bot doit avoir `Gérer les rôles` et un rôle placé au-dessus de la
récompense ; l'administrateur ne peut pas choisir un rôle supérieur au sien. Par défaut les rôles
se cumulent ; le bouton « Remplacer les rôles » ne conserve que celui du palier le plus élevé. Les
rôles sont attribués au moment où un membre monte de niveau : une récompense ajoutée après coup
est donnée au prochain passage de niveau du membre.

**Carte de niveau.** `/rank` génère une image (avatar, rang, niveau, barre de progression, XP total
et nombre de messages). La police est fournie avec le bot : aucune police n'est à installer sur le
serveur. Elle couvre les alphabets latin (accents compris), grec et cyrillique. Les émojis sont
retirés du nom affiché ; si le nom contient d'autres caractères que la police ne sait pas dessiner
(idéogrammes, pseudo « stylisé »), c'est le nom d'utilisateur qui est affiché à sa place, plutôt
qu'un nom amputé. Si l'image ne peut pas être produite, les mêmes informations sont envoyées sous
forme d'embed.

Pour ajouter une statistique à la carte, passez une entrée de plus dans `stats` lors de l'appel à
`renderRankCard` (`src/modules/levels/commands/rank.ts`) ; la carte les affiche tant que la place
le permet.

## Module Économie

Activation : `/module enable module:Économie`, puis `/economy-admin config`.

**Monnaie.** Chaque serveur a sa propre monnaie (nom et symbole réglables) et ses propres
portefeuilles : rien n'est partagé entre serveurs. Un portefeuille est créé à zéro à la première
utilisation et ne peut pas dépasser un milliard.

**Gagner de la monnaie.**

| Source | Réglage par défaut | Remarque |
|---|---|---|
| `/daily` | 100 | Disponible 24 heures après la réclamation précédente |
| `/weekly` | 500 | Disponible 7 jours après la réclamation précédente |
| Messages | 1 à 3, un gain par minute au plus | Mettre le maximum à 0 pour désactiver |
| `/pay` | — | Transfert entre deux membres, sans création de monnaie |
| `/economy-admin give` | — | Ajout manuel par un administrateur, inscrit dans l'historique |

Mettre une récompense à 0 la désactive. Les récompenses ne sont pas distribuées par une tâche de
fond : le droit est calculé au moment où le membre tape la commande, à partir de la date de sa
dernière réclamation.

**Boutique.** `/shop-admin add nom:… prix:… [description] [role] [stock] [limite]` crée un article.
Un article lié à un rôle attribue ce rôle à l'achat et ne s'achète qu'une fois par membre ; le bot
doit avoir `Gérer les rôles` et un rôle placé au-dessus. `/shop-admin edit` modifie un article
(`stock:-1` pour un stock illimité, `limite:0` pour aucune limite, `en-vente:False` pour le retirer
de la vente en le laissant dans les inventaires). `/shop-admin remove` le supprime définitivement,
y compris des inventaires, sans remboursement. Une boutique contient 50 articles au plus.

`/buy` demande une confirmation. Si le rôle d'un article ne peut finalement pas être attribué,
l'achat est annulé et remboursé.

**Historique.** `/economy history` montre au membre ses 100 derniers mouvements (récompenses,
paiements, achats, remboursements, ajustements d'un administrateur) avec le solde après chacun.
Les gains obtenus en discutant ne sont pas détaillés, car ils sont trop nombreux. Les mouvements
de plus de 180 jours sont supprimés chaque jour par une tâche planifiée.

**Protections contre les abus.**

- Un montant est toujours un entier strictement positif, borné ; un paiement à soi-même ou à un
  bot est refusé.
- Le solde est vérifié et débité dans la même requête : plusieurs dépenses simultanées ne peuvent
  pas le rendre négatif. Une contrainte de la base de données l'interdit aussi, quel que soit le
  code qui écrit.
- Une récompense réclamée plusieurs fois au même instant n'est versée qu'une fois.
- Le stock et la limite par membre sont décomptés dans la même transaction que le paiement : un
  article en un seul exemplaire ne peut pas être vendu deux fois.
- `/pay` a un délai de 10 secondes par membre ; les ajustements manuels sont journalisés.

## Module Suggestions

Activation : `/module enable module:Suggestions`, puis `/suggestions-admin config` pour choisir le
salon de publication (obligatoire) et, si besoin, un rôle de staff.

**Proposer.** `/suggest` ouvre un formulaire (10 à 1 500 caractères). La suggestion reçoit un
numéro propre au serveur et est publiée dans le salon configuré. Un membre peut en proposer une
toutes les deux minutes. Le texte ne peut mentionner personne.

**Voter.** Sous chaque suggestion, les boutons 👍 et 👎 affichent le décompte en direct. Chaque
membre a un seul vote : recliquer sur le même bouton le retire, cliquer sur l'autre le remplace.

**Traiter.** Le bouton « ⚙️ Gérer » est visible de tous mais réservé au staff : les membres ayant
`Gérer le serveur`, plus ceux du rôle de staff s'il est configuré. Il propose en privé :

| Action | Effet |
|---|---|
| Accepter / Refuser | Change le statut, clôt les votes, ajoute un commentaire facultatif |
| Répondre | Ajoute ou modifie la réponse du staff sans changer le statut |
| Rouvrir les votes | Remet la suggestion en attente et efface la décision |

Le message public est mis à jour à chaque action (couleur, statut, réponse, auteur de la décision).
S'il a été supprimé à la main, la décision est tout de même enregistrée et le staff en est averti.

**Consulter.** `/suggestions list [statut] [membre]` affiche l'historique en privé, de la plus
récente à la plus ancienne, avec les votes et un lien vers chaque message ; le pied de page donne
le nombre de suggestions en attente, acceptées et refusées. `/suggestions view numero:12` affiche
une suggestion précise.

## Module Sondages

Ce module est actif par défaut : il remplace la commande `/poll` de la première version, qui
utilisait les sondages natifs de Discord. La commande s'appelle désormais `/poll create`.

**Créer.** `/poll create question:… choix1:… choix2:… [choix3 à choix10] [duree] [multiple]
[masquer]` publie le sondage dans le salon courant.

| Option | Effet | Par défaut |
|---|---|---|
| `duree` | `30m`, `2h`, `3j`… de 1 minute à 30 jours | 24 heures |
| `multiple` | Autorise plusieurs réponses par membre | non |
| `masquer` | N'affiche les résultats qu'à la clôture | non |

Un membre peut avoir 5 sondages ouverts à la fois par serveur. Pour réserver la création de
sondages à certains rôles, utilisez `/permissions allow commande:poll`.

**Voter.** Chaque réponse a son bouton. Recliquer sur une réponse retire le vote ; en choix unique,
cliquer sur une autre remplace la précédente. Le membre reçoit en privé le rappel de son vote. Les
pourcentages sont calculés sur les votes exprimés.

**Clore.** Le sondage se termine à l'échéance : le bot affiche les résultats définitifs, marque la
ou les réponses en tête et retire les boutons. Le contrôle se fait toutes les 30 secondes ; un
sondage arrivé à échéance pendant un arrêt du bot est clos au redémarrage, et aucun vote n'est
accepté après l'échéance. Le bouton « 🔒 Clore le sondage » permet une clôture anticipée ; il est
réservé à l'auteur du sondage et aux membres ayant `Gérer les messages`.

**Consulter.** `/poll results sondage:…` affiche en privé les résultats d'un des 50 derniers
sondages du serveur. Tant qu'un sondage à résultats masqués est ouvert, seuls son auteur et les
modérateurs peuvent les consulter. Un sondage est conservé 90 jours après sa clôture.

## Module Événements

Activation : `/module enable module:Événements`. Vérifiez d'abord le fuseau horaire du serveur avec
`/config timezone` (`Europe/Paris` par défaut) : toutes les dates saisies y sont interprétées.

**Saisir une date.**

| Saisie | Signification |
|---|---|
| `25/12/2026 18:30`, `25/12/2026 à 18h` | Date et heure complètes |
| `25/12 18:30` | Année en cours, ou suivante si la date est déjà passée |
| `demain 20h`, `aujourd'hui 21:30`, `après-demain 9h` | Jour relatif |
| `21:00`, `9h`, `20h30` | Aujourd'hui, ou demain si l'heure est déjà passée |
| `dans 2h`, `dans 45m`, `3j`, `2h30m` | Délai à partir de maintenant |

Une heure seule est toujours une heure de la journée : `2h` signifie 2 heures du matin. Pour un
délai en heures, écrivez `dans 2h`. Après chaque saisie, le bot répète la date qu'il a comprise.
Une date inexistante (31 février, heure sautée lors du passage à l'heure d'été) est refusée. Dans
les messages, les dates s'affichent ensuite dans le fuseau de chaque membre.

**Créer un événement.** `/event-admin create titre:… date:… [description] [salon] [image] [rappel]
[places]` publie l'annonce (permission `Gérer les événements`).

| Option | Effet | Par défaut |
|---|---|---|
| `description` | Texte libre ; `\n` insère un retour à la ligne | aucune |
| `salon` | Salon de l'annonce | salon courant |
| `image` | Adresse `https://` d'une image affichée dans l'annonce | aucune |
| `rappel` | Aucun, 10 min, 30 min, 1 h ou 1 jour avant | 30 minutes |
| `places` | Nombre maximal de participants | illimité |

Un serveur peut avoir 25 événements à venir, programmés au plus un an à l'avance.

**S'inscrire.** Les boutons « Je participe » et « Je ne participe pas » affichent leur décompte.
Recliquer retire la réponse ; cliquer sur l'autre la remplace. Quand le nombre de places est
atteint, les inscriptions suivantes sont refusées jusqu'à ce qu'une place se libère. L'annonce
nomme les 30 premiers inscrits et compte les suivants.

**Rappel et début.** Au moment du rappel, le bot publie un message dans le salon de l'annonce en
mentionnant les participants (80 au plus). À l'heure de début, les inscriptions sont closes et les
boutons retirés. Ces deux contrôles ont lieu toutes les 30 secondes. Si le bot était arrêté à
l'heure du rappel, celui-ci est envoyé au redémarrage tant que l'événement n'a pas commencé.

**Modifier ou supprimer.** `/event-admin edit evenement:…` change le titre, la date, la
description, l'image (`image:aucune` pour la retirer), le rappel ou les places (`places:0` pour
illimité) et met l'annonce à jour. Reporter un événement rouvre les inscriptions et reprogramme le
rappel avec le même délai. `/event-admin delete` supprime l'événement et son annonce, après
confirmation ; les inscrits ne sont pas prévenus. `/event list` montre à tous les prochains
événements, avec un lien vers chaque annonce. Un événement est conservé 30 jours après son début.

**Rappels personnels.** `/reminder create quand:… message:…` programme un rappel : le moment venu,
le bot mentionne le membre dans le salon où le rappel a été créé, ou lui écrit en message privé si
ce salon n'est plus accessible. Un rappel dû pendant un arrêt du bot part au redémarrage. Un envoi
qui échoue est retenté deux fois, puis abandonné. Chaque membre peut avoir 10 rappels en attente
par serveur, au plus un an à l'avance ; `/reminder list` les affiche et `/reminder delete` en
supprime un.

## Module Flux RSS

Activation : `/module enable module:Flux RSS`. Toutes les commandes `/rss` exigent la permission
`Gérer le serveur`. Aucun site n'est contacté tant que le module est désactivé.

**Ajouter un flux.** `/rss add url:… [salon] [nom] [categorie] [intervalle] [resume] [image]
[mention]` télécharge l'adresse, vérifie qu'il s'agit d'un flux RSS 2.0, RSS 1.0 (RDF) ou Atom, puis
l'enregistre. Si l'adresse est une page web qui annonce un flux (balise `<link rel="alternate">`),
ce flux est utilisé et la réponse le signale. À l'ajout, seul l'article le plus récent est publié,
pour montrer le rendu ; les autres sont mémorisés comme déjà lus.

| Option | Effet | Par défaut |
|---|---|---|
| `salon` | Salon de publication (le membre et le bot doivent pouvoir y écrire) | salon courant |
| `nom` | Nom affiché en tête des articles | titre du flux |
| `categorie` | Catégorie, qui fixe la couleur, l'emoji et la mise en page | Autre |
| `intervalle` | Vérification toutes les 10 min, 15 min, 30 min, 1 h, 2 h, 6 h, 12 h ou 24 h | 30 minutes |
| `resume` / `image` | Afficher le résumé / l'image de l'article | oui |
| `mention` | Rôle mentionné à chaque nouvel article (jamais @everyone) | aucun |

Un serveur peut suivre 25 flux. Un même flux ne peut pas être publié deux fois dans le même salon.

**Gérer les flux.** `/rss list` affiche les flux et leur état (🟢 actif, ⏸️ en pause, ⚠️ en échec),
`/rss info` le détail d'un flux (dernières vérifications, dernière erreur, filtres), `/rss edit`
modifie ses options (`sans-mention:True` retire le rôle), `/rss pause` et `/rss resume` le
suspendent et le reprennent, `/rss refresh` le vérifie immédiatement (une fois par minute au plus),
`/rss remove` le supprime après confirmation. `/rss test url:…` ou `/rss test flux:…` montre l'aperçu
du dernier article sans rien publier ; pour un flux enregistré, il indique aussi quels articles
ses filtres laisseraient passer.

**Filtres.** `/rss filters flux:… [inclure] [exclure] [prioritaires] [auteurs] [categories]` ;
sans option, la commande affiche les filtres en place. Chaque liste contient des mots séparés par
des virgules (20 au plus) ; `aucun` la vide. La casse et les accents sont ignorés, et un mot doit
apparaître entier : `rust` ne correspond pas à « trust ».

| Filtre | Effet |
|---|---|
| `inclure` | Publier seulement les articles qui contiennent l'un de ces mots (titre, résumé, catégories) |
| `exclure` | Ne jamais publier un article qui contient l'un de ces mots (titre, résumé, catégories ou adresse) |
| `prioritaires` | Articles mis en avant (⭐, couleur dorée) ; ils passent le filtre `inclure` |
| `auteurs` | Ignorer les articles de ces auteurs |
| `categories` | Publier seulement les articles classés par le site dans l'une de ces catégories |

Quand des mots prioritaires sont définis, le rôle de `mention` n'est mentionné que pour les articles
prioritaires.

**Catégories et présentation.** Le bot fournit six catégories : 📰 Actualités, 🎮 Gaming, 💻 Tech,
🛠️ Développement, ⛏️ Minecraft et 🔗 Autre. Chacune a sa couleur et sa mise en page :

| Mise en page | Rendu |
|---|---|
| Standard | Résumé de 350 caractères et grande image |
| Compact | Résumé de 180 caractères et vignette |
| Grand format | Résumé de 600 caractères et grande image |
| Minimal | Titre et lien seulement |

`/rss config category-add nom:… emoji:… [couleur] [style]` crée une catégorie propre au serveur
(15 au plus) ; `category-edit` la modifie et `category-remove` la supprime, ses flux repassant dans
« Autre ». `/rss config view` résume les limites, les catégories et l'état des flux.

Chaque article est publié sous forme d'embed : nom du site, titre, résumé, image, date de
publication et bouton « Lire l'article ». Une information absente du flux n'est jamais inventée :
un article sans date n'affiche pas de date.

**Fonctionnement.** Toutes les minutes, la tâche `rss:check` vérifie les flux dont l'échéance est
passée (20 au plus par passage, 4 en parallèle). Pour chaque flux :

1. le flux est réservé : une vérification automatique et un `/rss refresh` ne peuvent pas se
   chevaucher ;
2. il est téléchargé avec ses validateurs HTTP (`ETag`, `Last-Modified`) : un flux inchangé n'est
   pas retéléchargé ;
3. chaque article reçoit plusieurs empreintes (GUID, lien sans paramètres de suivi, ou titre et
   date à défaut). Il est nouveau si aucune n'est connue : un site qui change ses GUID ne provoque
   pas de republication ;
4. les empreintes sont enregistrées **avant** la publication : un article n'est jamais publié deux
   fois, même si le bot s'arrête au milieu ;
5. les nouveaux articles de moins de 7 jours qui passent les filtres sont publiés, 5 au plus par
   vérification, dans l'ordre chronologique.

En cas d'échec (site injoignable, erreur, contenu invalide, salon supprimé), le flux est retenté
avec un délai qui double à chaque échec consécutif, jusqu'à 24 heures, ou plus tard si le site le
demande (`Retry-After`). Un flux que le site déclare supprimé (code 410) est mis en pause, avec la
raison visible dans `/rss info`. Un flux en échec ne gêne jamais les autres ni le reste du bot.

**Sécurité.** Les adresses de flux passent par le client HTTP sécurisé (voir
[Appels vers des sites externes](#appels-vers-des-sites-externes)) : adresses internes refusées,
y compris après redirection, 15 secondes et 5 Mo au plus par flux, une requête par seconde et par
site. Les entités XML externes sont refusées et les entités déclarées dans le document sont
bornées. Le HTML des articles est réduit à du texte ; la mise en forme Discord, les liens masqués
et les mentions qu'il contiendrait sont neutralisés. Les liens et images ne sont acceptés qu'en
`http(s)` : le bot ne les télécharge pas, Discord les affiche.

Les empreintes d'un article disparu de son flux depuis 30 jours sont purgées chaque jour ; celles
du dernier téléchargement sont toujours conservées.

## Module Gaming

Activation : `/module enable module:Gaming`, puis `/gaming-admin setup salon:#jeux-gratuits`.
Les commandes `/gaming-admin` exigent la permission `Gérer le serveur`.

**Source.** Les offres viennent de [GamerPower](https://www.gamerpower.com/api-read), dont la
documentation et les conditions ont été vérifiées : API sans clé, gratuite, limitée à 10 requêtes
par seconde, avec un lien obligatoire vers GamerPower.com (présent dans chaque annonce). Le bot
l'interroge une fois toutes les 30 minutes, et seulement si au moins un serveur a activé le module.
Les autres sources envisagées ne sont pas intégrées : l'adresse « jeux gratuits » d'Epic n'est pas
documentée, IsThereAnyDeal est reporté. Il n'y a donc pas encore de promotions payantes, de
calendrier des sorties ni de recherche de jeux. Les actualités gaming passent par le
[module Flux RSS](#module-flux-rss) (catégorie Gaming).

**Types d'offres.** Chaque annonce indique son type, tel que la source le donne :

| Type | Signification |
|---|---|
| 🎁 Jeu à conserver | Jeu complet offert, qui reste dans la bibliothèque |
| 🧩 DLC ou contenu en jeu | Extension ou objets ; le jeu de base peut être nécessaire |
| 🧪 Accès anticipé ou bêta | Playtest ou bêta, accès temporaire |
| 🎉 Offre gratuite | Autre offre |

Quand l'offre passe par une clé à récupérer sur un site partenaire, l'annonce le précise (🔑).
La source ne recense ni les Free Weekends ni les Free-to-Play : le bot n'en annonce donc pas.

**Annonce.** Titre « *Jeu* gratuit sur *boutique* ! », description de la source (en anglais),
valeur barrée puis « Gratuit », date de fin, lien « Récupérer l'offre ! » et grande image. La valeur
est celle annoncée par la source, en dollars US, jamais convertie ; elle n'est barrée que si la source
la donne, et la date de fin n'apparaît que si elle est connue.

**Configuration.**

| Commande | Effet |
|---|---|
| `/gaming-admin setup salon:… [salon-extras] [annoncer-actuelles]` | Salon des jeux, salon des DLC et bêtas (même salon par défaut) ; `annoncer-actuelles:True` publie aussi les 10 offres en cours les plus récentes |
| `/gaming-admin filters [jeux] [dlc] [beta] [autres] [boutiques] [valeur-min]` | Types annoncés (jeux seulement par défaut), boutiques (`epic, steam, gog`… ou `toutes`), valeur minimale en dollars US |
| `/gaming-admin mention role:… [valeur-min]` | Mentionne un rôle pour les jeux offerts (d'une valeur minimale) ; désactivé par défaut, `desactiver:True` pour l'arrêter |
| `/gaming-admin test` | Aperçu de l'annonce de l'offre la plus récente qui passe les filtres, sans publication |
| `/gaming-admin config` | Résumé de la configuration |
| `/gaming-admin pause` / `resume` | Suspend ou reprend les annonces ; à la reprise, les offres apparues pendant la pause ne sont pas publiées d'un coup |

Avec une valeur minimale, une offre dont la valeur est inconnue n'est pas annoncée. Pour tous les
membres, `/gaming free [type] [boutique]` liste les offres en cours et `/gaming sources` l'état des
sources.

**Anti-doublons.** Les offres sont enregistrées une fois pour tous les serveurs (`GamingOffer`) et
chaque annonce est réservée en base avant l'envoi (`GamingAnnouncement`, unique par serveur et par
offre) : une offre n'est jamais publiée deux fois sur un serveur. Les offres présentes lors de la
toute première synchronisation et celles antérieures à `/gaming-admin setup` ne sont pas annoncées
automatiquement. Au plus 5 annonces partent par serveur et par passage. Une offre expirée n'est jamais
annoncée. Une offre disparue de la source est oubliée au bout de 90 jours : si elle revient ensuite,
elle est annoncée de nouveau.

**Ajouter une source.** Créer un fichier dans `src/modules/gaming/providers/` qui implémente
`GamingProvider` (identifiant, nom, site pour l'attribution, intervalle, `fetchOffers`), après avoir
vérifié sa documentation et ses conditions, puis l'ajouter à `PROVIDERS` dans `providers/index.ts`.
Sa tâche de synchronisation est déclarée automatiquement.

## Module Sécurité

Activation : `/module enable module:Sécurité`. `/security` est réservée aux membres ayant
« Exclure temporairement des membres » (modérateurs), `/security-admin` à « Gérer le serveur ».

Ce module est le socle des protections de la V3 (anti-raid, anti-spam, anti-lien… livrées
progressivement). Il fournit déjà :

**Incidents.** Chaque détection est enregistrée comme incident numéroté par serveur : type,
membre concerné, gravité, règle déclenchée, action appliquée, statut de traitement. Une règle en
**mode observation** enregistre l'incident sans rien faire au membre. Les incidents sont conservés
180 jours.

| Commande | Effet |
|---|---|
| `/security status` | Salon d'alertes, incidents des dernières 24 heures et 7 jours par gravité, incidents à traiter, exemptions |
| `/security incidents [gravite] [membre] [periode] [statut] [type] [regle]` | Liste filtrée et paginée (`regle` : texte cherché dans la règle déclenchée, par exemple « Phishing ») |
| `/security incident numero:…` | Détail, avec boutons « Marquer comme traité », « Fausse alerte », « Rouvrir » |

**Alertes au staff.** `/security-admin alerts salon:… [gravite]` choisit le salon (réservez-le au
staff) et la gravité minimale publiée : Information, Avertissement (par défaut), Incident important
ou Incident critique. Une alerte ne contient que l'utile : numéro, type, gravité, membre (mention et
identifiant, sans notification), salon, règle, action et, pour un message retiré, un extrait de
100 caractères au plus. Pour ne pas noyer le salon pendant un raid, 10 alertes au plus partent par
minute ; les suivantes restent consultables avec `/security incidents`, et la prochaine alerte
publiée en indique le nombre. `/security-admin test-alert` publie une alerte d'essai.

**Rôle du staff.** `/security-admin alerts role:@Staff [role-gravite]` fait mentionner ce rôle dans
les alertes à partir d'une gravité (Incident important par défaut) ; `sans-role:True` l'arrête. La
mention part au plus une fois toutes les 5 minutes par serveur : pendant un raid, le staff est
prévenu une fois, pas cinquante. Seul ce rôle peut être notifié, jamais le membre concerné ni
@everyone. Le rôle doit être mentionnable (réglage du rôle) ; le bot le signale sinon, plutôt que
de demander une permission de plus.

**Résumé quotidien.** `/security-admin alerts resume-heure:9` publie chaque jour à 9 h (fuseau du
serveur, `/config timezone`) un résumé des dernières 24 heures dans le salon d'alertes : incidents
par gravité, types les plus fréquents, incidents à traiter. Il ne part qu'une fois par jour, même
après un redémarrage ; si l'heure est déjà passée, le premier résumé part dans les 5 minutes.
`sans-resume:True` l'arrête.

**Exemptions.** `/security-admin exempt-add` et `exempt-remove` (un rôle, un membre ou un salon,
25 par liste) excluent des protections automatiques ; un salon ignoré l'est avec ses fils.
Les administrateurs, le propriétaire du serveur et les bots ne sont jamais visés.
`/security-admin config` résume ces réglages.

**Messages retenus.** Les protections examinent chaque message une seule fois. Un message retenu
(supprimé ou sanctionné) ne rapporte ni XP ni monnaie, même si les modules Niveaux et Économie
sont actifs.

**Quarantaine.** Elle isole un membre le temps de régler un problème, sans l'exclure.

1. Mise en place, une fois : `/security-admin quarantine-setup [role] [salon]`. Sans rôle indiqué,
   un rôle « Quarantaine » est créé. Il est interdit d'accès à tous les salons (après
   confirmation) ; le salon facultatif reste ouvert pour écrire au staff. Les salons créés ensuite
   sont protégés automatiquement. Les salons où le bot n'a pas « Gérer les permissions » sont
   signalés.
2. `/quarantine add membre:… raison:… [duree]` (de 1 minute à 90 jours ; sans durée, jusqu'à levée
   manuelle). Les rôles du membre sont **retirés et mémorisés**, puis remplacés par le rôle de
   quarantaine : sans cela, un rôle autorisé dans un salon passerait outre l'interdiction. Les rôles
   gérés par une intégration (Booster…) ou supérieurs au bot restent en place et sont signalés.
   Un administrateur ne peut pas être mis en quarantaine (ses permissions passent outre).
3. `/quarantine remove membre:…` lève la quarantaine et **rend les rôles** (sauf ceux supprimés
   entre-temps). La levée automatique a lieu à l'échéance, y compris après un arrêt du bot.
4. `/quarantine list` liste les quarantaines en cours ; `/quarantine info membre:…` affiche celle en
   cours et l'historique.

Chaque mise en quarantaine crée un incident et une alerte. Le membre est prévenu par message privé
si le serveur et le membre l'acceptent. Un membre qui quitte puis rejoint le serveur pendant sa
quarantaine la retrouve aussitôt, et le staff reçoit un incident « Contournement des règles ».
Les commandes `/quarantine` sont réservées à « Exclure temporairement des membres ».

**Anti-raid.** Le bot compte les arrivées sur une fenêtre glissante et fixe un niveau de sécurité :

| Niveau | Déclenchement (réglages par défaut) | Actions possibles |
|---|---|---|
| 🟢 Normal | — | — |
| 🟡 Vigilance | la moitié du seuil (5 arrivées en 30 s) | incident et alerte |
| 🟠 Alerte | le seuil (10 arrivées en 30 s), ou 5 comptes récents | quarantaine des arrivants, y compris ceux déjà arrivés dans la fenêtre |
| 🔴 Verrouillage | le double du seuil (20 arrivées en 30 s) | en plus : mode lent et blocage de l'écriture dans les salons protégés |

Chaque changement de niveau crée un incident (Avertissement, Incident important ou Incident
critique) et une alerte au staff. **Rien n'est activé par défaut** : sans réglage, l'anti-raid est
inactif ; une fois activé sans action cochée, il ne fait qu'enregistrer des incidents.

| Commande | Effet |
|---|---|
| `/security-admin antiraid [actif] [seuil] [fenetre] [comptes-recents] [quarantaine-arrivants] [mode-lent] [verrouiller] [fin-auto]` | Réglages de la détection et des actions |
| `/security-admin raid-channel-add` / `raid-channel-remove` | Salons protégés (25 au plus) : ceux qui passent en mode lent ou sont verrouillés |
| `/security raid-start niveau:…` | Passe manuellement à Vigilance, Alerte ou Verrouillage |
| `/security raid-end [lever-quarantaines]` | Revient au niveau normal et restaure les salons ; lève aussi, si demandé, les quarantaines posées par l'anti-raid |

L'état d'origine de chaque salon (mode lent, permissions d'écriture de @everyone) est enregistré
en base avant le verrouillage, puis restauré exactement, même après un redémarrage du bot. Le staff
garde la parole si ses rôles ont une autorisation explicite dans le salon. Sans arrivée suspecte
pendant `fin-auto` minutes (30 par défaut, 0 = fin manuelle), le serveur revient seul au niveau
normal ; chaque nouvelle arrivée pendant une alerte repousse cette échéance. `/security status`
affiche le niveau, son échéance et les salons qui resteraient à restaurer.

Le bot ne désactive pas les invitations du serveur : cela demanderait la permission « Gérer le
serveur », qu'il n'a volontairement pas.

**Comptes récents.** `/security-admin new-accounts [age-min] [alerte] [quarantaine]` règle le
traitement des nouveaux arrivants selon le risque de leur compte :

| Risque | Critère |
|---|---|
| Élevé | compte créé il y a moins de 24 heures |
| Moyen | compte plus jeune que l'âge minimal (7 jours par défaut) |
| Faible | compte de moins du double de cet âge, sans avatar personnalisé |

On choisit à partir de quel risque le staff est alerté et à partir duquel le membre est mis en
quarantaine (« jamais » par défaut pour les deux). Un compte récent n'est **jamais** banni
automatiquement : l'âge d'un compte est un indice, pas une preuve.

**Vérification des membres.** Un message avec le bouton « Vérifier mon compte » permet aux
nouveaux membres de se valider eux-mêmes.

1. Préparez les salons : retirez à @everyone l'accès aux salons et donnez-le au rôle vérifié, en
   laissant visible le salon du message de vérification.
2. `/security-admin verification-setup salon:… role-verifie:… [role-non-verifie] [delai] [exclure] [membres-actuels] [message]`
   publie le message et active la vérification. À la première activation, `membres-actuels:True`
   donne le rôle vérifié à tous les membres déjà présents (après confirmation), pour ne pas les
   enfermer dehors.
3. À chaque arrivée, la vérification du membre est ouverte et il reçoit le rôle « non vérifié »
   s'il est configuré. Un clic sur le bouton lui donne le rôle vérifié et retire l'autre.
4. Avec un `delai` (en minutes, 30 jours au plus), un membre non vérifié à l'échéance est soit
   **signalé au staff**, soit **exclu** avec `exclure:True` (il peut revenir et se vérifier). Un
   membre à qui le staff a donné le rôle entre-temps est considéré comme vérifié. Les échéances
   passées pendant un arrêt du bot sont traitées au redémarrage, une seule fois.
5. `/security verifications [statut]` (modérateurs) sert de journal : membres en attente, validés,
   arrivés à échéance ou exclus ; il est conservé 30 jours. `/security-admin verification-disable`
   retire le message et désactive la vérification (les rôles donnés sont conservés).

Si le module Bienvenue donne un rôle automatique à l'arrivée, la mise en place le signale : ce rôle
ne doit pas ouvrir l'accès aux salons, sinon la vérification serait contournée. La vérification
passe avant l'anti-raid : si un arrivant est mis en quarantaine, son rôle « non vérifié » est mis
de côté avec les autres et lui est rendu à la levée. La méthode de vérification est isolée
(`VerificationMethod` dans `services/verification.service.ts`) pour pouvoir ajouter plus tard un
CAPTCHA ou une vérification externe.

**Anti-spam, anti-lien, anti-mentions, mots et fichiers interdits.** Onze règles examinent chaque message. Aucune n'est
active par défaut ; `/security-admin rule regle:… [actif] [action] [seuil] [fenetre] [duree] [role-exempte] [salon-ignore]`
en active et en règle une, `/security-admin rules` les résume.

| Règle | Déclenchement par défaut |
|---|---|
| Messages trop rapides | 8 messages en 5 s (toute la rafale est supprimée) |
| Messages identiques répétés | 3 messages identiques en 30 s, y compris dans plusieurs salons |
| Spam d'emojis | 15 emojis dans un message |
| Flood | 15 lignes dans un message, ou 50 caractères identiques à la suite |
| Spam de liens | 4 messages avec lien en 30 s |
| Invitations Discord | toute invitation vers un autre serveur (celles vers ce serveur restent permises) |
| Domaines interdits | un domaine de la liste noire, sous-domaines compris |
| Phishing | un domaine qui imite un site connu : Discord, Steam, PayPal, Epic Games… (« disc0rd-gift.com », « steamcommunlty.com ») |
| Mentions abusives | 5 mentions dans un message, 10 en 30 s, ou une tentative de @everyone / @here sans autorisation |
| Mots interdits | un mot ou une expression de la liste du serveur, même déguisé |
| Fichiers interdits | un fichier joint dont l'extension est interdite (`.exe`, `.scr`, `.bat`, `.msi`…) |

| Action | Effet |
|---|---|
| Observer | incident et alerte seulement, le message reste |
| Supprimer *(par défaut)* | message(s) supprimé(s), incident et alerte |
| Avertir | en plus, avertissement enregistré par le module Modération (`/warnings`, sanctions automatiques de `/sanctions`) |
| Exclure temporairement | en plus, exclusion de la durée choisie (10 minutes par défaut, 28 jours au plus) |
| Mettre en quarantaine | en plus, quarantaine de la durée choisie |

Une infraction donne lieu à **une seule** sanction : pendant la minute qui suit, les messages
suivants du même membre pour la même règle sont seulement supprimés, sans nouvel incident.
Les administrateurs, le propriétaire, les exemptions générales et celles propres à chaque règle ne
sont jamais visés. Un message retiré ne rapporte ni XP ni monnaie, et n'est pas consigné une
seconde fois dans les logs de messages (l'incident suffit). Il faut au bot la permission « Gérer
les messages » dans les salons concernés ; une suppression impossible est signalée dans l'incident.

**Domaines.** `/security-admin whitelist action:… [domaine]` et `blacklist` gèrent les domaines
toujours autorisés et les domaines interdits (100 au plus chacun, sous-domaines compris). Un lien
n'est **jamais** jugé dangereux parce qu'il est inconnu : seuls les domaines interdits et les
imitations de sites connus sont visés. La liste blanche l'emporte sur tout le reste, pour corriger
une fausse alerte. La détection des imitations est isolée (`DomainReputationProvider` dans
`services/automod/domains.ts`), pour pouvoir brancher plus tard un service externe de réputation.

**Mots interdits.** `/security-admin words action:… [terme] [partiel]` gère la liste (200 mots ou
expressions au plus). Majuscules et accents sont ignorés. La recherche se fait **par mots entiers** :
interdire « con » ne bloque pas « conseil ». Un terme `partiel` est cherché aussi à l'intérieur des
mots (3 lettres au moins). Les déguisements sont reconnus — chiffres et symboles à la place des
lettres (`c0nn4rd`), lettres séparées (`c.o.n.n.a.r.d`), lettres répétées (`connnnard`) — et un
message attrapé seulement de cette façon est enregistré comme « Contournement des règles ».

**Fichiers interdits.** `/security-admin extensions action:… [extension]` gère les extensions
interdites (50 au plus) ; l'action « Rétablir » remet la liste par défaut : `exe`, `scr`, `bat`,
`cmd`, `com`, `msi`, `vbs`, `jar`, `ps1`, `pif`, `hta`, `lnk`, `reg`. Seule la dernière extension
compte : `photo.jpg.exe` est un `.exe`.

**Messages modifiés.** Un message modifié est revérifié par les règles qui portent sur son contenu
(mots interdits, liens, invitations, mentions, emojis, flood) : publier un texte anodin puis le
modifier ne contourne pas les protections. Une modification ne compte pas comme un nouveau message
pour l'anti-spam.

## Ajouter une commande

Créez un fichier dans `src/modules/<module>/commands/`. Il est chargé automatiquement.

```ts
// src/modules/fun/commands/hello.ts
import { SlashCommandBuilder } from 'discord.js';
import { baseEmbed, Colors } from '../../../core/ui/embeds';
import type { Command } from '../../../types';

const command: Command = {
  data: new SlashCommandBuilder().setName('hello').setDescription('Dit bonjour.'),
  cooldown: 3,

  async execute(interaction) {
    await interaction.reply({
      embeds: [baseEmbed(Colors.fun).setDescription(`Bonjour ${interaction.user} !`)],
    });
  },
};

export default command;
```

Pour une commande réservée, déclarez la permission aux **deux** endroits (un test le vérifie) :

```ts
data: new SlashCommandBuilder()
  .setName('exemple')
  .setDescription('…')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild), // masque la commande côté Discord
userPermissions: [PermissionFlagsBits.ManageGuild],               // vérification par le bot
botPermissions: [PermissionFlagsBits.ManageRoles],                // ce dont le bot a besoin
```

Règles à suivre :

- Pour refuser une action, lancez `throw new BotError('message pour l’utilisateur')` : le message
  est affiché en privé, proprement.
- Utilisez `interaction.deferReply()` avant tout traitement de plus de 3 secondes.
- Passez par un repository de `core/database/repositories/` pour toute donnée.
- Ajoutez le nom de la commande dans `tests/modules.test.ts`, puis lancez
  `npm run commands:deploy` et `npm run docs:commands` (référence des commandes).

## Créer un module

1. Créez `src/modules/<id>/module.ts` (l'`id` doit être le nom du dossier) :

   ```ts
   import type { BotModule } from '../../types';

   const ticketsModule: BotModule = {
     id: 'tickets',
     name: 'Tickets',
     description: 'Support par tickets.',
     emoji: '🎫',
     canDisable: true,
     // defaultEnabled: false,  // le module reste inactif tant qu'un administrateur ne l'active pas
     // init(client) { /* tâches périodiques, abonnement au bus interne… */ },
   };

   export default ticketsModule;
   ```

2. Ajoutez au besoin les dossiers `commands/`, `events/`, `components/` et `services/`.
3. Événement Discord (`events/`) :

   ```ts
   import { Events } from 'discord.js';
   import { defineEvent } from '../../../types';

   export default defineEvent({
     name: Events.MessageCreate,
     async execute(message) { /* … */ },
   });
   ```

   Un écouteur d'événement doit vérifier lui-même `isModuleEnabled(guildId, 'tickets')`, comme le
   font les services des modules `logging` et `welcome`.

4. Composant persistant (`components/`) :

   ```ts
   import type { ComponentHandler } from '../../../types';

   const handler: ComponentHandler = {
     id: 'tickets:open', // doit commencer par l'id du module
     async execute(interaction, args) { /* … */ },
   };

   export default handler;
   ```

   Le bouton correspondant utilise `componentId('tickets:open', 'argument')`.

   Un composant de configuration déclare `userPermissions`. Un composant ouvert à tous (bouton de
   vote, par exemple), ou qui vérifie lui-même un droit dépendant de la configuration du serveur,
   n'en déclare pas : ajoutez alors son identifiant à `OPEN_COMPONENTS` dans
   `tests/modules.test.ts`, pour que l'absence de permission reste un choix explicite.

5. Données : ajoutez vos modèles à `prisma/schema.prisma` avec un `guildId` relié à `GuildConfig`,
   créez la migration (`npm run db:migrate -- --name tickets`) et un repository dans
   `core/database/repositories/`. Les réglages simples peuvent aller dans `ModuleConfig.settings`.
6. Pour réagir à ce que fait un autre module sans en dépendre, utilisez le bus interne
   (`core/events/bus.ts`) : la modération y publie `moderationCase`, que le module de logs écoute.

7. Tâche de fond : déclarez-la dans `init` avec `scheduler.register` (voir « Tâches périodiques »).
   Appel à un site externe : utilisez `httpClient` (voir « Appels vers des sites externes »).

Le module apparaît automatiquement dans `/help`, `/module list` et `/config view`. Sans
`defaultEnabled: false`, il est actif sur tous les serveurs dès son installation ; avec, chaque
serveur l'active par `/module enable`.

Pour finir : déclarez ses commandes dans `EXPECTED` de `tests/modules.test.ts` (et les commandes
d'administration dans la liste des commandes sensibles), ajoutez des tests unitaires et, si le
module écrit en base, des tests d'intégration dans `tests/integration/`. Régénérez la référence
avec `npm run docs:commands` et documentez le module dans ce README.

## Permissions

Pour chaque commande, dans l'ordre :

1. Le propriétaire et les administrateurs du serveur passent toujours.
2. Un rôle **refusé** (`/permissions deny`) bloque, même si un autre rôle autorise.
3. Un rôle **autorisé** (`/permissions allow`) donne accès, même sans la permission Discord.
4. Sinon, la permission Discord déclarée par la commande est exigée.
5. Une commande publique (ex. `/meme`) devient réservée dès qu'au moins un rôle y est autorisé.

`/permissions` est réservé aux administrateurs, car il peut ouvrir l'accès à la modération.

> Les commandes réservées sont aussi masquées par Discord aux membres sans la permission. Après un
> `/permissions allow`, rendez la commande visible pour le rôle dans **Paramètres du serveur →
> Intégrations → (le bot)**. Sans cela, le rôle est autorisé par le bot mais ne voit pas la commande.

`/role info` fait partie de la commande `/role` et demande donc aussi « Gérer les rôles ».

## Tests et qualité

```bash
npm run typecheck   # vérification TypeScript stricte
npm run lint        # ESLint
npm test            # tests automatisés (Vitest)
```

Les tests couvrent la hiérarchie des rôles, la décision d'accès, les durées, les variables de
bienvenue, les cooldowns, le cache, et valident que chaque commande chargée respecte les
contraintes de Discord et que chaque commande sensible est protégée. Ils couvrent aussi le
planificateur (intervalles, absence de chevauchement, reprise après échec et après redémarrage) et
le client HTTP (adresses internes, redirections, taille, délai), à l'aide d'un serveur local.

**Tests d'intégration.** Ils s'exécutent sur une vraie base PostgreSQL, jetable :

```bash
docker compose --profile test up -d db-test     # base en mémoire sur 127.0.0.1:15432
TEST_DATABASE_URL=postgresql://bot_test:bot_test@127.0.0.1:15432/bot_test npm run test:integration
docker compose --profile test down              # arrêt : les données disparaissent
```

Les tables sont vidées à chaque fichier de tests : par sécurité, la commande refuse toute base
dont le nom ne contient pas « test ». Ces tests vérifient, avec de nombreux accès simultanés :

- l'absence de doublon : numéros de cas et de suggestions, votes, inscriptions, récompenses,
  achats, articles RSS et offres gaming publiés une seule fois ;
- les limites : capacité des événements, stock, 25 flux, soldes jamais négatifs (contraintes en
  base comprises) ;
- le redémarrage : échéances des tâches relues en base, tâches en retard rattrapées, échecs
  conservés, vérification RSS interrompue reprise, offre réservée avant un arrêt jamais republiée ;
- plusieurs serveurs : données et activations séparées, une offre annoncée une fois par serveur,
  suppression d'un serveur sans effet sur les autres.

**Ressources mesurées** (5 serveurs, 125 flux RSS de 50 articles, synchronisation GamerPower réelle) :
environ 150 Mo de mémoire pour le processus, hors cache Discord ; un tour complet de vérification
RSS en une seconde environ ; 4,5 Mo en base pour 12 500 empreintes d'articles.

**Tests sur Discord.** Ils ne peuvent pas être automatisés : la liste à suivre après chaque
déploiement est dans [docs/tests-discord.md](docs/tests-discord.md).

## Dépannage

| Symptôme | Cause probable |
|---|---|
| `Configuration invalide` au démarrage | Variable manquante ou mal formée dans `.env` |
| `Used disallowed intents` | Intents privilégiés non activés sur le Developer Portal |
| `Can't reach database server` | PostgreSQL arrêté ou `DATABASE_URL` incorrecte |
| Les commandes n'apparaissent pas | `npm run commands:deploy` non lancé, ou déploiement global encore en propagation |
| Commandes en double | Déployées à la fois sur le serveur de test et globalement : `npm run commands:deploy -- --clear` avec `DEV_GUILD_ID` défini |
| « Mon rôle est placé trop bas » | Remontez le rôle du bot dans la liste des rôles |
| `Cannot find module '…'` au démarrage | `npm install` non relancé après une mise à jour qui ajoute une dépendance |
| `Cannot read properties of undefined (reading 'findMany')` ou table inexistante | Client Prisma non régénéré (`npm install` ou `npm run db:generate`) ou migrations non appliquées (`npm run db:deploy`) |
| Nouvelle commande ou nouvelle option invisible | `npm run commands:deploy` non relancé, ou application Discord à recharger (Ctrl+R) |
| Commande d'un module refusée « module désactivé » | `/module enable` pour ce serveur (les modules de la V2 sont désactivés par défaut) |
| `npm install` s'arrête sur « Killed » | Mémoire insuffisante : ajoutez un fichier d'échange (voir [Mise à jour du bot](#mise-à-jour-du-bot)) |
| Un flux RSS ne publie plus | `/rss info` donne la dernière erreur ; un flux supprimé par le site (code 410) est mis en pause automatiquement |
| Aucune annonce gaming | Seules les offres apparues après `/gaming-admin setup` sont annoncées ; `/gaming sources` et `/gaming-admin test` aident au diagnostic |
| Les dates des événements sont décalées | Fuseau horaire du serveur à régler avec `/config timezone` |
| Logs de messages « contenu indisponible » | Message antérieur au démarrage du bot : Discord ne fournit pas son contenu |
| Aucun log publié | Module désactivé, salon non configuré, ou bot sans droit d'écriture dans le salon |
