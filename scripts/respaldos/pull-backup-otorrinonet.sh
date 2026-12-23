#!/bin/bash
# Pull remoto de backups cifrados de OtorrinoNet (regla 3-2-1).
# Corre en la PC del Dr. Viveros (destino), no en el VPS de producción.
# Se instala con instalar-descarga-pc.sh.
# Usa la cuenta "backup-pull" del VPS origen (crear-cuenta-backup-pull.sh),
# restringida por rrsync -ro a /var/backups/otorrinonet (solo lectura, sin shell).

set -euo pipefail

ORIGEN_HOST="backup-pull@otorrinonet.com"
ORIGEN_DIR="/"    # relativo a la carpeta que fija rrsync: equivale a /var/backups/otorrinonet/
DESTINO_DIR="/var/backups/otorrinonet-remoto/"
SSH_KEY="/root/.ssh/backup-pull_ed25519"          # clave privada que hace pareja con la pública en authorized_keys del origen
KNOWN_HOSTS="/root/.ssh/known_hosts_otorrinonet"  # identidad del VPS, la escribe el instalador
LOG="/var/log/pull-backup-otorrinonet.log"
ALERTA_EMAIL="drviverosorl@gmail.com"
LOCK="/var/run/pull-backup-otorrinonet.lock"
PULL_ENV="/etc/otorrinonet-pull-backup.env"
INTENTOS="${INTENTOS:-6}"                         # la PC puede encenderse antes de tener internet
ESPERA="${ESPERA:-300}"                           # segundos entre intentos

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

descargar() {
  rsync -avz --stats --timeout=120 \
    -e "ssh -i ${SSH_KEY} -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${KNOWN_HOSTS}" \
    "${ORIGEN_HOST}:${ORIGEN_DIR}" "${DESTINO_DIR}" >>"$LOG" 2>&1
}

intento=1
until descargar; do
  if (( intento >= INTENTOS )); then
    log "ERROR: rsync falló tras ${intento} intento(s)"
    enviar_alerta "[OtorrinoNet] Falla en pull de backups" \
      "El rsync de backups desde ${ORIGEN_HOST} falló el $(date). Revisar ${LOG} en $(hostname)."
    exit 1
  fi
  log "AVISO: intento ${intento} de ${INTENTOS} falló; reintento en ${ESPERA} s"
  sleep "$ESPERA"
  intento=$((intento + 1))
done

# Verifica que llegó el dump más reciente que debe existir (evita un "éxito"
# silencioso si falló el origen). El VPS respalda a las 03:00: antes de las 03:30
# se espera el de ayer, para no dar una falsa alarma si la PC se enciende de madrugada.
ESPERADO="$(TZ=America/Mexico_City date -d '210 minutes ago' +%Y-%m-%d)"
if [[ ! -s "${DESTINO_DIR}diario/otorrinonet_${ESPERADO}.dump.gz.gpg" ]]; then
  log "ERROR: no se encontró el dump del ${ESPERADO} en ${DESTINO_DIR}diario tras el pull"
  enviar_alerta "[OtorrinoNet] Backup remoto desactualizado" \
    "No se encontró otorrinonet_${ESPERADO}.dump.gz.gpg en ${DESTINO_DIR}diario tras el rsync del $(date). Revisar 'backup-db-otorrinonet.timer' en el VPS origen."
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
