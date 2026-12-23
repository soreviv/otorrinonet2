#!/bin/bash
# Corre en la PC del Dr. Viveros, SIN sudo. Comprueba que el respaldo descargado más
# reciente se puede descifrar y está completo. No guarda datos de pacientes en disco
# ni toca ninguna base de datos.
# Uso:  bash probar-respaldo-pc.sh [/ruta/a/privada.asc]
#       (sin ruta, usa la llave ya importada en tu usuario)
set -euo pipefail

DIR="${DIR:-/var/backups/otorrinonet-remoto/diario}"
ARCHIVO="$(find "$DIR" -name 'otorrinonet_*.dump.gz.gpg' | sort | tail -1)"
[ -n "$ARCHIVO" ] || { echo "ALTO: no hay respaldos en $DIR"; exit 1; }

if [ $# -ge 1 ]; then
  [ -f "$1" ] || { echo "ALTO: no existe $1"; exit 1; }
  # Llavero temporal: la llave privada no se queda importada
  GNUPGHOME="$(mktemp -d)"; export GNUPGHOME
  trap 'gpgconf --kill all >/dev/null 2>&1 || true; rm -rf "$GNUPGHOME"' EXIT
  gpg --quiet --import "$1"
fi
GPG_TTY="$(tty || true)"; export GPG_TTY

echo "Probando $ARCHIVO"
# Lee el archivo completo (así gzip valida su integridad) y conserva solo 5 letras
if FIRMA="$(gpg --quiet --decrypt "$ARCHIVO" | gzip -dc | { head -c 5; cat >/dev/null; })" \
   && [ "$FIRMA" = "PGDMP" ]; then
  echo "LISTO. El respaldo se abre y está completo."
else
  echo "ERROR: el respaldo no se pudo abrir. Avísale a Claude."
  exit 1
fi
