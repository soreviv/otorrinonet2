# Guía de Despliegue en VPS desde Cero con Caddy y PM2 — OtorrinoNet

Esta guía documenta el aprovisionamiento, despliegue y puesta en marcha de **OtorrinoNet** en un servidor VPS nuevo (Ubuntu 24.04 LTS o Debian 12) utilizando **Caddy v2** como servidor web perimetral y proxy inverso de alto rendimiento, junto a **PM2** para la orquestación de la aplicación Next.js 16.

---

## 1. Arquitectura de Servicios

```
                           Internet (Clientes / Navegadores)
                                       │
                    ┌──────────────────┴──────────────────┐
                    │                                     │
           Puerto 80/tcp                        Puertos 443/tcp + 443/udp (QUIC)
                    │                                     │
                    └──────────────────┬──────────────────┘
                                       ▼
                         Caddy v2 (Reverse Proxy)
                  TLS Automático (Let's Encrypt / ZeroSSL)
                  Compresión zstd / gzip + HTTP/3 (QUIC)
                   Cabeceras LFPDPPP / NOM-004 / NOM-024
                                       │
        ┌──────────────────────────────┴──────────────────────────────┐
        │                                                             │
        ▼ (Host: otorrinonet.com / www)                               ▼ (Host: ntfy.otorrinonet.com)
  127.0.0.1:5000 (HTTP)                                         127.0.0.1:8080 (HTTP)
        │                                                             │
        ▼                                                             ▼
Next.js 16 (App Router)                                       ntfy (Push Server)
Administrado por PM2 (ecosystem.config.cjs)                   Streaming SSE / WebSockets
```

- **Next.js 16:** Proceso Node.js en `127.0.0.1:5000` (definido en `ecosystem.config.cjs`).
- **ntfy:** Notificaciones push en tiempo real para el personal médico en `127.0.0.1:8080`.
- **Caddy:** Proxy inverso que gestiona certificados SSL/TLS automáticamente, reenvía IP real del cliente para auditoría y rate limiting, aplica compresión `zstd` y `gzip`, y añade cabeceras estrictas de seguridad.

---

## 2. Preparación de un VPS Nuevo (Ubuntu / Debian)

### Opción A: Aprovisionamiento Automatizado (Recomendado)

El repositorio incluye el script `scripts/servidor/bootstrapcaddy.sh` que instala y configura PostgreSQL, Node.js, PM2, Caddy y el firewall UFW:

```bash
# Conectado como root o con sudo en el VPS nuevo:
sudo bash scripts/servidor/bootstrapcaddy.sh
```

### Opción B: Instalación Manual Paso a Paso

#### 1. Actualización del sistema base
```bash
sudo apt-get update -y && sudo apt-get upgrade -y
sudo apt-get install -y curl git ufw debian-keyring debian-archive-keyring apt-transport-https
```

#### 2. Instalación de Caddy desde el repositorio oficial
```bash
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update -y
sudo apt-get install -y caddy
```

#### 3. Configuración del Firewall (UFW)
Es fundamental habilitar el puerto `443/udp` además de `443/tcp` para aprovechar **HTTP/3 (QUIC)**, el protocolo más rápido y moderno soportado nativamente por Caddy:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp    # Requerido para HTTP/3 (QUIC)
sudo ufw --force enable
sudo ufw status verbose
```

> [!NOTE]
> Si el VPS ya tenía Nginx instalado previamente y se está migrando, elimina las reglas de Nginx y apaga el servicio:
> ```bash
> sudo systemctl stop nginx && sudo systemctl disable nginx
> sudo ufw delete allow 'Nginx Full'
> ```

---

## 3. Despliegue de la Aplicación OtorrinoNet

### 1. Clonar el repositorio y configurar variables de entorno
```bash
cd /var/www
git clone https://github.com/soreviv/otorrinonet2.git
cd /var/www/otorrinonet2

# Crear archivo de entorno con credenciales de producción
cp .env.example .env   # Editar con los valores reales (Stripe, PostgreSQL, JWT_SECRET, etc.)
```

### 2. Instalar dependencias, sincronizar BD y compilar
```bash
npm ci
npx prisma db push          # NO usar `prisma migrate deploy` (ver sección 6)
npm run build
chmod -R o+rX .next public  # Caddy (usuario caddy) sirve estos archivos desde disco
```

### 3. Iniciar el servicio con PM2
```bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup systemd -u soreviv --hp /home/soreviv
```
`pm2 startup` **no** hace el cambio: imprime un comando que empieza con `sudo env PATH=...`. Ese comando es el que se ejecuta. Crea el servicio de systemd `pm2-soreviv`, que al encender el servidor levanta PM2 y este restaura la app desde `~/.pm2/dump.pm2`.

> [!NOTE]
> PM2 y systemd no compiten: systemd arranca PM2 al boot; PM2 vigila y reinicia la app mientras el servidor está encendido. En el día a día solo se usa PM2 (`pm2 status`, `pm2 logs`, `pm2 restart otorrinonet`). Si cambia la lista de procesos, correr `pm2 save` de nuevo.

---

## 4. Configuración y Validación de Caddy

### 1. Copiar el Caddyfile oficial del repositorio
```bash
sudo cp /var/www/otorrinonet2/deploy/Caddyfile /etc/caddy/Caddyfile
```

### 2. Asegurar el directorio de logs
```bash
sudo mkdir -p /var/log/caddy
sudo chown -R caddy:caddy /var/log/caddy
```

### 3. Validar sintaxis del Caddyfile
Antes de reiniciar o iniciar Caddy, comprueba siempre que la configuración sea 100% válida. **Valida como usuario `caddy`, no como root** (ver sección 6.1):
```bash
sudo -u caddy caddy validate --config /etc/caddy/Caddyfile
```
*Debe responder:* `Valid configuration`.

### 4. Iniciar y habilitar Caddy
```bash
sudo systemctl enable --now caddy
sudo systemctl status caddy
```

Para aplicar cambios futuros en la configuración:
```bash
sudo -u caddy caddy validate --config /etc/caddy/Caddyfile && sudo systemctl restart caddy
```
Se usa `restart` (corte de 1–2 s) y **no** `reload`, porque el Caddyfile tiene `admin off` (ver sección 6.2).

---

## 5. Pruebas de Verificación Post-Despliegue

### 1. Verificar resolución DNS y certificado SSL automático
Asegúrate de que tus registros DNS tipo `A` para `otorrinonet.com`, `www.otorrinonet.com` y `ntfy.otorrinonet.com` apunten a la IP pública del VPS. En la primera petición, Caddy solicitará y obtendrá el certificado TLS de Let's Encrypt o ZeroSSL automáticamente.

```bash
curl -I https://otorrinonet.com
```

### 2. Comprobación de Cabeceras de Seguridad y Ocultamiento
Verifica que las cabeceras requeridas por **NOM-004-SSA3**, **NOM-024-SSA3** y **LFPDPPP** estén activas y que la cabecera `Server` esté oculta:

```bash
curl -s -I https://otorrinonet.com | grep -Ei 'strict-transport-security|x-content-type-options|x-frame-options|referrer-policy|server'
```

*Salida esperada:*
```text
strict-transport-security: max-age=31536000; includeSubDomains; preload
x-content-type-options: nosniff
x-frame-options: DENY
referrer-policy: strict-origin-when-cross-origin
# (La cabecera 'server' NO debe indicar 'Caddy' ni versionado)
```

### 3. Verificar proxy de notificaciones push (ntfy)
```bash
curl -I https://ntfy.otorrinonet.com
```

### 4. Monitoreo de logs en vivo
```bash
# Logs del proceso Caddy
sudo journalctl -u caddy -f

# Logs de acceso en JSON
sudo tail -f /var/log/caddy/access.log

# Logs de la aplicación Next.js
pm2 logs otorrinonet
```

---

## 5b. Modo "Sitio en construcción"

Mientras el despliegue no esté terminado, Caddy puede mostrar una página estática (`deploy/maintenance/index.html`) en lugar de la aplicación. Responde **503 + `Retry-After`**, así Google no indexa la página provisional ni olvida el sitio.

- **Activar:** `touch /var/www/otorrinonet2/deploy/maintenance/ACTIVO`
- **Desactivar (abrir el sitio al público):** `rm /var/www/otorrinonet2/deploy/maintenance/ACTIVO`

No hace falta `sudo` ni reiniciar Caddy: revisa el archivo en cada petición. `ACTIVO` está en `.gitignore`.

**Qué sigue funcionando con el modo activo:** `/_next/static/*`, `/assets/*`, `/favicon.ico` y `/api/stripe/webhook`. Todo lo demás (incluido `/staff`) muestra la página.

**Ver el sitio real (doctor y personal):** abrir `https://otorrinonet.com/?preview=<token>` una vez; deja una cookie por 30 días en ese navegador. `/?preview=salir` la borra. El token se generó al instalar y está en `/home/soreviv/token-vista-previa.txt`; las reglas con el token viven fuera del repo en `/etc/caddy/preview-token.caddy` (root:caddy, 640). Si ese archivo falta, Caddy **no arranca** (falla cerrado), así que en un VPS nuevo hay que crearlo antes; ver `deploy/maintenance/README.md`.

Para cambiar el token: borrar `/etc/caddy/preview-token.caddy`, volver a correr `sudo bash /home/soreviv/mantenimiento.sh` y entrar con el enlace nuevo.

---

## 6. Problemas Conocidos (aprendidos en el despliegue de diciembre 2026)

### 6.1 `permission denied` en `/var/log/caddy/access.log`

**Síntoma:** `caddy validate` dice `Valid configuration`, pero `systemctl reload/restart caddy` falla, y `systemctl status caddy` muestra:
```text
open /var/log/caddy/access.log: permission denied
```
**Causa:** se ejecutó `sudo caddy validate ...` (como root). Al validar, Caddy abre el archivo de log; si no existía, lo crea con dueño `root` y permisos `600`. Después el servicio, que corre como usuario `caddy`, no puede escribirlo.

**Arreglo:**
```bash
sudo chown -R caddy:caddy /var/log/caddy
sudo systemctl restart caddy
```
**Prevención:** validar siempre con `sudo -u caddy caddy validate --config /etc/caddy/Caddyfile`.

Si falla la recarga, Caddy **sigue sirviendo con la configuración anterior**: el sitio no se cae.

### 6.2 `systemctl reload caddy` falla con la configuración del repo

El Caddyfile tiene `admin off` en las opciones globales: desactiva la API de administración (`localhost:2019`), lo que reduce la superficie de ataque. Pero `systemctl reload caddy` usa justamente esa API para cargar la configuración nueva en caliente. Por eso, una vez activo este Caddyfile, los cambios se aplican con:
```bash
sudo systemctl restart caddy
```

**Falso error en la primera carga:** al pasar de la configuración por defecto de Caddy (con API de admin) a este Caddyfile con `systemctl reload caddy`, systemd reporta `Job for caddy.service failed` **aunque la configuración nueva sí se aplicó**: Caddy carga la config, apaga su API de admin y el comando `caddy reload` pierde la conexión antes de recibir la respuesta. Además, `systemctl status caddy` puede seguir mostrando en `Status:` un error viejo. Para comprobar el estado real:
```bash
curl -sI https://otorrinonet.com | head -1            # debe dar HTTP/2 200
ss -ltn | grep -E ':443|:2019'                       # 443 escuchando y 2019 ausente = config nueva activa
```
Un `sudo systemctl restart caddy` limpia el mensaje viejo de `Status:`.

### 6.3 `prisma migrate deploy` falla en una base nueva

**Síntoma:**
```text
Applying migration `20260105_add_logos_and_email`
Error: P3018 ... relation "clinic_config" does not exist
```
**Causa:** `prisma/migrations/` no está al día con `schema.prisma`:
- `20260105_add_logos_and_email` modifica `clinic_config`, que se crea en `20260501043442_esculapio_backend` (fecha posterior, se aplica después).
- Faltan tablas que sí están en el schema: `cobros`, `orders`, `order_items`, `products`, `stripe_webhook_events`.

**Qué hacer:** usar `npx prisma db push`, que es la convención del proyecto. Si un `migrate deploy` ya falló en una base **vacía**, borrar el registro fallido y aplicar el schema:
```bash
psql "$DATABASE_URL" -c 'DROP TABLE "_prisma_migrations";'
npx prisma db push
```
> [!CAUTION]
> `db push` no guarda historial. Si un cambio elimina o renombra una columna, Prisma avisa y se detiene; **respaldar la base antes** (`scripts/respaldos/backup-db-otorrinonet.sh`) y solo entonces usar `--accept-data-loss`.

Pendiente a futuro: generar una migración base desde el schema y marcarla aplicada con `prisma migrate resolve --applied` para volver a tener migraciones versionadas.

### 6.4 Crear la base de datos (PostgreSQL 16+)

Desde PostgreSQL 15 el rol ya no tiene `CREATE` en el esquema `public` por defecto; hay que otorgarlo conectado a la base:
```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE otorrinonet_app WITH LOGIN PASSWORD '<contraseña>';
CREATE DATABASE otorrinonet;
GRANT ALL PRIVILEGES ON DATABASE otorrinonet TO otorrinonet_app;
\c otorrinonet
GRANT ALL ON SCHEMA public TO otorrinonet_app;
SQL
```
Generar la contraseña con `openssl rand -hex 24` (hex evita `/`, `+` y `=`, que rompen `DATABASE_URL` si no se codifican).

### 6.5 Comandos con `sudo` desde Claude Code

El shell de Claude Code no puede responder la contraseña de `sudo`, y `! comando` tampoco sirve para comandos que la piden. Flujo que funcionó: Claude escribe un script en `/home/soreviv/`, se revisa con `cat` y se ejecuta en **otra terminal** con `sudo bash /home/soreviv/<script>.sh` (ruta completa, sin `~`).

