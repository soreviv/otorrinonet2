#!/bin/bash
# Corre en el VPS. Crea la cuenta "backup-pull", que solo puede LEER los respaldos
# cifrados, y le autoriza la llave que envió instalar-descarga-pc.sh.
# Uso:  sudo bash /var/www/otorrinonet2/scripts/respaldos/crear-cuenta-backup-pull.sh
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Corre este script con sudo"; exit 1; }

PUB=/home/soreviv/backup-pull.pub
CASA=/var/lib/backup-pull
ORIGEN=/var/backups/otorrinonet

echo "== 1/3 Revisando la llave que envió la PC"
[ -f "$PUB" ] || { echo "ALTO: no existe $PUB. Corre primero el instalador en tu PC."; exit 1; }
LLAVE="$(cat "$PUB")"
[[ "$LLAVE" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [A-Za-z0-9@._-]+)?$ ]] \
  || { echo "ALTO: $PUB no contiene una sola llave pública ed25519."; exit 1; }
ssh-keygen -lf "$PUB"
[ -d "$ORIGEN" ] || { echo "ALTO: no existe $ORIGEN."; exit 1; }
[ -x /usr/bin/rrsync ] || { echo "ALTO: falta /usr/bin/rrsync."; exit 1; }

echo "== 2/3 Cuenta de solo lectura"
# Necesita /bin/sh para que SSH ejecute rrsync, pero "restrict,command=" impide
# abrir una terminal. '*' = sin contraseña posible.
id backup-pull >/dev/null 2>&1 \
  || useradd --system --user-group --home-dir "$CASA" --no-create-home --shell /bin/sh backup-pull
usermod --password '*' backup-pull
# Todo es de root: la propia cuenta no puede cambiar sus permisos.
install -d -o root -g root -m 755 "$CASA" "$CASA/.ssh"
printf 'restrict,command="/usr/bin/rrsync -ro %s" %s\n' "$ORIGEN" "$LLAVE" > "$CASA/.ssh/authorized_keys"
chown root:root "$CASA/.ssh/authorized_keys"
chmod 644 "$CASA/.ssh/authorized_keys"

echo "== 3/3 Comprobando"
runuser -u backup-pull -- ls -lh "$ORIGEN/diario"
if sshd -T | grep -qE '^allow(users|groups) '; then
  echo "AVISO: SSH limita qué usuarios entran; hay que agregar backup-pull:"
  sshd -T | grep -E '^allow(users|groups) '
fi
rm -f "$PUB"
echo "LISTO. Regresa a la terminal de tu PC y presiona Enter."
