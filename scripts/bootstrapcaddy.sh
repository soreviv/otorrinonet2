#!/bin/bash
# Bootstrap de la instancia EC2 de OtorrinoNet (Ubuntu 24.04 LTS, arm64) con Caddy.
#
# Equivalente a bootstrap.sh pero usando Caddy en lugar de nginx+certbot:
# Caddy obtiene y renueva el HTTPS (Let's Encrypt) automáticamente.
#
# Instala y configura PostgreSQL nativo, Node.js, PM2, Caddy y ufw.
# NO clona el repo, NO toca secretos (Stripe, JWT_SECRET, etc.) — esos pasos
# quedan manuales a propósito, ver el resumen que imprime al final.
#
# Uso, ya conectado a la instancia (Session Manager o SSH):
#   git clone <repo> /tmp/otorrinonet2   (o sube este archivo suelto)
#   sudo bash bootstrapcaddy.sh

set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Este script debe correr como root: sudo bash bootstrapcaddy.sh" >&2
  exit 1
fi

APP_USER="soreviv"
APP_DIR="/var/www/otorrinonet2"
DB_NAME="otorrinonet"
DB_USER="otorrinonet"
DB_PASS="$(openssl rand -hex 24)"
CREDS_FILE="/root/otorrinonet-db-credentials.txt"
NODE_MAJOR=26
NPM_MAJOR=12
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

log() { echo -e "\n>>> $*"; }

export DEBIAN_FRONTEND=noninteractive

log "Actualizando paquetes del sistema"
apt-get update -y
apt-get upgrade -y

log "Instalando PostgreSQL nativo"
apt-get install -y postgresql postgresql-contrib

log "Creando base de datos y usuario de la app"
sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${DB_USER}') THEN
    CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASS}';
  ELSE
    ALTER ROLE ${DB_USER} PASSWORD '${DB_PASS}';
  END IF;
END
\$\$;
SQL
sudo -u postgres psql -v ON_ERROR_STOP=1 -tc "SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'" | grep -q 1 || \
  sudo -u postgres createdb -O "${DB_USER}" "${DB_NAME}"

cat > "$CREDS_FILE" <<EOF
# Generado por bootstrapcaddy.sh — $(date -u +%Y-%m-%dT%H:%M:%SZ)
# Copiar el valor de DATABASE_URL dentro de ${APP_DIR}/.env
DATABASE_URL=postgresql://${DB_USER}:${DB_PASS}@localhost:5432/${DB_NAME}
EOF
chmod 600 "$CREDS_FILE"
log "Credenciales de PostgreSQL guardadas en ${CREDS_FILE} (solo root puede leerlas)"

log "Instalando Node.js ${NODE_MAJOR}.x (NodeSource)"
curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
apt-get install -y nodejs

log "Fijando npm a la v${NPM_MAJOR}"
npm install -g "npm@${NPM_MAJOR}"

log "Instalando PM2"
npm install -g pm2

log "Instalando Caddy (repo oficial)"
apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt-get update -y
apt-get install -y caddy

log "Configurando firewall (ufw)"
apt-get install -y ufw
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp   # HTTP/3 (QUIC) soportado nativamente por Caddy
# Correo autoalojado (Postfix/Dovecot) corre en esta misma instancia:
ufw allow 25/tcp    # SMTP (transferencia entre servidores)
ufw allow 465/tcp   # SMTPS (submission TLS implícito)
ufw allow 587/tcp   # SMTP submission (STARTTLS)
ufw allow 993/tcp   # IMAPS
ufw --force enable

log "Creando usuario ${APP_USER} (si no existe)"
# En AMIs de EC2 este usuario ya viene creado con sudo sin contraseña
# (vía cloud-init); en un VPS genérico hay que replicarlo a mano —
# no tiene contraseña propia, así que sudo con password no serviría.
id -u "${APP_USER}" &>/dev/null || useradd -m -s /bin/bash "${APP_USER}"

log "Asegurando sudo sin contraseña para ${APP_USER}"
# Idempotente y separado del alta del usuario: si el usuario ya existía
# de una corrida previa del script (sin este fix), esto lo corrige igual.
usermod -aG sudo "${APP_USER}"
echo "${APP_USER} ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-${APP_USER}"
chmod 440 "/etc/sudoers.d/90-${APP_USER}"

log "Preparando carpeta de la app en ${APP_DIR}"
mkdir -p "${APP_DIR}"
chown "${APP_USER}:${APP_USER}" "${APP_DIR}"

log "Preparando directorio de logs para Caddy"
mkdir -p /var/log/caddy
chown -R caddy:caddy /var/log/caddy

log "Instalando config de Caddy (HTTPS automático con Let's Encrypt / ZeroSSL)"
if [[ -f "${SCRIPT_DIR}/../deploy/Caddyfile" ]]; then
  cp "${SCRIPT_DIR}/../deploy/Caddyfile" /etc/caddy/Caddyfile
else
  cp "${SCRIPT_DIR}/Caddyfile" /etc/caddy/Caddyfile
fi
# Validar como caddy: si root valida primero, crea access.log con dueño root
# y el servicio no puede abrirlo. restart (no reload) porque el Caddyfile usa `admin off`.
runuser -u caddy -- caddy validate --config /etc/caddy/Caddyfile
chown -R caddy:caddy /var/log/caddy
systemctl restart caddy

log "Instalando scripts operativos, unidades systemd y logrotate"
for bin_script in backup-db-otorrinonet.sh run-security-scans.sh; do
  if [[ -f "${SCRIPT_DIR}/${bin_script}" ]]; then
    install -m 755 "${SCRIPT_DIR}/${bin_script}" "/usr/local/bin/${bin_script}"
  fi
done
for unit_file in backup-db-otorrinonet.service backup-db-otorrinonet.timer security-scans.service security-scans.timer; do
  if [[ -f "${SCRIPT_DIR}/${unit_file}" ]]; then
    install -m 644 "${SCRIPT_DIR}/${unit_file}" "/etc/systemd/system/${unit_file}"
  fi
done
if [[ -f "${SCRIPT_DIR}/otorrinonet-backup.logrotate" ]]; then
  install -m 644 "${SCRIPT_DIR}/otorrinonet-backup.logrotate" /etc/logrotate.d/otorrinonet-backup
fi
if [[ -f "${SCRIPT_DIR}/otorrinonet-security-scans.logrotate" ]]; then
  install -m 644 "${SCRIPT_DIR}/otorrinonet-security-scans.logrotate" /etc/logrotate.d/otorrinonet-security-scans
fi
systemctl daemon-reload
systemctl enable --now backup-db-otorrinonet.timer 2>/dev/null || true

cat <<SUMMARY

======================================================================
 Bootstrap completado (Caddy)
======================================================================
  PostgreSQL : base "${DB_NAME}", usuario "${DB_USER}"
  Credenciales: ${CREDS_FILE}  (DATABASE_URL listo para copiar a .env)
  App dir    : ${APP_DIR}  (dueño: ${APP_USER})
  Caddy      : puertos 80/443 (TCP+UDP/HTTP3), config en /etc/caddy/Caddyfile
               (HTTPS Let's Encrypt automático — no requiere certbot)
  Timers     : backup-db-otorrinonet.timer habilitado (falta importar llave pública GPG)
  Node       : $(node -v)   npm: $(npm -v)   PM2: $(pm2 -v)

  Pendiente (manual):
   [usuario ${APP_USER}] 1. su - ${APP_USER}
   [usuario ${APP_USER}] 2. git clone https://github.com/soreviv/otorrinonet2.git ${APP_DIR}
                            (Git pedirá usuario/token — el PAT se pega ahí, nunca en un archivo)
   [usuario ${APP_USER}] 3. Crear ${APP_DIR}/.env con los secretos (Stripe, JWT_SECRET,
                            ENCRYPTION_KEY, SMTP, ntfy, Turnstile...) + el DATABASE_URL de
                            ${CREDS_FILE}
   [usuario ${APP_USER}] 4. cd ${APP_DIR} && npm ci && npx prisma db push && npm run build
   [usuario ${APP_USER}] 5. pm2 start ecosystem.config.cjs && pm2 save
   [usuario ${APP_USER}] 6. pm2 startup   (imprime un comando — ese comando sí se corre como root)
   [root]                7. Instalar y levantar ntfy en 127.0.0.1:8080 (para ntfy.otorrinonet.com)
   [root]                8. Correr ${APP_DIR}/scripts/install-security-tools.sh, crear
                            /etc/otorrinonet-security-scans.env y habilitar security-scans.timer
   [root]                9. Importar llave pública GPG para backups: gpg --homedir /root/.gnupg --import <pubkey.asc>
   [en el registrador]  10. Apuntar DNS de otorrinonet.com, www y ntfy a la IP del VPS
   [root]               11. Verificar el cert: curl -I https://otorrinonet.com
======================================================================
SUMMARY