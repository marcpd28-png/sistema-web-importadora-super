# Messenger para cuatro asesoras

Verificación del 19 de diciembre de 2026 en la web de Importadora Super. Todas las horas de este informe corresponden a Lima. Se conservó la versión web `cd033849d`, con compilación `9pCYxtSdkYeXkexoOaO8e`.

## Qué se corrigió

- El 18 de diciembre a las 17:00, el sistema terminó el proceso de avisos por falta de memoria dentro de su contenedor. El contenedor seguía activo, pero rechazaba la conexión. Se subió el límite de memoria de 512 MiB a 1 GiB y el límite combinado de memoria e intercambio a 1536 MiB. Se reinició únicamente ese servicio de ChatbotX.
- Se vinculó la cuarta cuenta comercial con un miembro de tipo agente en el mismo equipo de atención. La cuenta recibe avisos en el navegador y conserva el filtro de conversaciones asignadas. La operación incluyó la actualización de los contadores de uso, con un ensayo revertido antes de confirmar. Se comprobó la membresía de las cuatro cuentas con la API de ChatbotX.
- La configuración privada de la versión activa y la plantilla de publicación indicada por `VPS_ENV_FILE` contienen los cuatro vínculos. Una instancia temporal atendió la web durante el reinicio de la aplicación. Se restauró y comprobó la configuración original de Nginx y se detuvo la instancia temporal.
- PostgreSQL de ChatbotX ahora puede usar hasta dos núcleos en los picos de trabajo. Se aplicó el cambio sin reiniciar la base de datos. Los dos límites de recursos quedaron guardados en `/opt/chatbotx/compose.yaml`.

## Comparación de historiales

Cada ronda usó 16 conversaciones recientes, cuatro de cada asesora. Se leyó la primera página de cada una por separado y en grupos simultáneos de cuatro, alternando el orden. Los tiempos incluyen la comprobación de asignación antes y después de leer el historial, el acceso a ChatbotX y la preparación de la respuesta. Los chats concretos y la actividad del servidor pueden cambiar entre rondas.

| Hora | Estado | Promedio individual | Promedio simultáneo por chat | Máximo simultáneo |
| --- | --- | ---: | ---: | ---: |
| 11:50 | Diagnóstico inicial | 130 ms | 431 ms | 688 ms |
| 11:58 | Avisos recuperados, un núcleo | 122 ms | 403 ms | 630 ms |
| 11:59 | Dos núcleos | 87 ms | 172 ms | 231 ms |
| 12:03 | Cuatro cuentas habilitadas y dos núcleos | 111 ms | 285 ms | 415 ms |

Las 128 lecturas terminaron correctamente. Los [tiempos por consulta](tiempos.csv) omiten nombres, identificadores y contenido de chats. Las pruebas del servidor excluyen la conexión de la oficina, la descarga de imágenes y el tiempo de dibujar el chat en pantalla.

## Verificación en producción

A las 12:01 se abrieron cuatro conexiones simultáneas mediante el dominio público, desde el servidor. Las cuatro se conectaron en 233 a 241 ms. Una señal técnica vacía para cada cuenta llegó en 227 a 235 ms. Las cuatro lecturas autorizadas terminaron en 297 a 322 ms. Se comprobaron las asignaciones de todos los elementos de las cuatro listas. Los cuatro intentos de leer un historial asignado a otra cuenta obtuvieron 404. El acceso anónimo y el acceso de una asesora al flujo administrativo obtuvieron 403. No se enviaron mensajes a clientes ni se modificaron asignaciones para probar.

## Operación y recuperación

El temporizador `importadora-realtime-check.timer` ejecuta la [comprobación](importadora-realtime-check.py) cada minuto. Requiere que Docker marque el servicio como no saludable con al menos cuatro fallos consecutivos, que el puerto interno rechace la conexión y que el contenedor siga siendo el mismo y esté en ejecución. Permite como máximo un intento automático por hora. Respeta las paradas manuales. El reinicio automático se probó mediante simulaciones en [test_recovery.py](test_recovery.py). Se comprobó la ejecución periódica sobre el servicio sano.

Estos comandos muestran el estado y el historial en el servidor.

```sh
systemctl list-timers importadora-realtime-check.timer
journalctl -u importadora-realtime-check.service --since today
docker inspect --format '{{.Name}} {{.State.Health.Status}}' chatbotx-realtime chatbotx-postgres
```

Para suspender la recuperación se puede usar `systemctl disable --now importadora-realtime-check.timer`. Los respaldos privados del servidor se conservan en `/home/IMPORTADORA-backups/asesoras-20261219T165415Z`. Si hubiera que revertir un ajuste, comparar primero la configuración actual y restaurar solo el valor afectado para preservar cambios posteriores. Los respaldos contienen datos privados y deben permanecer en el servidor.
