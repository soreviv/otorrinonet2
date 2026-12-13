---
name: infraestructura-vps
description: Configuración de infraestructura del VPS de OtorrinoNet (PM2, Caddy) — úsalo al tocar el proceso PM2, la config de Caddy, o depurar cómo se sirve la app en producción.
---

## Infraestructura (VPS)

- **PM2**: proceso `otorrinonet` declarado en `ecosystem.config.cjs` (raíz del repo) — `bash -c "npm run start -- -p 5000"` con `cwd` en `/var/www/otorrinonet2`, `NODE_ENV=production`, `max_memory_restart: 512M`. Ciclo de vida: `pm2 start ecosystem.config.cjs && pm2 save`; después de un rebuild, `pm2 restart otorrinonet`. El `args` debe ser un **arreglo** (`['-c', 'npm run start -- -p 5000']`): como string, PM2 lo parte en tokens y ejecuta `bash -c npm` en crash-loop. `pm2 startup systemd -u soreviv --hp /home/soreviv` (imprime un comando que se corre con sudo) crea `pm2-soreviv.service`, que restaura el proceso al boot vía `~/.pm2/dump.pm2`; tras cambiar la lista de procesos, `pm2 save`.
- **Caddy**: servidor web y proxy inverso moderno con HTTPS automático (Let's Encrypt / ZeroSSL) y soporte nativo para HTTP/3 (QUIC en UDP 443). Config activa en `/etc/caddy/Caddyfile` (referencia en el repo: `deploy/Caddyfile` o `scripts/Caddyfile`).
  - Validación y aplicación: `sudo -u caddy caddy validate --config /etc/caddy/Caddyfile && sudo systemctl restart caddy`. Validar **como caddy**: como root crea `/var/log/caddy/access.log` con dueño root y el servicio falla con *permission denied* (arreglo: `chown -R caddy:caddy /var/log/caddy`). Usar **restart, no reload**: el Caddyfile tiene `admin off` y `reload` necesita la API de admin.
- **Base de datos**: el schema se aplica con `npx prisma db push`. `prisma migrate deploy` **no funciona**: `prisma/migrations/` está incompleto (faltan `cobros`, `orders`, `order_items`, `products`, `stripe_webhook_events`) y `20260105_add_logos_and_email` corre antes de la migración que crea `clinic_config`. Respaldar antes de un `db push` con cambios destructivos.
  - `/_next/static/*` → `handle_path` a `/var/www/otorrinonet2/.next/static` con `Cache-Control: public, max-age=31536000, immutable`.
  - `/assets/*` → `handle` a `/var/www/otorrinonet2/public`.
  - `/favicon.ico` → servido directo desde disco.
  - Todo lo demás de `otorrinonet.com` y `www` → proxy a `127.0.0.1:5000` con `header_up X-Real-IP {remote_host}`.
  - Subdominio `ntfy.otorrinonet.com` → proxy a `127.0.0.1:8080` con `flush_interval -1` para streaming SSE / WebSockets en tiempo real.
  - Compresión global `encode zstd gzip`. Cabeceras de seguridad estrictas (HSTS, nosniff, DENY, Referrer-Policy) y supresión de cabeceras `Server` y `X-Powered-By`.
