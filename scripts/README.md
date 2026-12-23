# Guía rápida de scripts — OtorrinoNet

**Automático** = corre solo; no hay que hacer nada. **Manual** = se corre cuando se necesita.

## `respaldos/` — copias de seguridad de la base de datos

| Script | Qué hace | Dónde | Cuándo |
|---|---|---|---|
| `backup-db-otorrinonet.sh` | Crea el respaldo cifrado | Servidor | Automático, 3:00 am |
| `pull-backup-otorrinonet.sh` | Descarga los respaldos a la PC | PC | Automático, 4:00 am |
| `probar-respaldo-pc.sh` | Comprueba que el último respaldo se abre y está completo | PC, sin `sudo` | Manual, una vez al mes |
| `instalar-descarga-pc.sh` | Prepara una PC para la descarga diaria | PC | Manual, solo al cambiar de PC o de servidor |
| `crear-cuenta-backup-pull.sh` | Crea la cuenta de solo lectura que usa la PC | Servidor | Manual, cuando lo pide el instalador de la PC |
| `restore-db-otorrinonet.sh` | ⚠️ **Reemplaza la base de datos** con la de un respaldo | Servidor | Manual, solo en una emergencia |

Antes de restaurar, leer [`docs/GUIA_RESTAURACION_BACKUP.md`](../docs/GUIA_RESTAURACION_BACKUP.md).

## `seguridad/` — vigilancia del servidor

| Script | Qué hace | Cuándo |
|---|---|---|
| `run-security-scans.sh` | Busca virus e intrusiones | Automático, 2:00 am |
| `install-security-tools.sh` | Instala las herramientas de seguridad | Manual, solo en un servidor nuevo |

## `servidor/` y `tareas/`

| Script | Qué hace | Cuándo |
|---|---|---|
| `servidor/bootstrapcaddy.sh` | ⚠️ Prepara un servidor **nuevo** desde cero. No correr en el actual | Manual |
| `tareas/cron-otorrinonet.sh` | Envía recordatorios de cita y la encuesta de satisfacción | Automático, 10:00 am y 7:00 pm |

## Archivos que no se corren

- `.service` y `.timer`: definen el horario de las tareas automáticas.
- `.logrotate`: evita que los registros crezcan sin límite.
- `.conf`: ajustes de una herramienta.

Las tareas de `respaldos/` y `seguridad/` usan copias instaladas en `/usr/local/bin`. Si se modifica un script aquí, hay que volver a instalarlo para que el cambio surta efecto.

## Scripts en `/home/soreviv` del servidor (fuera del proyecto)

El sitio no los necesita para funcionar. Se usaron para configurar el servidor.

| Script | Qué hace |
|---|---|
| `activar-respaldo.sh` | Instala y programa el respaldo diario |
| `programar-escaneos.sh` | Instala y programa el escaneo de seguridad |
| `alertas-seguridad.sh` | Configura los avisos al celular de los escaneos |
| `configurar-ntfy.sh` | Configura el sistema de avisos al celular (ntfy) |
| `probar-ntfy.sh` | Prueba el usuario y la contraseña de ntfy; no cambia nada |
| `asegurar-ssh.sh` | Cierra el acceso al servidor con contraseña y como `root` |
| `registro-visitas.sh` | Activa el registro de visitas para bloquear ataques |
| `revisar-fail2ban.sh` | Muestra el estado de los bloqueos; no cambia nada |
| `mantenimiento.sh` | Crea el enlace secreto para ver el sitio mientras está "en construcción" |

## Mostrar u ocultar la página "Sitio en construcción"

No requiere scripts ni `sudo`; el efecto es inmediato.

```bash
# Cerrar el sitio al público
touch /var/www/otorrinonet2/deploy/maintenance/ACTIVO

# Volver a abrirlo
rm /var/www/otorrinonet2/deploy/maintenance/ACTIVO
```
