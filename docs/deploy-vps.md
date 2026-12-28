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
- `VPS_RELEASES_TO_KEEP=3`

El VPS conserva el `.env` y las imágenes subidas fuera de cada release.
`VPS_ENV_FILE` debe apuntar al archivo estable del VPS. La limpieza solo
considera releases de CI con el formato `github-<sha>-<run_id>-<intento>`.
