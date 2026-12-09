#!/usr/bin/env bash
# Installe le bot comme service systemd : il démarre avec le serveur et redémarre s'il s'arrête.
# À lancer depuis le dossier du bot, une seule fois :
#   sudo bash scripts/install-service.sh
# Le service tourne sous l'utilisateur propriétaire du dossier.
set -Eeuo pipefail

SERVICE_NAME="discord-bot"
UNIT_FILE="/etc/systemd/system/${SERVICE_NAME}.service"

fail() {
  printf 'Erreur : %s\n' "$*" >&2
  exit 1
}
trap 'fail "échec inattendu à la ligne ${LINENO}."' ERR

[[ "$(id -u)" -eq 0 ]] || fail "lancez ce script avec sudo (ou en root)."
command -v systemctl >/dev/null || fail "systemd est introuvable sur ce serveur."

BOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[[ -f "${BOT_DIR}/package.json" ]] || fail "package.json introuvable dans ${BOT_DIR}."
[[ -f "${BOT_DIR}/.env" ]] || fail "fichier .env introuvable dans ${BOT_DIR}."

NODE_BIN="$(command -v node || true)"
[[ -n "${NODE_BIN}" ]] || fail "Node.js est introuvable. Installez Node.js 22."
BOT_USER="$(stat -c '%U' "${BOT_DIR}")"
BOT_GROUP="$(stat -c '%G' "${BOT_DIR}")"

printf 'Dossier du bot : %s\nUtilisateur    : %s\nNode.js        : %s (%s)\n' "${BOT_DIR}" "${BOT_USER}" "${NODE_BIN}" "$("${NODE_BIN}" --version)"

# Le service lance la version compilée : elle doit exister et être à jour.
printf 'Compilation du bot (npm run build)...\n'
# runuser est toujours présent sur Debian, contrairement à sudo.
(cd "${BOT_DIR}" && runuser -u "${BOT_USER}" -- npm run build) || fail "la compilation a échoué."
mkdir -p "${BOT_DIR}/logs"
chown "${BOT_USER}:${BOT_GROUP}" "${BOT_DIR}/logs"

# Écriture dans un fichier temporaire puis remplacement en une fois : jamais de fichier à moitié écrit.
TMP_UNIT="$(mktemp)"
trap 'rm -f "${TMP_UNIT}"' EXIT
cat > "${TMP_UNIT}" <<EOF
# Généré par scripts/install-service.sh : relancez ce script plutôt que de modifier ce fichier.
[Unit]
Description=Bot Discord
After=network-online.target postgresql.service docker.service
Wants=network-online.target
# Aucune limite de redémarrages : le bot réessaie tant que la base n'est pas prête.
StartLimitIntervalSec=0

[Service]
Type=simple
User=${BOT_USER}
Group=${BOT_GROUP}
WorkingDirectory=${BOT_DIR}
EnvironmentFile=${BOT_DIR}/.env
Environment=NODE_ENV=production
# Applique les migrations en attente avant chaque démarrage.
ExecStartPre=${BOT_DIR}/node_modules/.bin/prisma migrate deploy
ExecStart=${NODE_BIN} dist/index.js
# Redémarre après un arrêt inattendu ; si la base n'est pas encore prête au démarrage du serveur,
# le bot réessaie toutes les 10 secondes au lieu d'abandonner.
Restart=always
RestartSec=10

NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
install -m 644 "${TMP_UNIT}" "${UNIT_FILE}"

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}" >/dev/null
systemctl restart "${SERVICE_NAME}"
sleep 3

if systemctl is-active --quiet "${SERVICE_NAME}"; then
  printf 'Service %s installé et démarré. Il se relancera à chaque redémarrage du serveur.\n' "${SERVICE_NAME}"
else
  printf 'Le service est installé mais ne tourne pas encore. Consultez : journalctl -u %s -n 50\n' "${SERVICE_NAME}" >&2
  exit 1
fi
cat <<EOF

Commandes utiles :
  systemctl status ${SERVICE_NAME}      état du bot
  journalctl -u ${SERVICE_NAME} -f      journal en direct (Ctrl+C pour quitter)
  systemctl restart ${SERVICE_NAME}     redémarrage (après une mise à jour)
  systemctl stop ${SERVICE_NAME}        arrêt
EOF
