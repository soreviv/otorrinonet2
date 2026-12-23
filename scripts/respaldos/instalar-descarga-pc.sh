#!/bin/bash
# Corre en la PC del Dr. Viveros (Ubuntu), NO en el VPS. Programa la descarga
# diaria (4:00 am) de los respaldos cifrados y hace una descarga de prueba.
# Se puede volver a correr sin problema.
# Uso:  sudo bash instalar-descarga-pc.sh [llave SSH con la que entras al VPS]
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Corre este script con sudo"; exit 1; }
[ ! -d /var/www/otorrinonet2 ] || { echo "ALTO: este es el servidor. Corre el script en tu PC."; exit 1; }

HOST=otorrinonet.com
# Identidad pública del VPS (/etc/ssh/ssh_host_ed25519_key.pub). Actualizar si se
# reinstala el servidor.
HOST_KEY="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDwzU9c/aFnAudKkk+pjDdNyf5TpY255BjRPDvyyfz5q"
LLAVE_ADMIN="${1:-/home/soreviv/hostinger}"
LLAVE=/root/.ssh/backup-pull_ed25519
KNOWN=/root/.ssh/known_hosts_otorrinonet
DESTINO=/var/backups/otorrinonet-remoto
AQUI="$(cd "$(dirname "$0")" && pwd)"

for f in pull-backup-otorrinonet.sh pull-backup-otorrinonet.service pull-backup-otorrinonet.timer; do
  [ -f "$AQUI/$f" ] || { echo "ALTO: falta $AQUI/$f"; exit 1; }
done
for c in rsync ssh ssh-keygen; do
  command -v "$c" >/dev/null || { echo "ALTO: falta $c. Instala con: sudo apt install rsync openssh-client"; exit 1; }
done

echo "== 1/4 Llave de solo lectura e identidad del servidor"
install -d -m 700 /root/.ssh
[ -f "$LLAVE" ] || ssh-keygen -q -t ed25519 -N '' -C backup-pull -f "$LLAVE"
ssh-keygen -y -P '' -f "$LLAVE" > "$LLAVE.pub" \
  || { echo "ALTO: $LLAVE tiene contraseña o está dañada; no sirve para la descarga automática."; exit 1; }
echo "$HOST $HOST_KEY" > "$KNOWN"
chmod 600 "$KNOWN"

probar_acceso() {
  rsync --list-only --timeout=30 \
    -e "ssh -i $LLAVE -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$KNOWN" \
    "backup-pull@$HOST:/" >/dev/null 2>&1
}

echo "== 2/4 Permiso en el servidor"
if probar_acceso; then
  echo "El servidor ya acepta esta llave."
else
  [ -f "$LLAVE_ADMIN" ] || { echo "ALTO: no existe $LLAVE_ADMIN. Indica la ruta de tu llave SSH al final del comando."; exit 1; }
  scp -i "$LLAVE_ADMIN" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$KNOWN" \
    "$LLAVE.pub" "soreviv@$HOST:/home/soreviv/backup-pull.pub"
  echo
  echo "Ahora, en OTRA terminal conectada al servidor, corre:"
  echo "  sudo bash /var/www/otorrinonet2/scripts/respaldos/crear-cuenta-backup-pull.sh"
  read -r -p "Cuando diga LISTO, regresa aquí y presiona Enter... " _
  probar_acceso || { echo "ERROR: el servidor aún no acepta la llave. No programé nada."; exit 1; }
fi

echo "== 3/4 Descarga de prueba"
# -b conserva la versión anterior, si había, con ~ al final del nombre
install -b -m 755 "$AQUI/pull-backup-otorrinonet.sh" /usr/local/bin/pull-backup-otorrinonet.sh
INTENTOS=1 /usr/local/bin/pull-backup-otorrinonet.sh \
  || { echo "ERROR: falló la descarga. No programé nada. Revisa /var/log/pull-backup-otorrinonet.log"; exit 1; }
ls -lh "$DESTINO/diario"

echo "== 4/4 Programación diaria"
install -b -m 644 "$AQUI/pull-backup-otorrinonet.service" "$AQUI/pull-backup-otorrinonet.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now pull-backup-otorrinonet.timer
systemctl list-timers pull-backup-otorrinonet.timer --no-pager
echo "LISTO. Falta comprobar que el respaldo se abre (sin sudo):"
echo "  bash $AQUI/probar-respaldo-pc.sh /ruta/a/privada.asc"
