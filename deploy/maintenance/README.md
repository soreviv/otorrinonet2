# Página "Sitio en construcción"

Servida por Caddy (no por Next.js), así funciona aunque la app esté caída.
Instrucciones completas: `docs/DESPLIEGUE_VPS_CADDY.md`, sección 5b.

- Activar: `touch /var/www/otorrinonet2/deploy/maintenance/ACTIVO`
- Desactivar: `rm /var/www/otorrinonet2/deploy/maintenance/ACTIVO`
- Vista previa del sitio real: `https://otorrinonet.com/?preview=<token>` (`?preview=salir` para quitarla)

El Caddyfile importa `/etc/caddy/preview-token.caddy`, que NO está en el repo.
Formato (reemplazar TOKEN; dueño root:caddy, permisos 640):

```
@otn_cookie header Cookie *otn_preview=TOKEN*
@otn_query query preview=TOKEN
vars @otn_cookie otn_ok cookie
vars @otn_query otn_ok query
```
