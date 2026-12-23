#!/bin/bash
# Instala fail2ban, rkhunter, chkrootkit y clamav en el VPS de producción,
# y los deja configurados en reposo (sin ejecutar ningún escaneo).
#
# La programación de los escaneos vive aparte, en run-security-scans.sh +
# security-scans.service/.timer — este script solo instala y prepara.
#
# Idempotente: se puede correr más de una vez sin romper nada.
#
# Uso: sudo bash install-security-tools.sh

set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Este script debe correr como root: sudo bash install-security-tools.sh" >&2
  exit 1
fi

log() { echo -e "\n>>> $*"; }

export DEBIAN_FRONTEND=noninteractive

log "Instalando fail2ban, rkhunter, chkrootkit y clamav"
apt-get update -y
apt-get install -y fail2ban rkhunter chkrootkit clamav clamav-daemon clamav-freshclam

log "Actualizando la base de propiedades de rkhunter (baseline)"
# Sin esto, el primer escaneo real reporta como "cambiados" archivos que en
# realidad son normales de una instalación nueva (falsos positivos).
rkhunter --propupd

log "Habilitando actualización automática de firmas de ClamAV"
systemctl enable --now clamav-freshclam

log "Desactivando clamav-daemon (no se usa clamd, run-security-scans.sh corre clamscan standalone)"
# El paquete clamav-daemon arranca clamd solo vía su postinst; mantenerlo
# corriendo consume varios cientos de MB de RAM sin ningún beneficio aquí.
systemctl disable --now clamav-daemon 2>/dev/null || true

log "Desactivando el cron.daily por defecto de rkhunter y chkrootkit"
# La programación real vive en security-scans.timer (un solo mecanismo,
# con alerta a ntfy) — dejar además el cron.daily de cada paquete solo
# duplicaría corridas y mandaría avisos por mail a root, que nadie lee aquí.
if [[ -f /etc/default/rkhunter ]]; then
  sed -i 's/^CRON_DAILY_RUN=.*/CRON_DAILY_RUN="false"/' /etc/default/rkhunter
fi
# En Ubuntu 24.04 la ruta real es /etc/chkrootkit/chkrootkit.conf (no /etc/chkrootkit.conf).
if [[ -f /etc/chkrootkit/chkrootkit.conf ]]; then
  sed -i 's/^RUN_DAILY=.*/RUN_DAILY="false"/' /etc/chkrootkit/chkrootkit.conf
fi
# El paquete también trae su propio timer systemd, separado del cron.daily.
systemctl disable --now chkrootkit.timer 2>/dev/null || true

log "Configurando fail2ban (sshd + web server)"
cat > /etc/fail2ban/jail.local <<'EOF'
[sshd]
enabled = true
EOF

# Si Caddy está instalado (o existe /var/log/caddy), habilitar filtro JSON y jail para Caddy
if command -v caddy >/dev/null 2>&1 || [[ -d /var/log/caddy ]]; then
  mkdir -p /var/log/caddy
  touch /var/log/caddy/access.log
  id -u caddy >/dev/null 2>&1 && chown -R caddy:caddy /var/log/caddy || true

  cat > /etc/fail2ban/filter.d/caddy-status.conf <<'EOF'
[Definition]
failregex = ^\{.*"(?:client_ip|remote_ip)":"<HOST>(?::\d+)?".*"status":(?:401|403|404)\b.*\}$
ignoreregex =
datepattern = "ts":{EPOCH}
EOF

  cat >> /etc/fail2ban/jail.local <<'EOF'

[caddy-status]
enabled = true
port = http,https
filter = caddy-status
logpath = /var/log/caddy/access.log
maxretry = 20
findtime = 300
bantime = 3600
EOF
fi

# Si nginx está instalado y tiene logs, habilitar sus jails (legacy)
if [[ -d /var/log/nginx ]]; then
  cat >> /etc/fail2ban/jail.local <<'EOF'

[nginx-http-auth]
enabled = true
logpath = /var/log/nginx/error.log

[nginx-botsearch]
enabled = true
logpath = /var/log/nginx/access.log
EOF
fi
systemctl enable --now fail2ban
systemctl restart fail2ban

log "Instalación completa"
echo "
Verificar con:
  fail2ban-client status
  rkhunter --check --skip-keypress
  chkrootkit
"
