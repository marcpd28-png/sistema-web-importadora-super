# Despliegue automático al VPS

La rama permanente es `main`. Al recibir cambios en esa rama, el flujo
`.github/workflows/deploy-vps.yml` ejecuta las pruebas, compila la tienda,
publica una versión aislada y después reinicia `importadora` en PM2.
Antes de publicarla, verifica que incluya la revisión activa del VPS.
En una ejecución manual, el paso de publicación también exige `main`.

## Cómo trabajar con una sola versión

1. Abre la carpeta que corresponde a `[main]` en `git worktree list`.
   Comprueba la rama y los cambios pendientes con `git status -sb`.
2. Antes de empezar, ejecuta `git fetch origin` y revisa
   `git log --oneline --left-right main...origin/main`. Si solo hay cambios
   remotos y la carpeta está limpia, actualiza con `git merge --ff-only origin/main`.
3. Guarda cada mejora en un commit de `main`. Si hay varios trabajos en paralelo,
   parte de la misma `main` y vuelve a integrar cada trabajo en ella antes de
   iniciar otro que dependa de él.
4. Para revisar una rama pendiente, reemplaza `RAMA` por su nombre en
   `git log --oneline main..RAMA` y `git diff --stat main...RAMA`.
   Si toda la rama corresponde a la mejora, usa `git merge --no-ff RAMA` desde
   una `main` limpia. Si incluye versiones antiguas, identifica los commits que
   siguen vigentes y aplica solo esos con `git cherry-pick SHA`.
5. Revisa `git branch --no-merged main` y `git branch -r --no-merged main`.
   Una rama puede seguir figurando si se integró por partes. Revisa también
   `git status -sb` en las otras carpetas. Los archivos sin commit quedan allí.
6. Prueba los módulos afectados y ejecuta `npm run build`. Publicar `main` en
   GitHub inicia el despliegue automático.

Durante la transición, la antigua rama `codex/n2207-storefront` conserva su
propia copia del flujo. Evita subir cambios a esa rama. Para limitar también
las versiones antiguas del flujo, restringe el entorno `production` de GitHub
a la rama `main` al realizar la migración remota.

## Secretos de GitHub

Configura estos **Actions secrets** en el entorno `production`:

- `VPS_HOST`: IP o dominio del VPS.
- `VPS_USER`: usuario de despliegue (`root` solo mientras no exista un usuario
  de despliegue dedicado).
- `VPS_SSH_PRIVATE_KEY`: clave privada de una clave SSH exclusiva para GitHub
  Actions. Nunca uses ni subas la contraseña del VPS.
- `VPS_SSH_KNOWN_HOSTS`: entrada `known_hosts` para el host de `VPS_HOST`.
  Obtén la clave pública de `/etc/ssh/ssh_host_ed25519_key.pub` desde una
  sesión previamente autenticada en el VPS, comprueba su huella y antepone
  el host al tipo y a la clave pública. Si el servidor cambia de clave,
  verifica la nueva huella y actualiza este secreto antes de volver a desplegar.

Configura además estas **Actions variables** (los valores por defecto del
workflow ya coinciden con este VPS):

- `VPS_RELEASES_PATH=/home/IMPORTADORA-releases`
- `VPS_ENV_FILE=/home/IMPORTADORA/.env`
- `VPS_SHARED_UPLOADS_PATH=/home/IMPORTADORA-shared/uploads`

El VPS conserva el `.env` y las imágenes subidas fuera de cada release. `VPS_ENV_FILE` debe apuntar al archivo estable del VPS. La cantidad de versiones de reserva se fija ahora en la unidad de systemd. La variable `VPS_RELEASES_TO_KEEP` ya no controla la eliminación.

## Retención con restauración verificada

El despliegue conserva los directorios antiguos, incluso si falla la compilación, y se detiene si quedan menos de 8192 MiB antes de subir una versión. Tras un despliegue correcto pide a systemd una comprobación adicional. El temporizador `importadora-retention.timer` también revisa las versiones una hora después de cada ejecución. La instalación en el VPS es independiente de la publicación de la tienda.

La tarea admite únicamente las versiones automáticas `github-<sha de 40 caracteres>-<run>-<intento>`. Conserva los directorios activos de web, cola y ERP, el destino de ERP y al menos tres compilaciones completas adicionales si existen. Omite las compilaciones completas de menos de 30 minutos y las incompletas de menos de 24 horas. Procesa hasta cinco por ejecución. La opción manual `--legacy` también revisa compilaciones antiguas `github-<sha>` de más de 24 horas. De ellas solo archiva y retira los directorios de compilación seleccionados. Conserva el resto del proyecto y una reserva antigua completa.

Antes de retirar cada candidato comprueba los procesos y montajes, la respuesta de login y la capacidad disponible. Exige espacio para dos veces el tamaño lógico más 10 GiB de margen. Crea un archivo Borg cifrado, lo restaura en un directorio privado nuevo y compara datos y metadatos con rsync en modo de simulación. Si los datos, los procesos o la selección cambian, detiene la operación. Las copias verificadas se mantienen sin purga automática. Revisar el espacio periódicamente.

La base de datos, los mensajes y los archivos compartidos quedan fuera de esta tarea. El respaldo de la aplicación conserva los enlaces sin seguirlos. Volver a una versión del código no implica restaurar la base de datos ni sobrescribir los chats posteriores. Este respaldo local no protege ante pérdida del VPS. Una copia externa requiere tanto el repositorio cifrado como su clave custodiada por separado.

### Operación como administrador del VPS

La primera instalación requiere Python 3.12, Borg 1.x, rsync, OpenSSL, systemd y el mismo usuario root y entorno PM2 del despliegue. Revisar los archivos antes de instalar. El instalador rechaza sobrescribir unidades o scripts existentes.

```bash
bash scripts/install-release-retention.sh
systemctl status importadora-retention.timer
journalctl -u importadora-retention.service -n 40 --no-pager
python3 -I -B /usr/local/sbin/importadora-retention.py
```

La última orden solo simula. Para pausar nuevas ejecuciones, detener el temporizador y dejar terminar cualquier servicio en curso. El despliegue omite la petición adicional cuando el temporizador está inactivo.

```bash
systemctl disable --now importadora-retention.timer
systemctl is-active importadora-retention.service
```

### Recuperar una versión sin tocar la aplicación activa

Identificar el archivo `verified` del registro y comprobar que fue verificado. Puede haber archivos de ensayos o intentos incompletos. Usar una carpeta nueva en cada recuperación.

```bash
umask 077
export BORG_REPO=/home/IMPORTADORA-backups/versiones-v1/borg
export BORG_PASSCOMMAND='/bin/cat /root/.config/importadora-retention/passphrase'
borg list --short
read -r -p 'Archivo verificado que se recuperará > ' archive
test -n "$archive" || exit 1
dest=$(mktemp -d /home/IMPORTADORA-backups/recuperacion-XXXXXXXX) || exit 1
cd "$dest" || exit 1
borg extract "::${archive}" && pwd
```

Comprobar el identificador, los enlaces de archivos compartidos, el entorno y la compatibilidad de migraciones antes de planificar un cambio de versión. Para una versión antigua con respaldo parcial, se recuperan únicamente los componentes archivados. Mantener la clave y el contenido restaurado fuera de Git y de los directorios públicos.
