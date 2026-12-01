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

El repositorio incluye el script `scripts/bootstrapcaddy.sh` que instala y configura PostgreSQL, Node.js, PM2, Caddy y el firewall UFW:

```bash
# Conectado como root o con sudo en el VPS nuevo:
sudo bash scripts/bootstrapcaddy.sh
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
npm install
npx prisma db push && npx prisma generate
npm run build
```

### 3. Iniciar el servicio con PM2
```bash
pm2 start ecosystem.config.cjs
pm2 save
sudo pm2 startup
```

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
Antes de recargar o iniciar Caddy, comprueba siempre que la configuración sea 100% válida:
```bash
sudo caddy validate --config /etc/caddy/Caddyfile
```
*Debe responder:* `Valid configuration`.

### 4. Iniciar y habilitar Caddy
```bash
sudo systemctl enable --now caddy
sudo systemctl status caddy
```

Para aplicar cambios futuros en la configuración sin desconectar usuarios:
```bash
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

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
