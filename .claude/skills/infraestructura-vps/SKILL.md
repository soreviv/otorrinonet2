---
name: infraestructura-vps
description: Configuración de infraestructura del VPS de OtorrinoNet (PM2, Caddy) — úsalo al tocar el proceso PM2, la config de Caddy, o depurar cómo se sirve la app en producción.
---

## Infraestructura (VPS)

- **PM2**: proceso `otorrinonet` declarado en `ecosystem.config.cjs` (raíz del repo) — `bash -c "npm run start -- -p 5000"` con `cwd` en `/var/www/otorrinonet2`, `NODE_ENV=production`, `max_memory_restart: 512M`. Ciclo de vida: `pm2 start ecosystem.config.cjs && pm2 save`; después de un rebuild, `pm2 restart otorrinonet`. El `args` debe ser un **arreglo** (`['-c', 'npm run start -- -p 5000']`): como string, PM2 lo parte en tokens y ejecuta `bash -c npm` en crash-loop. `pm2 startup` + `pm2-ubuntu.service` restauran el proceso al boot vía `~/.pm2/dump.pm2`.
- **Caddy**: servidor web y proxy inverso moderno con HTTPS automático (Let's Encrypt / ZeroSSL) y soporte nativo para HTTP/3 (QUIC en UDP 443). Config activa en `/etc/caddy/Caddyfile` (referencia en el repo: `deploy/Caddyfile` o `scripts/Caddyfile`).
  - Validación y recarga: `caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy`.
  - `/_next/static/*` → `handle_path` a `/var/www/otorrinonet2/.next/static` con `Cache-Control: public, max-age=31536000, immutable`.
  - `/assets/*` → `handle` a `/var/www/otorrinonet2/public`.
  - `/favicon.ico` → servido directo desde disco.
  - Todo lo demás de `otorrinonet.com` y `www` → proxy a `127.0.0.1:5000` con `header_up X-Real-IP {remote_host}`.
  - Subdominio `ntfy.otorrinonet.com` → proxy a `127.0.0.1:8080` con `flush_interval -1` para streaming SSE / WebSockets en tiempo real.
  - Compresión global `encode zstd gzip`. Cabeceras de seguridad estrictas (HSTS, nosniff, DENY, Referrer-Policy) y supresión de cabeceras `Server` y `X-Powered-By`.
