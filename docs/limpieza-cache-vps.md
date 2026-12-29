# Limpieza semanal de cachés del VPS

El temporizador `importadora-cache-weekly.timer` se ejecuta los domingos a las 03:20 de Lima. Si el servidor estaba apagado, systemd puede recuperar la ejecución al arrancar. Si detecta una instalación o compilación, o la web o el ERP no responden, el servicio omite o interrumpe el trabajo. El siguiente intento programado es el domingo siguiente.

- En `/tmp/tsx-0` selecciona entradas de compilación de TSX de más de siete días con nombre y formato reconocidos.
- En `/root/.cache/ffmpeg-static-nodejs` conserva las tres descargas más recientes por contenido y solo retira duplicados de más de siete días. Compara el contenido mediante SHA-256 y verifica que los archivos no hayan cambiado.
- No incluye imágenes de Docker, volúmenes, publicaciones, datos de clientes, respaldos ni archivos compartidos. La [retención de versiones](deploy-vps.md) es independiente.

## Verificar sin eliminar archivos

Desde la raíz del proyecto, en Linux con Python 3.12, las pruebas usan archivos temporales. El programa sin argumentos presenta una simulación en el VPS. El servicio de systemd sí aplica la limpieza.

```bash
python3 -I -B scripts/test_weekly_cache.py
sudo /usr/bin/python3 -I -B /usr/local/sbin/importadora-cache-weekly.py
systemctl list-timers --all importadora-cache-weekly.timer
systemctl show importadora-cache-weekly.service -p Result -p ExecMainStartTimestamp -p ExecMainStatus
sudo journalctl -u importadora-cache-weekly.service -n 30 --no-pager
```

## Instalación inicial en otro VPS

La publicación de la tienda no reemplaza las unidades instaladas del sistema. Usar una sesión administrativa y la raíz de una versión verificada. Requiere systemd, Python 3.12, curl, la web local en el puerto 4000 y el servicio `importadora-erp.service`. Si algún destino existe, comparar los archivos y conservar una copia antes de cualquier actualización.

```bash
(
  set -eu
  test "$(id -u)" = 0
  name=importadora-cache-weekly
  for f in /usr/local/sbin/$name.py /etc/systemd/system/$name.service /etc/systemd/system/$name.timer
  do
    test ! -e "$f" && test ! -L "$f" || exit 1
  done
  python3 -I -B scripts/test_weekly_cache.py
  systemd-analyze verify scripts/$name.service scripts/$name.timer
  install -m 0750 scripts/$name.py /usr/local/sbin/
  install -m 0644 scripts/$name.service scripts/$name.timer /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now "$name.timer"
  systemctl is-active "$name.timer"
)
```

Para pausar futuras ejecuciones, usar `sudo systemctl disable --now importadora-cache-weekly.timer`. Para reactivarlas, usar `sudo systemctl enable --now importadora-cache-weekly.timer`. No se requiere reiniciar la web.
