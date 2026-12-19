# Despliegue automático al VPS

El workflow `.github/workflows/deploy-vps.yml` se ejecuta cuando un cambio llega
a `main` o a la rama de despliegue activa `codex/n2207-storefront`: valida
pruebas y build, publica un release aislado y solo después reinicia el proceso
`importadora` de PM2.

## Secretos de GitHub

En el repositorio, crea estos **Actions secrets**:

- `VPS_HOST`: IP o dominio del VPS.
- `VPS_USER`: usuario de despliegue (`root` solo mientras no exista un usuario
  de despliegue dedicado).
- `VPS_SSH_PRIVATE_KEY`: clave privada de una clave SSH exclusiva para GitHub
  Actions. Nunca uses ni subas la contraseña del VPS.

Configura además estas **Actions variables** (los valores por defecto del
workflow ya coinciden con este VPS):

- `VPS_RELEASES_PATH=/home/IMPORTADORA-releases`
- `VPS_ENV_FILE=/home/IMPORTADORA/.env`
- `VPS_SHARED_UPLOADS_PATH=/home/IMPORTADORA-shared/uploads`
- `VPS_RELEASES_TO_KEEP=3`

El VPS conserva el `.env` y las imágenes subidas fuera de cada release. Solo
se eliminan releases anteriores creados por CI cuyo nombre comienza con
`github-`; los releases manuales nunca se tocan.
