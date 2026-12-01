#!/bin/bash
# Pull remoto de backups cifrados de OtorrinoNet (regla 3-2-1).
# Corre en el SERVIDOR REMOTO (destino), no en el VPS de producción.
# Usa la cuenta "backup-pull" del VPS origen, restringida por rrsync -ro
# a /var/backups/otorrinonet (solo lectura, sin shell).

set -euo pipefail

ORIGEN_HOST="backup-pull@otorrinonet.com"        # ajustar: host o IP del VPS origen
ORIGEN_DIR="/var/backups/otorrinonet/"
DESTINO_DIR="/var/backups/otorrinonet-remoto/"
SSH_KEY="/root/.ssh/backup-pull_ed25519"          # clave privada que hace pareja con la pública en authorized_keys del origen
LOG="/var/log/pull-backup-otorrinonet.log"
ALERTA_EMAIL="drviverosorl@gmail.com"
LOCK="/var/run/pull-backup-otorrinonet.lock"
PULL_ENV="/etc/otorrinonet-pull-backup.env"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "$LOG"; }

extraer_env() {
  local archivo="$1" clave="$2"
  [[ -f "$archivo" ]] || return 0
  grep -m1 "^${clave}=" "$archivo" | cut -d= -f2- | sed 's/^["'\'']\|["'\'']$//g' || true
}

enviar_alerta() {
  local asunto="$1" cuerpo="$2"
  local ntfy_url="" ntfy_topic="" ntfy_token=""

  # 1. Notificación push vía ntfy (opcional, configurada en /etc/otorrinonet-pull-backup.env)
  if [[ -f "$PULL_ENV" ]]; then
    ntfy_url="$(extraer_env "$PULL_ENV" "NTFY_BASE_URL")"
    ntfy_topic="$(extraer_env "$PULL_ENV" "NTFY_SECURITY_TOPIC")"
    ntfy_topic="${ntfy_topic:-$(extraer_env "$PULL_ENV" "NTFY_TOPIC")}"
    ntfy_token="$(extraer_env "$PULL_ENV" "NTFY_SECURITY_TOKEN")"
    ntfy_token="${ntfy_token:-$(extraer_env "$PULL_ENV" "NTFY_TOKEN")}"
  fi

  if [[ -n "$ntfy_url" && -n "$ntfy_topic" && -n "$ntfy_token" ]] && command -v curl >/dev/null 2>&1; then
    curl -sf -H "Authorization: Bearer ${ntfy_token}" \
      -H "Title: ${asunto}" \
      -H "Priority: high" \
      -H "Tags: rotating_light" \
      -d "$cuerpo" \
      "${ntfy_url%/}/${ntfy_topic}" >>"$LOG" 2>&1 \
      || log "AVISO: no se pudo publicar la alerta en ntfy"
  fi

  # 2. Correo local (si hay MTA / mail instalado)
  if command -v mail >/dev/null 2>&1; then
    echo "$cuerpo" | mail -s "$asunto" "$ALERTA_EMAIL" 2>>"$LOG" || log "AVISO: no se pudo enviar el correo de alerta"
  fi
}

# Evita corridas superpuestas si el pull anterior sigue en curso (red lenta, etc.)
exec 9>"$LOCK"
flock -n 9 || { log "ERROR: ya hay un pull en curso, se omite esta corrida"; exit 1; }

mkdir -p "$DESTINO_DIR"

log "Iniciando pull de backups desde ${ORIGEN_HOST}"

if ! rsync -avz --stats \
    -e "ssh -i ${SSH_KEY} -o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=yes" \
    "${ORIGEN_HOST}:${ORIGEN_DIR}" "${DESTINO_DIR}" >>"$LOG" 2>&1; then
  log "ERROR: rsync falló"
  enviar_alerta "[OtorrinoNet] Falla en pull de backups" \
    "El rsync de backups desde ${ORIGEN_HOST} falló el $(date). Revisar ${LOG} en $(hostname)."
  exit 1
fi

# Verifica que realmente llegó el dump de hoy (evita un "éxito" silencioso
# si el timer del origen falló mucho antes de que corriera este pull).
HOY=$(date +%Y-%m-%d)
if ! find "${DESTINO_DIR}diario" -name "otorrinonet_${HOY}*.dump.gz.gpg" -mtime -1 2>/dev/null | grep -q .; then
  log "ERROR: no se encontró el dump de hoy (${HOY}) en ${DESTINO_DIR}diario tras el pull"
  enviar_alerta "[OtorrinoNet] Backup remoto desactualizado" \
    "No se encontró otorrinonet_${HOY}*.dump.gz.gpg en ${DESTINO_DIR}diario tras el rsync del $(date). Revisar el timer 'otorrinonet-backup' en el VPS origen."
  exit 1
fi

log "Pull completado OK"

# Política de retención profunda fuera de sitio (doble de tiempo que el VPS origen)
RETENCION_DIARIO=60
RETENCION_SEMANAL=180
RETENCION_MENSUAL=730

log "Aplicando retención remota (diario ${RETENCION_DIARIO}d / semanal ${RETENCION_SEMANAL}d / mensual ${RETENCION_MENSUAL}d)"
[[ -d "${DESTINO_DIR}diario" ]]  && find "${DESTINO_DIR}diario"  -name "otorrinonet_*.dump.gz.gpg" -mtime "+${RETENCION_DIARIO}"  -delete
[[ -d "${DESTINO_DIR}semanal" ]] && find "${DESTINO_DIR}semanal" -name "otorrinonet_*.dump.gz.gpg" -mtime "+${RETENCION_SEMANAL}" -delete
[[ -d "${DESTINO_DIR}mensual" ]] && find "${DESTINO_DIR}mensual" -name "otorrinonet_*.dump.gz.gpg" -mtime "+${RETENCION_MENSUAL}" -delete

log "Backup remoto finalizado — espacio total: $(du -sh "$DESTINO_DIR" | cut -f1)"
