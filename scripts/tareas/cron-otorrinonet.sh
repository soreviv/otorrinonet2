#!/bin/bash
# Dispara las tareas programadas de la app: recordatorio de cita (24 h antes) y encuesta NPS.
# Uso:  bash /var/www/otorrinonet2/scripts/tareas/cron-otorrinonet.sh reminder|nps
#
# Se instala en el crontab del usuario soreviv (no requiere sudo):
#   CRON_TZ=America/Mexico_City
#   0 10 * * * bash /var/www/otorrinonet2/scripts/tareas/cron-otorrinonet.sh reminder
#   0 19 * * * bash /var/www/otorrinonet2/scripts/tareas/cron-otorrinonet.sh nps
#
# Llama directo a Next.js en 127.0.0.1:5000 (no pasa por Caddy), así funciona aunque
# el sitio público esté en modo "en construcción". Lee CRON_SECRET del .env.
set -euo pipefail

TAREA="${1:-}"
case "$TAREA" in reminder|nps) ;; *) echo "Uso: $0 reminder|nps" >&2; exit 2 ;; esac

ENVF=/var/www/otorrinonet2/.env
LOG=/var/www/otorrinonet2/logs/cron.log
mkdir -p "$(dirname "$LOG")"

SECRET="$(grep -E '^CRON_SECRET=' "$ENVF" | head -1 | cut -d= -f2- | tr -d '"' | tr -d "'")"
[ -n "$SECRET" ] || { echo "$(date -Is) $TAREA ERROR: CRON_SECRET vacío" >> "$LOG"; exit 1; }

RESP="$(curl -sS --max-time 120 -X POST \
  -H "Authorization: Bearer $SECRET" \
  -w ' HTTP %{http_code}' \
  "http://127.0.0.1:5000/api/cron/$TAREA" 2>&1 || true)"

echo "$(date -Is) $TAREA $RESP" >> "$LOG"
