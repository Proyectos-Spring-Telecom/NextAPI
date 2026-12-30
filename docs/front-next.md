# Guía para el frontend de Next (Angular `/next/`)

**Para:** equipo del frontend de Next
**Fuente:** NextAPI (`dev-isra`) y el gateway SpringTrackCam (dashcams Hikvision AE-DI5052-G40PRO)
**Actualizado:** 11/11/2026

Lista de lo que el front debe cambiar o agregar, en orden de número. La App de instaladores tiene su propia guía: [app-instaladores.md](app-instaladores.md).

- **§1–§9** son del gateway de cámaras (SpringTrackCam, `https://springtelecom.mx/trackcam`), no de NextAPI.
- **§10–§16** son de NextAPI (`/api/...`, mismo JWT de siempre).

El análisis de §1–§9 se hizo sobre el bundle desplegado en `springfieldDev:/var/www/html/next/` (build del 15/10/2026). Los nombres de funciones (`toWsBase`, `toFetchableMediaUrl`, `pollMediaReady`) son los que se ven en el JS minificado.

## Resumen

| # | Cambio | Urgencia | ¿Rompe hoy? |
|---|---|---|---|
| 1 | Nueva URL base del gateway | Media | No: la anterior sigue funcionando |
| 2 | En vivo: no forzar `streamType: 0` | **Alta**: consumo de SIM | No |
| 3 | En vivo: corte a los 60 s y fin de sesión (`ended` / 4410) | **Alta** | Sí: sin esto la pantalla se queda congelada |
| 4 | En vivo: cierre 10 s después de cerrar la pestaña | Media | No |
| 9 | En vivo H.265: rearmar el decoder con el evento `codec` y **detectar el keyframe con la regla de H.265** | **Alta** | Sí: con H.265 sale negro con `Frames: 0` (visto otra vez el 06/11) |
| 25 | Socket.IO detrás de `/nextAPI`: namespace `/monitoreo`, `path` `/nextAPI/socket.io` | **Alta** | Sí: `Invalid namespace`, el mapa no recibe posiciones (sigue el 06/11) |
| 26 | Cambios del 06/11: reportes sin cliente, hora de los seguimientos, pánico del panel en Consola (`consola:incidente`) | **Alta** | No |
| 27 | Alertas sin ubicación (06/11): SOS de reloj o alarma de cámara sin GPS abren incidente sin posición | **Alta** | No |
| 28 | Tiempo detenido (se reinicia al llegar a otro punto o al apagar el motor) y alertas repetidas agrupadas en 60 s | Media: informativo | No |
| 29 | Relojes (07/11): ubicación por torre cuando la antena no es conocida (menos huecos) y GPS al salir o llegar | Baja: informativo | No |
| 30 | Teléfonos con la app de rastreo 3.0 (08/11): `fuentePosicion = 4`, código de alta de la app y comandos | Media: antes del piloto | No |
| 31 | Alertas de IA de la TrackCam (ADAS/DSM): flujo, qué hace cada una y su configuración (11/11) | Media | No, pero los interruptores de IA de `TrackcamConfig` no cambian la cámara |
| 32 | Inmueble y ubicación en incidentes de panel; Socket.IO para Consola (cualquier incidente y cierre), Validaciones y Órdenes (13/11) | **Alta** | No |
| 5 | Clips de máximo 15 s | Baja | No |
| 6 | URLs de fotos y videos nuevas | Baja | No |
| 7 | Mostrar el motivo de las fotos (`trigger`) | Opcional | No |
| 8 | Endpoints nuevos (consumo de SIM y parámetros de la cámara) | Opcional | No |
| 10 | Pantalla de equipos que transmiten sin alta | **Alta** | No |
| 11 | Órdenes de servicio en el detalle de la instalación | Media | No |
| 12 | Alta y configuración de relojes (tipo RELOJ) | **Alta**: entrega del 30/10 | No |
| 13 | Catálogo de eventos (1–71): nombres corregidos y cómo tratar cada uno | **Alta** | No: cambia el texto de `nombreEvento` |
| 14 | Finalizar incidentes ("Finalizar reporte") | **Alta**: sin esto las alertas repetidas solo se agregan como seguimiento | Sí: un incidente nunca se cierra |
| 15 | Relojes: ubicación aproximada (sin GPS) | **Alta** | No |
| 17 | Alcance: 404 fuera de alcance, roles 7/9 solo lo asignado, `idPadre` solo administración, sin estatus 2 a mano | **Alta** | Sí: pantallas que esperaban ver de más |
| 16 | Órdenes de servicio etapa 2: códigos por dictar, autorizaciones, programar, motivos; etiqueta ICCID y Reasignar; remediación (409, notas internas, reiniciar códigos, permisos de compartir) | **Alta**: sin la pantalla de códigos no se cierran los mantenimientos programados | No: las órdenes de la app actual siguen igual |

---

## 1. Nueva URL base del gateway

En el environment de producción (`chunk-BOFSYH63.js` en el build actual):

```diff
- springTrackCamGatewayUrl: "https://spcode.ddns.net/api-springtrackcam"
+ springTrackCamGatewayUrl: "https://springtelecom.mx/trackcam"
```

- El WebSocket se ajusta solo, porque `toWsBase()` ya cambia `https` por `wss`:
  `wss://springtelecom.mx/trackcam/gateway/intercom/ws?terminalId=…&token=…`
- Al quedar en el mismo dominio que la app, no hay CORS entre orígenes ni dependencia del DDNS `spcode.ddns.net`.
- `spcode.ddns.net/api-springtrackcam` **sigue funcionando** mientras dura la migración.
- **06/11/2026:** NextAPI ya llama al gateway, al webhook y a BehaviorIQ por `springtelecom.mx`. Solo falta este cambio del environment del front.
- Swagger: `https://springtelecom.mx/trackcam/docs`.

**Ojo:** `springTrackCamDefaultImei: "8664960749891928"` está fijo en el environment de producción. Si es un valor de pruebas, quitarlo.

## 2. En vivo: no forzar `streamType: 0`

Hoy el modal "En Vivo" (`chunk-QTWTVIB7.js`) manda `streamType: e.streamType ?? 0`, y nadie le pasa `streamType`. Resultado: **siempre pide el flujo principal**.

El gateway usa por defecto el **sub-stream** (`streamType: 1`), que gasta de 3 a 5 veces menos datos de la SIM. El front lo anula.

```diff
- if (mode === 'video' || mode === 'av') body.streamType = e.streamType ?? 0;
+ if (e.streamType != null) body.streamType = e.streamType;   // sin valor → el gateway usa sub-stream
```

Si se quiere ofrecer "alta calidad", que sea un botón explícito que mande `streamType: 0`.

## 3. En vivo: corte a los 60 s y fin de sesión

Política de flota: **cada sesión en vivo dura máximo 60 s.**

**Respuesta de `POST /gateway/video/start`** (202): trae `maxDurationSeconds: 60`. Usarlo para una cuenta regresiva.

**Cuando la sesión termina**, por la causa que sea, el WebSocket recibe este mensaje JSON y **se cierra con código 4410**:

```json
{ "type": "ended", "reason": "max_duration", "terminalId": "007775005494", "at": "2026-10-25T23:59:00.000Z" }
```

| `reason` | Causa |
|---|---|
| `stopped` | Se llamó `POST /gateway/video/stop` |
| `max_duration` | Se cumplieron los 60 s |
| `no_viewers` | Pasaron 10 s sin ningún navegador conectado |
| `idle` | La cámara dejó de mandar cuadros 5 min |

**Qué hacer en el front:**
- Al recibir `type: "ended"` o un cierre **4410**: pasar a la fase "Sesión finalizada", soltar el `VideoDecoder` y el micrófono, y mostrar un botón **"Ver de nuevo"** que haga otro `POST /gateway/video/start` y vuelva a abrir el WS.
- Con `reason: "max_duration"` conviene decirlo claro, por ejemplo: "La transmisión se cierra cada 60 s para cuidar el consumo de datos".
- Mantener un watchdog propio de "sin cuadros" como respaldo, por si se pierde la red.

**Códigos de cierre del WS:**

| Código | Causa | Qué hacer |
|---|---|---|
| 4401 | Token inválido o sin `terminalId` | Volver a iniciar sesión |
| 4409 | No hay sesión en vivo | Llamar `video/start` **antes** de abrir el WS |
| **4410** | **Sesión finalizada** (nuevo) | Mostrar "finalizado" y ofrecer "Ver de nuevo" |

## 4. En vivo: cierre al quedarse sin visores

Si el último navegador cierra el WS (pestaña cerrada, recarga, red caída), el gateway **detiene la cámara a los 10 s**. Antes la cámara seguía transmitiendo y consumiendo datos sin que nadie la viera.

- Una **recarga rápida** (menos de 10 s) reconecta sin problema.
- Después de 10 s, el WS recibe **4409**. El front debe hacer `video/start` de nuevo en lugar de solo mostrar un error.

## 5. Clips de máximo 15 s

- El gateway graba **máximo 15 s**. Si llega `durationSeconds` entre 16 y 30, lo recorta a 15; más de 30 da 400.
- La respuesta trae la duración real en `durationSeconds`.
- El front ya usa 15 por defecto. **Quitar del selector cualquier opción mayor a 15.**
- Recordatorio: las capturas se piden a **NextAPI** (`POST /monitoreo/{idInstalacion}/video`), no directo al gateway.

## 6. URLs de fotos y videos

Las nuevas tienen esta forma:

```
https://springtelecom.mx/trackcam/data/trackcam/{AAAAMM}/{terminalId}/{uuid}.jpg|.mp4
```

- Al ser del mismo origen que la app, el `fetch` funciona sin CORS.
- Las históricas ya están en `springtelecom.mx` (`/trackcam/data/...` y `/legado/data/...`); desde el 30/11/2026 ninguna liga de Fotos/Videos usa `spcode`.
- `toFetchableMediaUrl()` hoy solo reconoce `/registros/...` de `spcode`. Conviene que reconozca también `/trackcam/data/`.
- Los MP4 aceptan pedidos por rango (`Range`), así que el reproductor puede adelantar.

## 7. Motivo de las fotos (`trigger`)

Cada foto ahora viaja con su motivo:

| `trigger` | Origen |
|---|---|
| `scheduled` | Foto periódica: cada 10 min con ignición, cada 2 h sin ignición |
| `panic` | Botón de pánico |
| `alarm` | Falla o antena GNSS, colisión, volcadura o sobrecupo de pasajeros |
| `manual` | Pedida desde la plataforma |

Para la galería sirve filtrar o resaltar las de `panic` y `alarm`. **Depende de que NextAPI lo guarde y lo exponga**; hoy solo queda en `TelemetryIngestLog.PayloadJson`.

## 8. Endpoints nuevos del gateway (opcionales)

Todos requieren el mismo JWT.

| Endpoint | Para qué |
|---|---|
| `GET /gateway/sim-usage?terminalId=\|imei=&from=&to=&groupBy=day\|hour` | Consumo de datos de la SIM por cámara: totales, por tipo (fotos, video, en vivo, señalización) y proyección a 30 días. Sin `terminalId`, devuelve toda la flota |
| `GET /gateway/config/params?terminalId=\|imei=[&cached=true]` | Parámetros que tiene programados la cámara (heartbeat, intervalos, servidor…). `cached=true` no consulta a la cámara |

## 9. Video H.264 / H.265 (actualizado 03/11/2026)

El en vivo puede llegar en **H.264 o H.265** según la cámara y el stream; no se decide desde Next. Hoy la 007775005494 manda **H.265 en el sub-stream** (calidad "Normal"), y H.265 es además el que menos datos gasta. Se queda así: **el front debe ver los dos**.

**Lo que falla hoy** (bundle del 03/11, consola: `attach family=h264 (declarado=h264)` y luego `codec {videoCodec: 'h265'}`, `Frames: 0`):
- el bridge se arma con `ready.videoCodec`, que llegaba `null` → `resolveFamily` cae en H.264;
- al llegar el evento `codec` con `h265`, el componente solo actualiza `this.videoCodec` (la etiqueta) y **no rearma el bridge**: los NAL H.265 (`00 00 00 01 40 01…`) nunca se decodifican.

**Qué hacer:**
1. **`ready.videoCodec`**: desde el 03/11 el gateway manda el códec de esta sesión o, si aún no llega video, el de la sesión anterior de esa cámara, canal y stream (también en `videoCodecEsperado` de `POST /gateway/video/start` y en `intercom.videoCodecEsperado` de `GET /gateway/video/status`). Armar el bridge con eso. Si viene `null` (primera sesión tras reiniciar el gateway), **no asumir H.264**: esperar el evento `codec` antes del `attach`.
2. **Evento `codec`**: si su `videoCodec` es distinto de la familia armada, **cerrar el decoder, volver a hacer `attach` con la nueva familia y esperar el siguiente keyframe** (en H.265, el AU que trae VPS/SPS/PPS: tipos NAL 32/33/34). Los `0x02` que lleguen mientras tanto se descartan.
3. Cadenas WebCodecs: H.264 `avc1.*` (ya están); H.265 `hev1.1.6.L120.B0` / `hvc1.1.6.L120.B0` (ya están en `probeCodecString`).
4. Si `VideoDecoder.isConfigSupported` dice que no a H.265: mostrar "Este equipo no puede reproducir el video de esta cámara (H.265). Usa Chrome o Edge en un equipo con aceleración de video" en lugar del recuadro negro.
5. No cambiar a calidad "Alta" (stream principal) para esquivar H.265: gasta 3–5 veces más datos.

**Lo que sigue fallando (bundle del 06/11):** el rearme ya funciona (`attach family=h265`, `configure ok codec=hev1.1.6.L120.B0`, primer `0x02` con `00 00 00 01 40 01`), pero el modal se queda en `Frames: 0` aunque el gateway entrega un I-frame completo por segundo. En `video-bridge`, el separador de NAL (`P3`) usa la regla de H.264 también para H.265 (`tipo = b & 0x1f`, solo acepta 1–9) y `push()` busca el keyframe como NAL tipo 5. En H.265 el tipo es `(b >> 1) & 0x3f`, así que ningún AU cuenta como keyframe y `decodeAu` descarta todo: nunca se llama a `decode()` y no sale ningún error.

6. **Separar y clasificar los NAL según `family`:**
   - H.264: `tipo = b & 0x1f`; keyframe = IDR (5); SPS/PPS = 7/8.
   - H.265: `tipo = (b >> 1) & 0x3f`; keyframe = IRAP (16–21, la cámara manda 19/20); VPS/SPS/PPS = 32/33/34. El AU se manda completo en Annex-B (con VPS/SPS/PPS), sin `description`.
   - Código de referencia: repo springTrackCam, `docs/consumo-live-angular.md` §6 (`nalTypes` / `isKeyAu`).

**Prueba:** cámara 007775005494, canal 1, modo Video, calidad Normal → consola con `codec {videoCodec: 'h265'}`, `attach family=h265` y `Frames` subiendo. Guía técnica completa: repo springTrackCam, `docs/consumo-live-angular.md`.

## 10. Pantalla de equipos que transmiten sin alta

Los sockets de TrackGas, Panel, FA100S y S18 aceptan cualquier equipo; NextAPI decide qué se muestra. Lo que llega de un equipo que no está dado de alta en Next (o sin IMEI) queda en la tabla `TelemetryHuerfanos`, y esta pantalla es el único lugar donde se ve. Suele ser un IMEI o número de serie mal capturado.

**API de NextAPI** (JWT; solo roles 1–3):

| Endpoint | Uso |
|---|---|
| `GET /api/telemetria/huerfanos/:page/:limit?protocolo=jt808\|jimi\|axpro&horas=N` | Lista paginada, más recientes primero. `horas` = solo los vistos en las últimas N horas |
| `DELETE /api/telemetria/huerfanos/:id` | Descartar. Si el equipo sigue transmitiendo sin alta, vuelve a aparecer |

Cada fila trae: `id`, `protocol`, `deviceId`, `motivo` (`no_registrado` \| `sin_imei`), `primeraVez`, `ultimaVez`, `mensajes`, `ultimoRoutingKey`, `ultimaLat`, `ultimaLng`. La respuesta usa el formato habitual `{ data, paginated }`.

**Pantalla sugerida:**
- Tabla con sistema (`jt808` = TrackCam, `jimi` = TrackGas, `axpro` = Panel), identificador, motivo, primera y última vez, mensajes y un enlace al mapa si trae posición.
- Botón **Dar de alta** que abre el alta de dispositivo (o de panel, para `axpro`) con el identificador ya capturado. Al darlo de alta deja de actualizarse (`ultimaVez` se queda fija).
- Botón **Descartar** (`DELETE`).
- Un contador en el menú con los vistos en las últimas 24 h (`horas=24`, `limit=1` y leer `paginated.total`).

Disponible cuando se despliegue la rama `dev-isra` de NextAPI.

## 11. Órdenes de servicio en el detalle de la instalación

NextAPI ya guarda cada visita del técnico como orden de servicio (contrato en [contratos.md](contratos.md) §14.1). La app de campo las captura; en el front web solo se consultan:

- **Historial de la unidad:** `GET /ordenes-servicio/paginado/:page/:limit?idProducto=<vehículo>`. Usar `idProducto` y no `idInstalacion`, porque un cambio de equipo o de SIM crea una instalación con Id nuevo.
- **Detalle:** `GET /ordenes-servicio/:id` trae folio, tipo, técnico, monitorista, fecha y lugar, respuestas sí/no por sección, y fotos y firmas con URL firmada (vence a los 5 min; volver a pedir el detalle para renovarla). Para la sección "Vehículo e instalación" usar `instalacion`, `instalacionResultado` (`{ tipoEquipo, dispositivo, sim }` en texto), `dispositivoNuevo`, `simNuevo`, `fotosVehiculo` y `documentosVehiculo` (`{ clave, nombre, url }`, solo las registradas) en vez de los ids (`docs/ordenes-servicio.md` §detalle).
- **Textos de las opciones:** `GET /ordenes-servicio/catalogo` (no escribirlos en el front).
- **Sugerido:** en el histórico de la instalación, junto a cada cambio de equipo, de SIM o baja, un enlace a su orden (`idHistoricoInstalacion` de la orden = Id del histórico).
- Roles que leen: 1–5 y 8.

## 12. Alta y configuración de relojes (tipo RELOJ)

NextAPI `dev-isra` `4881af4`. El reloj FA100S ya no se da de alta como Rastreador: tiene tipo propio (`RELOJ INTELIGENTE`, Id 7, ya en el catálogo), como Trackcam y Panel. Marca y modelo, de la categoría `CatProductos` 6 "Reloj Inteligente".

**Pantalla de alta/edición**, con `POST /dispositivos/relojes` y `PATCH /dispositivos/relojes/:id` (lista: `GET /dispositivos/relojes/:page/:limit`; detalle: `GET /dispositivos/relojes/:id`):

| Campo | Captura |
|---|---|
| Cliente, marca, modelo, económico | Igual que cualquier dispositivo |
| `numeroSerie` | "ID del reloj": 10 dígitos (viene en la caja o en la app del reloj) o el IMEI |
| `imei` | **Obligatorio**, 15 dígitos. Sin él no llega la telemetría |
| `intervaloReporteSegundos` | "Reporte en movimiento", por defecto 5 min, mínimo 1 min |
| `intervaloGpsSegundos` | "Ubicación GPS cada", por defecto 10 min; opción "Solo en alertas" = 0. Avisar en pantalla que un intervalo menor gasta más batería |
| `deteccionCaida` | Interruptor, por defecto activo |
| `llamadaPorCaida` | Interruptor "Llamar al detectar caída", por defecto activo |
| `sensibilidadCaida` | Deslizador 1–6 con leyenda "más sensible ↔ menos sensible" (1 = más sensible), por defecto 3 |

**Otros cambios:**
- Al editar un reloj instalado, lo que cambió de reporte, caída y sensibilidad se le manda al reloj. Mostrar el `message` de la respuesta: si `data.enviadoAlReloj` es `false` (sin instalación activa), avisar que quedó guardado pero no se mandó.
- El alta genérica `POST /dispositivos` rechaza el tipo RELOJ: el selector de tipo debe llevar a esta pantalla, igual que Trackcam.
- En la instalación, el reloj se asigna a un producto de tipo **Persona**, no a un vehículo.
- Eventos nuevos en el historial y en las alertas: 35 Caída, 36 Pulsera retirada, 37 Ritmo cardiaco anormal (SOS usa el 5 y batería baja el 3). La caída y el SOS abren **cada uno su incidente** (NextAPI `bea60d3`): la descripción dice "Alerta automática: Caída" o "Alerta automática: Help Me", y uno abierto no bloquea al otro. El front debe mostrarlos distintos (icono y texto); conviene rotular el 5 como "Botón de emergencia (SOS)" en relojes. Si llega la misma alerta con su incidente aún abierto, no se abre otro: NextAPI (`6668562`) la agrega como **seguimiento** con `medio = "Alerta automática"` y `idUsuario = null` ("Nueva alerta: Caída · ubicación … · posición …"). El front debe destacar esos seguimientos (no son de un usuario) y avisar al monitorista cuando llegue uno nuevo a un incidente que ya está viendo.
- La ubicación del reloj puede tener minutos de antigüedad (GPS cada 10 min, nada bajo techo). Mostrar la hora de la última posición junto al punto.
- Hoy la configuración se guarda, pero el reloj todavía no la recibe desde Next; usa los valores del servidor (reporte 5 min, GPS 10 min). Se avisará cuando se aplique.

## 13. Catálogo de eventos y cómo tratarlos

**Qué cambió (NextAPI `2ec992b`):** `nombreEvento` (consola de transmisiones e histórico de monitoreo) salía de un catálogo desfasado. Ahora sigue la tabla `CatEventos` de MySQL. Antes una puerta aparecía como "Geocerca" y "sin cinturón" como "Sin conductor". Si el front tenía nombres propios por Id, debe tomarlos de esta tabla.

**Ampliado (28/10/2026, NextAPI `aa0c101` / springTrackCam `398cbb4`):** el catálogo tiene ahora todos los códigos conocidos (1–71). La referencia completa, con lo que manda cada equipo, está en [catalogo-eventos.md](catalogo-eventos.md); esta tabla es copia.

Tratamiento (propuesta para validar con monitoreo):
- **Urgente:** abre incidente, suena y el monitorista debe atenderlo y finalizarlo (§14).
- **Aviso:** se resalta en la lista y en el mapa, sin sonido, y se agrupa por equipo.
- **Aviso técnico:** falla del equipo; para soporte, no para el monitorista.
- **Informativo:** solo historial y recorrido.

| Id | Evento | Equipos | Estado | ¿Abre incidente? | Tratamiento |
|---|---|---|---|---|---|
| 1 | Ignición On | AVL legacy, TrackGas, Cámara | 0/1 | No | Informativo |
| 2 | Ignición Off | AVL legacy, TrackGas, Cámara | 0/1 | No | Informativo |
| 3 | Batería baja | TrackGas, Cámara, Reloj, S18 | 9 | Sí (por estado) | Aviso |
| 4 | Alarma de energía (corte o desconexión) | TrackGas, Cámara, S18 | 10 (S18: 0/1) | Sí (por estado) | **Urgente** |
| 5 | Help Me (pánico / SOS) | AVL legacy, TrackGas, Cámara, Reloj, S18 | 2 | **Sí, propio** | **Urgente** |
| 6 | Exceso de velocidad | AVL legacy, TrackGas, Cámara, S18 | 7 | No | Aviso |
| 7 | Movimiento / reporte normal | TrackGas, Reloj, S18 | 0/1 | No | Informativo |
| 8 | Puerta | TrackGas | 0/1 | No | Aviso |
| 9 | Transmisión | AVL legacy, TrackGas, Cámara | 0/1 | No | Informativo |
| 10 | Cámara (foto) | Cámara | 0/1 | No | Informativo |
| 11 | Distancia | — | 0/1 | No | Informativo |
| 12 | ADAS Colisión frontal | Cámara | 0/1 | No | Aviso |
| 13 | ADAS Salida de carril | Cámara | 0/1 | No | Aviso |
| 14 | ADAS Distancia insuficiente | Cámara | 0/1 | No | Aviso |
| 15 | ADAS Colisión peatón | Cámara | 0/1 | No | Aviso |
| 16 | ADAS Cambios carril frecuentes | Cámara | 0/1 | No | Aviso |
| 17 | ADAS Obstáculo | Cámara | 0/1 | No | Aviso |
| 18 | ADAS Fallo sistema | Cámara | 0/1 | No | Aviso técnico |
| 19 | ADAS Reconocimiento señal | Cámara | 0/1 | No | Informativo |
| 20 | Sobrecupo | Cámara | 3 | **Sí, propio** | **Urgente** |
| 21 | DSM Fatiga | Cámara | 13 | No | Aviso |
| 22 | DSM Uso celular | Cámara | 13 | No | Aviso |
| 23 | DSM Fumar | Cámara | 13 | No | Aviso |
| 24 | DSM Distracción | Cámara | 0/1 | No | Aviso |
| 25 | DSM Conductor ausente | Cámara | 0/1 | No | Aviso |
| 26 | DSM Sin cinturón | Cámara | 0/1 | No | Aviso |
| 27 | DSM Cámara obstruida | Cámara | 0/1 | No | Aviso técnico |
| 28 | DSM Cambio conductor | Cámara | 0/1 | No | Informativo |
| 29 | Conducción anormal (genérico) | Cámara | 0/1 | No | Aviso |
| 30 | Conducción brusca (genérico) | Cámara | 0/1 | No | Aviso |
| 31 | Video señal enmascarada | Cámara | 0/1 | No | Aviso técnico |
| 32 | Colisión (acelerómetro) | Cámara | 2 | **Sí, propio** | **Urgente** |
| 33 | Volcadura | Cámara | 2 | **Sí, propio** | **Urgente** |
| 34 | Falla del módulo GNSS | Cámara | 3 | **Sí, propio** | **Urgente** |
| 35 | Caída | Reloj, S18 | 2 | **Sí, propio** | **Urgente** |
| 36 | Pulsera retirada | Reloj | 0/1 | No | Aviso |
| 37 | Ritmo cardiaco anormal | Reloj | 2 | **Sí, propio** | **Urgente** |
| 38 | Carga de combustible | TrackGas (sin detección aún) | 0/1 | No | Informativo |
| 39 | Descarga de combustible (posible robo) | TrackGas (sin detección aún), Cámara (bit 25) | 0/1 | No | Aviso |
| 40 | Antena GNSS desconectada | Cámara | 3 | **Sí, propio** | **Urgente** |
| 41 | Antena GNSS en cortocircuito | Cámara | 3 | **Sí, propio** | **Urgente** |
| 42 | Advertencia de peligro | Cámara | 0/1 | No | Aviso |
| 43 | Falla de pantalla | Cámara | 0/1 | No | Aviso técnico |
| 44 | Falla del módulo de voz | Cámara | 0/1 | No | Aviso técnico |
| 45 | Falla de cámara | Cámara | 0/1 | No | Aviso técnico |
| 46 | Falla del lector de tarjeta IC | Cámara | 0/1 | No | Aviso técnico |
| 47 | Video pérdida de señal | Cámara | 0/1 | No | Aviso técnico |
| 48 | Video falla de almacenamiento | Cámara | 0/1 | No | Aviso técnico |
| 49 | Video falla de dispositivo | Cámara | 0/1 | No | Aviso técnico |
| 50 | Video memoria de alarmas llena | Cámara | 0/1 | No | Aviso técnico |
| 51 | Aceleración brusca | Cámara | 0/1 | No | Aviso |
| 52 | Frenado brusco | Cámara | 0/1 | No | Aviso |
| 53 | Giro brusco | Cámara | 0/1 | No | Aviso |
| 54 | Ralentí prolongado | Cámara | 0/1 | No | Informativo |
| 55 | Apagado anormal del motor | Cámara | 0/1 | No | Aviso |
| 56 | Punto muerto en marcha | Cámara | 0/1 | No | Aviso |
| 57 | Sobrerrevolución del motor | Cámara | 0/1 | No | Aviso |
| 58 | DSM Sin cubrebocas | Cámara | 0/1 | No | Informativo |
| 59 | DSM Captura facial | Cámara | 0/1 | No | Informativo |
| 60 | DSM Bloqueo infrarrojo (gafas) | Cámara | 0/1 | No | Aviso |
| 61 | Tiempo de conducción excedido | Cámara | 0/1 | No | Aviso |
| 62 | Tiempo de estacionamiento excedido | Cámara | 0/1 | No | Informativo |
| 63 | Entrada o salida de área | Cámara | 0/1 | No | Informativo |
| 64 | Entrada o salida de ruta | Cámara | 0/1 | No | Informativo |
| 65 | Tiempo de tramo fuera de rango | Cámara | 0/1 | No | Informativo |
| 66 | Desvío de ruta | Cámara | 0/1 | No | Aviso |
| 67 | Falla del sensor de velocidad | Cámara | 0/1 | No | Aviso técnico |
| 68 | Robo de vehículo | Cámara | 2 | **Sí, propio** | **Urgente** |
| 69 | Encendido ilegal | Cámara | 2 | **Sí, propio** | **Urgente** |
| 70 | Desplazamiento ilegal | Cámara | 2 | **Sí, propio** | **Urgente** |
| 71 | Apertura ilegal de puerta | Cámara | 0/1 | No | Aviso |

Reglas generales:
- **Un Id desconocido** (sin nombre en el catálogo) se muestra como "Evento <Id>" y se trata como aviso. Nunca se oculta.
- **Avisos repetidos:** el mismo aviso del mismo equipo en menos de 1 minuto es un solo episodio (el gateway de TrackCam ya agrupa las alarmas en 60 s).
- **Posición sin GPS** (`GPS = 0`, sobre todo relojes): el punto puede ser una ubicación aproximada por WiFi o antena (§15) o la última ubicación conocida. Mostrar "última ubicación hace X min" y no presentarla como actual. Si es una alerta urgente, avisar al monitorista que la ubicación puede llegar después; el reloj manda una actualización en cuanto fija.
- **Paneles AX PRO:** no usan este catálogo. Cada evento trae `codigoSia`, `severidad` (3 urgente, 2 aviso, 1 informativo) y `esRestauracion`. Una restauración (por ejemplo `PR` tras `PA`, `AR` tras `AT`) cierra el evento abierto de la misma zona. El armado y desarmado (`CL`, `NL`, `OP`) y las pruebas periódicas (`RP`) son informativos.
- **Estado 13** (fatiga, celular, fumar de la cámara) no es alerta de consola: mostrarlo como aviso, sin incidente.
- **Cámara:** abren incidente las alertas que disparan la ráfaga de fotos (pánico, colisión, volcadura, GNSS y sobrecupo) más robo, encendido ilegal y desplazamiento ilegal, cada una con su incidente.

## 14. Finalizar incidentes

Los incidentes automáticos (SOS, caída, alertas de vehículo) **solo se cierran desde el front**; NextAPI no los cierra solo. Mientras un incidente esté abierto, la misma alerta del mismo equipo no abre otro: se agrega como seguimiento `medio = "Alerta automática"` (§12). Sin el botón de cierre, cada equipo queda con un incidente abierto para siempre por tipo de alerta.

| Acción | Endpoint | Body |
|---|---|---|
| **Finalizar reporte** (recomendado) | `PATCH /api/incidentes/:id/finalizar` | `{ "descripcion"?, "resultado"?, "conclusion"? }`, todos opcionales (máx. 1000 / 500 / 1000). `resultado` y `conclusion` quedan como seguimientos "Resultado final" y "Cierre". Si ya está cerrado → 400 |
| Alternar abierto ↔ cerrado | `PATCH /api/incidentes/estatus/:id` | Sin body. Sirve para reabrir uno cerrado por error |
| **Enviar el reporte por correo** (10/11/2026) | `POST /api/incidentes/:id/enviar-correo` | `multipart/form-data`: `file` (el PDF "Reporte de incidencia" que genera Consola, máx. 10 MB), `correos` (1 a 5, separados por coma o punto y coma), `asunto`? (máx. 200; por omisión "Reporte de incidencia #id"), `mensaje`? (texto plano con saltos de línea, máx. 4000). Roles 1–5; solo finalizado. Responde `"Reporte enviado a …"` y `data.correos`; queda un seguimiento `medio = "Correo"` con los destinatarios. 400: sin PDF, no es PDF, más de 10 MB, correos inválidos o más de 5, o incidente abierto; 404: fuera de alcance; 500: falló el SMTP |

- Pedir al monitorista al menos el **resultado** (por ejemplo "Falsa alarma confirmada con el usuario") antes de finalizar.
- Al finalizar, el incidente ya no admite seguimientos; la siguiente alerta de ese tipo abre un incidente nuevo.
- Lista de abiertos: `GET /api/incidentes/list`; seguimientos: `GET /api/incidentes/:id/seguimientos`.

## 15. Relojes: ubicación aproximada (sin GPS)

Bajo techo el reloj casi nunca ubica por GPS. Desde el 29/10/2026 el servidor calcula una **ubicación aproximada** con las redes WiFi y antenas que ve el reloj; NextAPI la guarda en `Posiciones.FuentePosicion` y `RadioM`. Un fijo GPS con mala precisión (más de 200 m) también se trata como sin GPS (30/10).

| Origen | Cómo mostrarlo |
|---|---|
| GPS | Punto normal |
| WiFi (radio típico 30–100 m) | Punto con **círculo** del radio y la leyenda "Ubicación aproximada (WiFi) ±R m" |
| Antena o torre (radio 1–5 km; antena típica 1.8 km, torre ~1.1–2 km) | Círculo grande, leyenda "Zona aproximada (antena celular)"; no centrar el mapa con zoom de calle |
| Teléfono (`fuentePosicion = 4`, radio = precisión de Android, típico 10–100 m) | Círculo del radio, leyenda "Ubicación del teléfono ±R m" (§30) |

- En una **alerta** (SOS, caída) con ubicación aproximada, decirle al monitorista que la ubicación no es GPS y mostrar el círculo. Si después llega el GPS, la ubicación se actualiza sola.
- Campos en monitoreo, historial y reportes de posiciones: `fuentePosicion` (0 GPS, 1 WiFi, 2 antena; el 3 "última válida" ya no llega desde el 6/11/2026, ver §27; `null` = no informado: cámaras y AVL, tratarlos como GPS) y `radioM` (metros). Circulo cuando `fuentePosicion` es 1, 2 o 4 (4 = teléfono, desde el 08/11, §30).

## 16. Órdenes de servicio, etapa 2: programación, código y autorizaciones

Implementado en NextAPI `dev-isra` (commits `2e21da1` y `d8471f1`). Contrato completo: [ordenes-servicio.md](ordenes-servicio.md) §12–§13 y §17. Las órdenes ahora nacen programadas (CRM u operación) y el técnico las inicia en campo.

**Pantallas nuevas para operación y monitoreo**

| Pantalla | Roles | Endpoints |
|----------|-------|-----------|
| **Códigos por dictar** (siempre visible en turno) | 1–5 | `GET /ordenes-servicio/codigos-pendientes` cada 5–10 s con la pantalla abierta; al tocar una fila, `POST /ordenes-servicio/:id/codigo/ver` muestra el código (6 dígitos, vence en 15 min) y registra quién lo vio. Mostrar cliente, placa, económico y técnico para confirmar con el técnico por teléfono. Avisar con sonido cuando aparezca uno nuevo |
| **Autorizaciones pendientes** | 1–4 | `GET /ordenes-servicio/autorizaciones-pendientes`; botones Autorizar / Rechazar → `POST /:id/autorizacion/decision { autorizada, observaciones? }`. Mostrar la foto `equipo_existente` (detalle de la orden). Rechazar deja la orden no cumplida y cobrable |
| **Programar orden** (trabajos fuera del CRM) | 1–3 | `POST /ordenes-servicio/programar { tipo, idCliente, idInstalacion? (mantenimientos), unidades? (altas), cita, citaFin?, idTecnico, idOrdenOrigen?, observaciones? }`. Técnicos: usuarios rol 8. Reprogramar: `PATCH /:id/reprogramar` (solo programadas) |
| **Cerrar sin hacer / cancelar** | 1–3 | `POST /:id/no-cumplida` o `/:id/cancelar` con `claveMotivo` de `GET /ordenes-servicio/motivos`; pedir observaciones si el motivo lo requiere; `cobrable` editable solo aquí |
| **Pruebas por validar** (junto a códigos, siempre visible en turno) | 1–5 | `GET /ordenes-servicio/pruebas-pendientes` cada 5–10 s: transmisión, pánico o **paro de motor** que pide el técnico, con cliente, placa, técnico y su nota. El operador verifica en el monitoreo (llegó la posición, llegó la alerta, se detuvo el motor —el paro lo ejecuta con su herramienta de siempre—) y responde `POST /ordenes-servicio/:id/pruebas/:clave/validar { correcta, observaciones? }`. Avisar con sonido |
| **PDF y envío** (detalle de la orden) | Ver: 1–5. Compartir y enviar: 1–3 | `GET /ordenes-servicio/:id/pdf` (ver/descargar); `POST /:id/compartir { telefono? }` → abrir `whatsapp` en otra pestaña (10 dígitos: el back agrega la lada 52); `POST /:id/enviar-correo { correos }`. Solo con la orden cerrada o no cumplida. Monitoreo (4–5) recibe 403 al compartir o enviar: ocultar esos botones |

**Listados y detalle**
- Estados nuevos: `programada` y `no_cumplida` (además de `borrador`, `cerrada`, `cancelada`). Filtros nuevos en `GET /paginado`: `origen` (`crm`/`next`), `referenciaCrm`.
- Listado y detalle traen `nombreCliente`, `placa`, `numeroEconomico` y `nombreProducto` (30/10): no hace falta otra llamada para mostrarlos.
- Mostrar en el detalle: cita, quién programó, tipo programado vs. real (`tipoDistinto`) y vehículo programado vs. real (`vehiculoDistinto`) como alerta, código validado (sí/no), autorización y quién la decidió, motivo y si es cobrable.
- En el detalle, `pruebas[]`: cada prueba con su estatus (solicitada, correcta, fallida), quién la validó y las notas del técnico y del operador.

**Correcciones pendientes (de §11 y de la revisión del 29/10)**
- La SIM dice "IMEI" pero el dato es el **ICCID** (`Sims.IMEI` guarda el ICCID): cambiar la etiqueta en la fila, el detalle y el alta de SIM.
- "Reasignar" en la fila de instalación es del **dispositivo**: usar `PATCH /instalaciones/:id` (cambio con histórico). Ese cambio crea un Id nuevo; las geocercas siguen al vehículo y no se pierden. No usar la reasignación de cliente de `/dispositivos`.
- En Next, estatus 1 de equipo o SIM = disponible en almacén; instalado y operando = 2 (asignado). Revisar las etiquetas que digan "activo".

**Cambios de la remediación (29/10/2026, NextAPI `a77d3ac`, `e941374`, `b9aae64`; desplegado en springfieldDev)**
- **409 "cambió mientras tanto"**: decidir una autorización, cancelar, cerrar sin hacer, validar una prueba o reprogramar responden 409 si la orden ya cambió (otro usuario, el técnico o el CRM). Mostrar el mensaje y recargar el detalle; no reintentar solo.
- **Errores con datos**: algunos errores llegan como JSON `{ message, ...datos }` en lugar de texto (p. ej. `faltantes` al cerrar). Leer `message` en los dos casos.
- **Notas internas** (`notasInternas` en el detalle): lo que decide operación o el CRM (autorización, sobreprecio, motivo de cancelación). Mostrarlas en el detalle como "Notas internas"; no salen en el PDF del cliente ni las ve el técnico. `observaciones` es lo que sí ve el cliente.
- **Código de verificación**: lo pide y valida solo el técnico asignado, con un tope de 5 códigos por orden. Agregar en el detalle (roles 1–3) el botón **"Reiniciar códigos"** → `POST /ordenes-servicio/:id/codigo/reiniciar`, para cuando el técnico agota el tope (la App recibe 409).
- **Autorización de desinstalar** ligada al vehículo: el técnico indica el vehículo antes de pedirla y ya no se puede cambiar. Mostrar el vehículo de la autorización en la pantalla de autorizaciones.
- **Pruebas**: el paro de motor solo se pide si el vehículo tiene inmovilizador. Estatus nuevo de prueba `anulada` (la orden se cerró sin hacer el trabajo): mostrarla en gris. Solo se validan pruebas `solicitada`.
- **Cancelar** una orden ya cancelada responde 200 con `data.claveMotivo` (el motivo con el que quedó).

## 17. Alcance: quién ve qué (30/10/2026)

NextAPI cerró accesos que no revisaban el cliente del usuario ([diagnostico-modelo.md](diagnostico-modelo.md) §4). Lo que cambia para el front:

- **Fuera de alcance → 404**: histórico de posiciones, foto y video a demanda, detalle de cliente y de dispositivo, cambios de estatus de recursos, reportes, incidentes y alarmas. El front debe tratarlo como "no existe", no como un error de servidor.
- **Roles 7 y 9** (operador, usuario) ven en reportes, incidentes, alarmas y el histórico **solo las unidades que tienen asignadas**, igual que en monitoreo y consola. Un reporte sin unidades asignadas sale vacío.
- **Cliente padre (`idPadre`)**: solo los roles 1–3 lo cambian (403 a los demás) y no puede crear un ciclo. Si el formulario manda el mismo `idPadre` que ya tiene, no pasa nada.
- **Estatus "asignado" (2)** de dispositivo, SIM o producto ya no se pone a mano (400): lo pone la instalación. Quitar el 2 del selector de estatus.
- **Usuarios** (30/10):
  - administran usuarios (crear, editar a otros, estatus, asignar instalaciones) los roles 1, 2, 3, **4 (roles 5 a 9, desde el 22/12)** y 6 (solo usuarios 9 de su árbol); los demás reciben 403: ocultar esas acciones;
  - **(22/12) el jefe de monitoreo (4) administra los mismos roles que el monitorista, 5 a 9**, incluidas las cuentas de cliente (6 y 9): crear, editar, estatus y asignar instalaciones; a un rol 1–4 → 403;
  - **(22/12) `PATCH /usuarios/estatus/:id` respeta `{ "estatus": 1 | 0 }`**; si ya estaba así responde 200 sin cambiar nada. Sin body alterna, como antes;
  - **(22/12) `GET /dispositivos/localizar/:identificador`** (IMEI o número de serie completo) dice dónde está un equipo que no sale en el selector: `estatusNombre`, `disponible`, `instalacion` y `detalle` (texto listo para mostrar);
  - **un 403 no es sesión vencida:** solo el 401 intenta renovar el token y, si falla, cierra la sesión; el 403 se muestra como aviso con el `message` del API y el usuario sigue en la pantalla;
  - **(10/11) el monitorista (5) también administra usuarios de rol 5 a 9 de su alcance** (crear, editar, estatus, asignar instalaciones); a un rol 1–4 → 403;
  - nadie asigna un rol más alto que el suyo;
  - **el jefe de monitoreo, el monitorista y el cliente solo pueden otorgar los permisos y soluciones que ellos mismos tienen** (403 si no): en el formulario, mostrar solo esos;
  - al editarse a sí mismo, nadie cambia su rol, cliente, permisos ni estatus.
- **Inventario** (vehículos, activos, personas, inmuebles, dispositivos, TrackCam, relojes, paneles, SIM):
  - el detalle o la edición de algo ajeno → 404;
  - el alta en un cliente fuera del alcance → 403;
  - **administración y el rol 6 ya pueden editar lo de sus clientes hijos** (antes recibían 404).
- **Clientes:** crean clientes los roles 1–3, **el 5 (desde el 10/11)** con un `idPadre` de su alcance, y el 6 (solo como hijo de su árbol); `GET /clientes/list/:cliente` ajeno → 404.
- `GET /sims/:id` ahora trae cliente, telefonía y plan, como el listado.


## 18. Estatus de equipos, SIM y vehículos: motor de activos (30/10/2026)

Desde la fase A ([motor-activos.md](motor-activos.md) §13), todo cambio de estatus pasa por un solo lugar y queda en el historial del recurso.

**Catálogo:** `GET /estatus-recurso` devuelve los estatus 0–5 de dispositivo y SIM con los cambios permitidos a mano (`transicionesManuales`) y a dónde puede ir lo que sale de una instalación (`salidaDeInstalacion`). Úsenlo para armar los selectores en lugar de listar 0–5 fijo.

| Id | Estatus | A mano puede pasar a |
|---|---|---|
| 0 | Inactivo | 1 |
| 1 | Disponible | 0, 3 |
| 2 | Instalado | Solo cambia con la instalación |
| 3 | Por revisar | 1, 4, 5, 0 |
| 4 | Laboratorio | 1, 5 |
| 5 | Inservible | Nada. Solo SA o Dev lo corrigen, con `motivo` |

- **`PATCH …/estatus/:id`** (dispositivos, trackcam, relojes, paneles, SIM): un cambio fuera de la tabla → 400, con los permitidos en el mensaje.
  - Acepta `motivo` opcional, que queda en el historial.
  - Productos (vehículo, persona, inmueble, activo) conservan su escala por ahora; solo se rechaza el 2.
- **Cambio de componente** (`PATCH /instalaciones/:id`): `estatusDispositivoAnterior` y `estatusSimAnterior` solo aceptan **3, 4 o 5** (antes 0–5). Quitar 0 y 1 del selector.
- **Baja de instalación** (`PATCH /instalaciones/estatus/:id` con 0 o 5):
  - el equipo y la SIM ya **no regresan a disponible**: van a "por revisar" (3), o el equipo a inservible (5) si la baja es 5;
  - el vehículo queda activo (1);
  - el periodo queda archivado y aparece en `GET /instalaciones/historico/:id` con `accion: "Baja"`.
- **Reactivar** (estatus 1):
  - primero hay que pasar el equipo y la SIM de 3 a 1 (revisados); si no → 400;
  - reactivar una instalación ya activa, o dar de baja una ya dada de baja → 400. La excepción: una baja como inactiva (0) se puede corregir a inservible (5).
- **Cambio de cliente** de un dispositivo o una SIM (`PATCH /dispositivos/:id`, `PATCH /sims/:id` con otro `idCliente`): solo si está disponible (1) o inactivo (0); si no → 400. Queda en el historial como `traspaso`.
- **Historial de vida:** `GET /dispositivos/:id/historial`, `/sims/:id/historial`, `/productos/:id/historial`. Solo roles 1–5 y 8 (cruza clientes).
  - Cada fila trae `accion` (alta, instalacion, cambio, baja, reactivacion, estatus), estatus anterior y nuevo, cliente, instalación, orden, `motivo`, usuario y `origen` (api, orden, sistema).
  - Propuesta: una pestaña "Historial" en el detalle del dispositivo y de la SIM.
- **409**: si otro usuario o una orden movió el recurso al mismo tiempo. Mostrar "cambió mientras se procesaba; vuelva a cargar".

## 19. Posiciones por vigencia y fecha real de instalación (fase D)

Desde la fase D ([motor-activos.md](motor-activos.md) §14), **cada instalación muestra solo lo que transmitió cada equipo mientras estuvo instalado en ella**. Los campos de las respuestas no cambian; cambia qué filas traen y, en distancia, cuántos recorridos hay por unidad.

- **Histórico** (`GET /monitoreo/:idInstalacion/historico`), **reportes** (posiciones, última posición, paso por POI, velocidad, distancia, salidas de geocerca), **consola** (transmisiones, galería, sin transmisión), **dashboard** y **productos del cliente**:
  - lo transmitido antes de `VigenteDesde` o después de que el equipo salió ya no aparece;
  - tras un cambio de equipo, la unidad trae **los dos equipos**, cada uno en su tramo. En distancia hay un recorrido por equipo (mismo `idInstalacion`, distinto `imei`), y en galería cada foto trae el `imei` del equipo que la tomó.
  - los reportes del cliente incluyen las unidades **dadas de baja** por lo que transmitieron mientras estuvieron instaladas; `totalRecorridos` cuenta recorridos (equipo por unidad), no unidades.
- **Última posición** (monitoreo, consola, sin transmisión, dashboard): si la última posición del equipo es anterior a su instalación actual (venía de otro vehículo o del taller), la unidad aparece **sin posición** hasta que transmita instalada.
- **Incidentes** (`POST /incidentes` con `idPosicion`): una posición de cuando el equipo no estaba instalado → 400; el incidente queda con el cliente de la instalación dueña de esa posición.
- **Corregir la fecha de instalación**: `PATCH /instalaciones/:id/vigente-desde` con `{ vigenteDesde: 'YYYY-MM-DD HH:mm:ss', motivo }` (hora de México). Roles 1–4.
  - Solo hacia atrás, no futura y solo instalaciones activas. Si se traslapa con la versión anterior de la instalación o con otro periodo del mismo equipo o SIM → 400 con el periodo que choca.
  - Responde `data.vigenteDesde` y `data.vigenteDesdeAnterior`. Al corregirla aparecen los recorridos anteriores al alta.
  - Propuesta: botón "Corregir fecha de instalación" en el detalle, con fecha, hora y motivo obligatorio.

## 20. Sin transmisión, equipos sin instalación e incidentes de inservibles (fase E)

Desde la fase E ([motor-activos.md](motor-activos.md) §15):

- **Bandeja "Sin transmisión"** (monitoreo, roles 1–5): `GET /vigilancia-transmision/avisos` (sin `estatus` trae los vivos: `abierto` y `atendido`; `?estatus=cerrado&fecha=YYYY-MM-DD` para el histórico).
  - Cada aviso: instalación, cliente, vehículo (placa, económico), equipo (IMEI, serie, tipo), SIM y compañía, última transmisión, horas sin transmitir, estatus, resultado y `posibleFallaProveedor`.
  - `porProveedor`: avisos por compañía telefónica según la evaluación en que se abrieron (`fechaEvaluacion` del grupo = `fechaPrimeraEvaluacion` de los avisos); si marca `posibleFallaProveedor`, mostrarlo como banner ("posible falla de Telcel: 5 equipos").
  - Se genera una vez al día entre 9:00 y 11:00. Cargar la bandeja al entrar y escuchar `vigilancia:avisos` en `/monitoreo` (§25): trae los avisos nuevos o actualizados (`evaluacion`), los que atendió otro operador (`atencion`) y los que salen de la bandeja (`cierre`, solo `id` y `motivoCierre`).
  - **Atender:** `PATCH /vigilancia-transmision/avisos/:id/atender` con `{ resultado, comentario?, fechaRegreso? }`. `resultado`: `falla_equipo`, `taller` (exige `fechaRegreso` futura; pausa la vigilancia de esa unidad hasta esa fecha), `proveedor`, `cliente_avisado`, `otro`.
  - El aviso se cierra solo cuando el equipo vuelve a transmitir o la instalación se da de baja. Si se cerró justo mientras se atendía → 409 (recargar la bandeja).
  - Pasada la fecha de regreso del taller, si sigue sin transmitir, vuelve a `abierto` sin resultado.
  - `?estatus=cerrado` sin `fecha` trae los cerrados de los últimos 30 días.
- **"Sin primera transmisión":** `GET /vigilancia-transmision/sin-primera-transmision`. Instalaciones activas que nunca han transmitido en su vigencia; no generan avisos diarios. Una pestaña aparte de la bandeja.
- **Equipos sin instalación** (roles 1–3): `GET /dispositivos/sin-instalacion?desde=&estatus=`. Equipos que transmiten sin estar instalados, con su estatus y la última instalación de la que salieron. Propuesta: una pantalla en inventario.
- **Incidentes:**
  - un equipo sin instalación (almacén, taller) ya no le abre incidentes a ningún cliente;
  - un **equipo inservible que transmite** abre un incidente para monitoreo (en el cliente raíz), con la descripción "Equipo inservible transmitiendo (posible robo o vandalismo)" y el cliente dueño del equipo.


## 21. Almacén: equipo y SIM sin cliente (fase B)

Desde la fase B ([motor-activos.md](motor-activos.md) §16):

- **`idCliente` de un dispositivo o SIM puede ser `null` = almacén.** Con cliente y sin instalar = reservado a ese cliente. Instalado = el cliente de su instalación. Mostrar "Almacén" cuando venga `null`.
- **Alta** (`POST /dispositivos`, `/dispositivos/trackcam`, `/dispositivos/relojes`, `/dispositivos/paneles`, `/sims`): `idCliente` ya es opcional; sin él entra al almacén (solo roles 1–5 y 8; el cliente debe indicarlo → 403).
- **Editar** (`PATCH /dispositivos/:id`, `/sims/:id`): `idCliente` con un id lo reserva (solo disponible o inactivo); `null` lo regresa al almacén (solo operación). Un equipo o SIM instalado no cambia de cliente → 400. La SIM ya no se "traspasa" a una SIM nueva: la respuesta siempre trae el mismo `id`.
- **Instalar** (`POST /instalaciones`, cambio de componente): el equipo y la SIM pueden venir del almacén o estar reservados al cliente. Reservado a otro cliente → 400. El selector `GET /dispositivos/list?idCliente=X` (y `/sims/list?idCliente=X`) ya trae, para operación, lo reservado a X **y** lo del almacén.
- **Al desinstalar** (baja o cambio), el equipo y la SIM regresan al almacén (`idCliente` null) en "por revisar".
- **Corregir instalación** (roles 1–4): `PATCH /instalaciones/:id/corregir-cliente` con `{ idCliente, idProducto?, motivo }`. Sin `idProducto` el API copia el producto actual al cliente correcto (si allí ya hay un vehículo con la misma placa, lo reutiliza); con él, usa ese producto, disponible en ese cliente. Responde `data.id` = instalación nueva y `data.idInstalacionAnterior`. Propuesta: acción "Corregir cliente" en el detalle, con selector de cliente y, opcional, de vehículo.
- Las configuraciones de panel, TrackCam y reloj ya no traen cliente propio: `idCliente` en sus respuestas es el del equipo.
- Pasar un equipo o SIM reservado a por revisar, laboratorio o inservible lo regresa al almacén.
- Un usuario de cliente (6, 7, 9) solo instala lo reservado a su cliente; el almacén es de operación.


## 22. Varias instalaciones por vehículo y geocercas del vehículo (fase C)

Desde la fase C ([motor-activos.md](motor-activos.md) §17):

- **Un vehículo puede tener un GPS, una TrackCam, un panel y un reloj activos** (una instalación por clase de equipo). Instalar otro de la misma clase → 400 con la instalación que ya la ocupa. Cada instalación trae `clase` (`AVL`, `TRACKCAM`, `PANEL`, `RELOJ`).
  - El listado de monitoreo sigue siendo por instalación: un vehículo con GPS y TrackCam aparece dos veces; agrupar por `idProducto` si se quiere una sola fila.
  - Un cambio de equipo (`PATCH /instalaciones/:id`) es de la misma clase; para agregar una TrackCam a un vehículo con GPS, dar de alta otra instalación.
- **Histórico del vehículo:** `GET /monitoreo/producto/:idProducto/historico?fechaInicio=&fechaFinal=` → `{ porFuente: [{ idInstalacion, fuente, totalDistancia, total }], posiciones: [... con fuente e idInstalacionFuente] }`. Mostrar por defecto `fuente = avl` y dejar alternar a `trackcam`.
- **Geocercas (cambió el 5/11/2026, NextAPI `GeocercasVehiculos.sql`):** la geocerca es **del cliente** y se liga a **uno o varios vehículos**; un vehículo puede tener varias.
  - Alta (`POST /geocercas`): monitoreo y administración (1–5, 8) **deben** mandar `idCliente` (sin él, 400). Un acceso del cliente (6, 7, 9) puede omitirlo: queda en su cliente.
  - Vehículos: `idsProducto: [..]` en el alta y en `PATCH /geocercas/:id` (lista definitiva; omitir = no cambiar; `[]` = ninguno). Cada vehículo debe ser del cliente de la geocerca o de uno de sus clientes hijos (si no, 400). Solo con vehículos ligados se evalúa la salida (Estado 8) y entra a los reportes.
  - **`usuariosIds` ya no se pide ni se usa** (se ignora si llega): todos los usuarios del cliente la usan. Quitar ese campo del formulario.
  - Respuesta: `idsProducto` y `vehiculos: [{ idProducto, idCliente, nombreProducto, placa, numeroEconomico, idInstalacion }]`. `idProducto` e `idInstalacion` siguen (los del primer vehículo) pero están obsoletos; `usuariosGeocerca` ya no viene.
  - `GET /geocercas/list?idProducto=X`: las que usa ese vehículo (también las de un cliente padre).
  - Pantalla sugerida: en la geocerca, un selector múltiple de vehículos del cliente y sus hijos; en el detalle del vehículo, sus geocercas.
- **Puntos de interés (5/11/2026, `PuntosInteresVehiculos.sql`):** mismo modelo que las geocercas.
  - Alta (`POST /puntos-interes`): monitoreo y administración deben mandar `idCliente` (sin él, 400); un acceso del cliente puede omitirlo.
  - `idsProducto: [..]` en el alta y en `PATCH /puntos-interes/:id`: los vehículos (del cliente o de sus hijos) que **avisan llegada y salida** de ese punto. Sin vehículos el punto sigue sirviendo para el mapa y el reporte de paso.
  - Respuesta: `idsProducto` y `vehiculos` (igual que en geocercas). `GET /puntos-interes/list?idProducto=X`: los que usa ese vehículo (también los del cliente padre).
  - **En vivo:** socket `/monitoreo`, evento `punto-interes:evento` `{ id, tipo: 'llegada'|'salida', idPuntoInteres, nombrePuntoInteres, idProducto, idInstalacion, idPosicion, fechaHora, lat, lng, distanciaMetros }`. Es un aviso informativo: no cambia el `Estado` de la posición ni abre incidente. Llega al entrar al radio y sale al pasar el radio más un margen (15 m o 20 % del radio), para no repetir avisos por el ruido del GPS.
  - Historial: `GET /puntos-interes/eventos?idInstalacion=&idPuntoInteres=&fechaInicio=&fechaFinal=` (uno de los dos ids, hora de México).
  - Reporte de paso por punto (`POST /reportes/paso-por-poi`): acepta puntos del cliente, de sus hijos y de sus padres.
- **Reportes con clientes hijos (5/11/2026):** paso por punto, velocidad, posiciones, última posición, distancia, salidas de geocerca y productos del cliente, `GET /instalaciones/cliente/:id`, la consola con `idCliente` y las órdenes de servicio con `?idCliente` incluyen a los vehículos de los clientes hijos. Mostrar el cliente o la placa de cada fila.
  - Ya no se borran al cambiar de equipo ni al dar de baja la instalación.
- **Asignación de usuarios 7/9:** sigue por instalación; para que un operador vea la TrackCam del vehículo hay que asignársela también.


## 23. Reloj: números de emergencia y configuración (fase F)

Desde la fase F ([motor-activos.md](motor-activos.md) §18), Next le manda al reloj FA100S su configuración. En el detalle de una instalación de reloj (`clase = RELOJ`):

- **Números de emergencia** (roles 1–6): `GET` / `PUT /instalaciones/:id/reloj/numeros-emergencia` con `{ sos: [hasta 3], centro, agenda: [{ nombre (hasta 10), telefono }] (hasta 15) }`. Lo que no se envía no cambia. Son de la persona: si se cambia el reloj, volver a guardarlos para mandarlos al nuevo.
- **Configuración** (roles 1–5): `POST /instalaciones/:id/reloj/configuracion` con los campos a cambiar: `intervaloReporteSegundos`, `deteccionCaida`, `llamadaPorCaida`, `sensibilidadCaida` (1–6; mayor = menos sensible).
- **Estatus de lo enviado:** `GET /instalaciones/:id/reloj/comandos`. `pendiente` y `publicado` = todavía en Next/cola; `recibido` = en el socket; `enviado` = ya se escribió al reloj; `confirmado` = el reloj lo aplicó; `vencido` = el reloj no se conectó a tiempo (72 h). Mostrar el último de cada tipo con su estatus; si el reloj está apagado, se le entrega al conectarse.

## 24. TrackCam: parámetros de la cámara (31/10/2026)

Desde el 31/10 ([motor-activos.md](motor-activos.md) §19) la consola de configuración de equipos también cubre la TrackCam, por el mismo canal que el reloj. En el detalle de una instalación de TrackCam (`clase = TRACKCAM`), roles 1–5:

- **Ver:** `GET /instalaciones/:id/trackcam/parametros` → `{ fechaLectura, fechaActualizacion, parametros: [{ nombre, id, etiqueta, unidad, min, max, deseado, leido, pendiente }] }`. Pintar una fila por parámetro con lo que tiene la cámara (`leido`) y, si `pendiente`, lo pedido (`deseado`) marcado como "por aplicar". `fechaLectura` = cuándo se leyó la cámara por última vez (null = nunca).
- **Cambiar:** `PUT /instalaciones/:id/trackcam/parametros` con solo los campos a cambiar, por `nombre` (p. ej. `{ "intervaloReporteSegundos": 30, "velocidadMaximaKmh": 100 }`). Validar con `min`/`max` del `GET`. 400 si no va ninguno o alguno está fuera de rango.
- **Leer la cámara:** `POST /instalaciones/:id/trackcam/parametros/leer` (botón "Leer de la cámara"). Al confirmarse, el `GET` trae la lectura nueva.
- **Estatus:** `GET /instalaciones/:id/trackcam/comandos`, igual que el reloj (§23): `pendiente`/`publicado` → `recibido` → `enviado` → `confirmado`. `fallido` trae el motivo en `detalle` (p. ej. "La cámara aceptó pero guardó otro valor: 0x0027=600 (se pidió 300)"); mostrarlo tal cual. Aun fallido, el `GET` de parámetros ya trae lo que quedó en la cámara. Si la cámara está apagada, se aplica al encender.
- No hay campos de heartbeat, servidor, APN, fotos por alarma ni odómetro: los mantiene el gateway o la cámara.

## 25. Tiempo real (Socket.IO): qué escuchar en cada pantalla (31/10/2026)

**Conexión detrás de `/nextAPI` (corregir, 03/11; el 06/11 la consola sigue mostrando `connect_error Invalid namespace` en `wss://springtelecom.mx/nextAPI/socket.io/`):** en socket.io-client, la ruta de la URL **es el namespace**. Hoy `resolveSocketConfig()` arma `https://springtelecom.mx/nextAPI/monitoreo` → namespace `/nextAPI/monitoreo` → el API responde `Invalid namespace` y el mapa no recibe nada. Debe quedar:

```ts
const base = new URL(environment.API_SECURITY);            // https://springtelecom.mx/nextAPI/api
const prefijo = base.pathname.replace(/\/api\/?$/, '');   // /nextAPI
io(`${base.origin}/monitoreo`, { path: `${prefijo}/socket.io`, auth: { token } });  // igual con /alarmas
```

En local (sin prefijo) queda `path: '/socket.io'`, igual que hoy.

**Clientes hijos (5/11/2026).** Next siempre contempla los clientes hijos (`spGetClientes`): los roles 6, 7 y 9 ven su cliente y sus hijos (7 y 9, solo lo asignado), y cualquier listado con `?idCliente=X` trae X y sus hijos. Mostrar el cliente de cada fila (`idCliente` / `nombreCliente`), porque ya no es siempre el que se pidió.

**Sesión y sockets (5/11/2026).** El token dura 1 h y el refresh 8 h (antes ambos 1 h: el refresh llegaba vencido y la sesión se cerraba a la hora). `POST /login/refresh` ya devuelve `expiresIn` como el login.
- Renovar antes de que venza (por ejemplo a los 55 min, con `expiresIn`) y una sola vez aunque haya varias peticiones o pestañas esperando: el refresh rota y el viejo deja de servir.
- **Al renovar, actualizar el token de los sockets** (`/monitoreo` y `/alarmas`) antes de que reconecten: `socket.auth = { token: nuevo }`. Hoy reconectan con el token vencido y Next los rechaza (`jwt expired`) en bucle; mientras tanto **no llegan los eventos de paneles** (`evento:nuevo`) ni las actualizaciones del mapa.
- Las alertas de paneles no vienen en `GET /monitoreo/consola` ni en `consola:actualizacion` (son de vehículos, por posición). Para verlas en la consola, escuchar `evento:nuevo` de `/alarmas` (severidad 3 = urgente).
- **Pánico del panel → incidente (6/11/2026).** Un pánico (SIA `PA` pánico o `PH` pánico asalto, `tipoEvento` `panico` / `panico_asalto`) de un panel instalado abre un incidente en el cliente de la instalación, con `tipoOrigen = 2`, `idEventoAlarma` y la descripción "Alerta automática: Pánico (panel de alarma)". Igual que en vehículos, un panel tiene un solo incidente de pánico abierto: los pánicos siguientes entran como seguimiento `medio = "Alerta automática"` ("Nueva alerta: Pánico asalto · zona 3 · …") hasta que se finalice. La restauración (`PR`) y las demás alarmas no abren incidente. Aviso en vivo: `/monitoreo`, evento **`consola:incidente`** (room de la instalación del panel), `{ idIncidente, nuevo, tipoOrigen, idEventoAlarma, idInstalacion, idPanel, idCliente, tipoEvento, zona, nombreDispositivo, descripcion, fechaHora }`. Con `nuevo: true`, agregar el incidente al grid (o recargar `GET /api/incidentes/list`); con `false`, refrescar sus seguimientos. No llega por `consola:actualizacion` porque ese evento lleva la última posición de un vehículo y el panel no tiene.

Next empuja por Socket.IO lo que cambia; el front carga con el `GET` al entrar y luego solo escucha. Conectar con el JWT de acceso en `auth.token` (o `Authorization`/`?token=`). Las salas se fijan al conectar: tras crear una instalación nueva o cambiar de rol, reconectar. Contrato: `docs/contratos.md` §11.4.

| Pantalla | Namespace | Evento | Qué hacer |
|---|---|---|---|
| Mapa / listado | `/monitoreo` | `conexion:lista`, luego `monitoreo:actualizacion` | Pintar la lista inicial y reemplazar el ítem de esa instalación |
| Consola | `/monitoreo` | `conexion:consola`, luego `consola:actualizacion` | Igual, con el ítem de `GET /monitoreo/consola` |
| Bandeja "Sin transmisión" (roles 1–5) | `/monitoreo` | `vigilancia:avisos` | `evaluacion`/`atencion`: insertar o reemplazar por `id` (y `porProveedor` si viene); `cierre`: quitar por `id` |
| Consola | `/monitoreo` | `consola:incidente` | Cualquier incidente nuevo (`nuevo: true`) o seguimiento en uno abierto (§32) |
| Consola | `/monitoreo` | `consola:incidente-cerrado` | El incidente sale de activas (§32) |
| Operación → Validaciones | `/monitoreo` | `validaciones:codigo`, `validaciones:prueba`, `validaciones:autorizacion` | Volver a pedir la lista correspondiente (§32) |
| Órdenes de servicio | `/monitoreo` | `ordenes:actualizacion` | Refrescar el grid (§32) |
| Incidentes (roles 1–5) | `/monitoreo` | `incidente:inservible` | Aviso destacado "equipo/panel inservible transmitiendo" con `idIncidente`; abrir el detalle con el `GET` de incidentes |
| Consola de configuración (reloj §23, TrackCam §24; roles 1–5, y el cliente 6 los del reloj) | `/monitoreo` | `comando:actualizacion` | Reemplazar el comando por `comando.id` en la lista; en TrackCam, al llegar `confirmado` o `fallido`, volver a pedir `GET …/trackcam/parametros` (trae la lectura nueva) |
| Puntos de interés (llegada / salida) | `/monitoreo` | `punto-interes:evento` | Aviso informativo en el mapa o la consola (§22); el historial con `GET /puntos-interes/eventos` |
| Paneles | `/alarmas` | `conexion:lista`, `evento:nuevo`, `panel:heartbeat`, `panel:estado` | Ya existente |

Lo que no empuja (consultar al entrar): equipos sin instalación (§20), "sin primera transmisión" y el histórico de cerrados.

## 26. Cambios del 06/11/2026

### Reportes sin cliente

- En **posiciones, última posición, paso por punto de interés, velocidad, distancia y salidas de geocerca**, `idCliente` ya es **opcional**.
  - Sin `idCliente`, el reporte cubre todos los clientes que puede ver el usuario; la respuesta trae `idCliente: null`.
  - Con `idCliente`, cubre ese cliente y sus hijos.
- Cada fila de salidas de geocerca trae su `idCliente` y `nombreCliente`. Mostrar el cliente en la tabla cuando no se eligió uno.
- `GET /api/instalaciones/cliente/0` regresa las instalaciones de todos los clientes del alcance, para llenar el selector de dispositivos cuando no se elige cliente. Con un cliente, regresa ese cliente y sus hijos.

### Hora de los seguimientos y del cierre de incidentes

- Antes se guardaban **6 horas adelante**:
  - la `fechaHora` de `POST /api/incidentes/:id/seguimientos`;
  - los seguimientos "Resultado final" y "Cierre" que se crean al finalizar;
  - la `fechaCierre` al finalizar y al cambiar el estatus.
- Ahora se guarda la hora de México tal cual. El front manda la hora que elige el operador, `YYYY-MM-DD HH:mm[:ss]`, sin convertir a UTC.
- Si el front compensaba el desfase restando 6 h al mostrar, hay que quitarlo.
- Los incidentes cerrados antes del 06/11 conservan las horas viejas hasta que se corrijan en la base.

### Pánico del panel de alarma en Consola

- Un pánico del panel abre un incidente con `tipoOrigen = 2` (evento de alarma) e `idEventoAlarma`. Detalle en §25.
- El aviso en vivo llega por `/monitoreo` con el evento **`consola:incidente`**, no por `consola:actualizacion`.
- Con `nuevo: true`, agregar el incidente al grid. Con `nuevo: false`, refrescar sus seguimientos.
- Se finaliza y se imprime el PDF igual que los demás incidentes.

## 27. Alertas sin ubicación (06/11/2026)

Desde el 06/11 los sockets **solo mandan coordenadas medidas** en la trama: GPS, o WiFi/antena calculados con lo que vio el equipo en ese momento. Antes, el reloj sin nada medido mandaba su "última válida": el 06/11 un reloj en CDMX apareció en Cuernavaca (su GPS de 6 días antes), también en un SOS. La cámara hacía lo mismo con su última coordenada cuando perdía el GPS.

Lo que cambia para el front:

- **No hay posición para esa trama.** No llega a `Posiciones` ni a `UltimaPosicion`; el mapa sigue mostrando la última ubicación real con su hora real. Las fotos y videos de esa trama sí se guardan en `Fotos`/`Videos`.
- **Una alerta sin ubicación abre su incidente igual** (SOS o caída del reloj, alarma de la cámara):
  - `tipoOrigen = 1`, `idPosicion = null`, `datosOrigen.sinUbicacion = true`, `datosOrigen.lat`/`lng` en `null`.
  - Descripción: "Alerta automática: SOS (sin ubicación)".
  - Si llega otra igual con el incidente abierto, entra como seguimiento "Nueva alerta: SOS · sin ubicación".
- **Aviso en vivo:** `/monitoreo`, evento **`consola:incidente`** (room de la instalación) con `sinUbicacion: true`, `tipoEvento: 'sin_ubicacion'`, `imei`, `estado`, `idEvento`, e `idPanel`/`idEventoAlarma` en `null`. Con `nuevo: true` agregarlo al grid; con `false` refrescar sus seguimientos.
- **Cuando llega la ubicación** (el primer GPS de esa alerta), el incidente toma esa posición (`idPosicion`) y se agrega el seguimiento "Ubicación de la alerta: SOS · ubicación 19.428200, -99.190000 · posición N". Llega también por `consola:actualizacion` como cualquier posición.
- **Pantalla del incidente:** si `idPosicion` es `null`, no centrar el mapa ni dibujar un punto; mostrar "Sin ubicación" y la última posición del equipo como referencia, con su hora.
- **`fuentePosicion = 3`** ya no llega en posiciones nuevas. Las viejas ya se corrigieron en la base (06/11, 21:43): se borraron 816 posiciones no medidas de un reloj y una cámara. Los incidentes 1 y 21 quedaron sin posición (`idPosicion = null`, `datosOrigen.sinUbicacion = true`) y con el seguimiento "Corrección 06/11/2026: se retiró la ubicación…".
- **GPS de flota (jimi):** desde el 06/11 también pueden llegar sin coordenadas (springTrackGas sin fijo GPS). Se tratan igual: sin posición y, si es alerta, con incidente sin ubicación.

## 28. Tiempo detenido y alertas repetidas (06/11/2026)

Reporte de Monitoreo del 06/11: la unidad 41 (NV4064B) salía "Detenido más de 30 min" con 10 min o menos en el lugar, y su incidente de "Falta de energía" acumuló 61 seguimientos. Los dos se corrigieron en NextAPI; el front no cambia código, pero los datos sí cambian.

### Tiempo detenido (Estado 4, 5 y 6)

- **Llegar a otro punto reinicia el conteo.** Ahora también es movimiento llegar a más de 200 m de la posición anterior, aunque ningún reporte traiga velocidad. Antes solo contaba una velocidad mayor a 5 km/h, y un traslado corto entre dos reportes (la unidad 41 avanzó 800 m) no reiniciaba el tiempo.
- ~~Apagar el motor reinicia el conteo.~~ **Cambió el 10/11** (ver abajo).

### Tiempo detenido a su hora (10/11/2026)

Reporte de Monitoreo del 10/11: LORD 021, estacionada con el motor apagado desde las 09:29, seguía en gris a las 13:02. El front no cambia código.

- **Con el motor apagado también cuenta.** Una unidad estacionada pasa a amarillo (30 min), naranja (60) y rojo (90).
- **El color avanza solo, cada minuto**, sin esperar el siguiente reporte, y también si la unidad deja de reportar. Llega por `monitoreo:actualizacion` y `consola:actualizacion`, que el front ya escucha.
- El GPS que marca 1–5 km/h con la unidad parada cuenta como detenida, y una unidad que nunca se ha movido cuenta desde su primera posición.
- Solo cambia la última posición (mapa y consola). El histórico conserva el estado con el que llegó cada reporte.
- Las posiciones guardadas antes del 06/11 conservan el estado con el que se calcularon.

### Alertas repetidas en un incidente abierto

- Si la misma alerta llega a menos de 60 s del último seguimiento automático del incidente, ya no se agrega otro seguimiento. El pánico (Estado 2) nunca se agrupa: cada uno se registra.
- Las ráfagas de segundos se ven como un solo seguimiento "Nueva alerta: …"; las que llegan con minutos de diferencia se siguen agregando.
- Los incidentes abiertos antes del 06/11 conservan sus seguimientos.

## 29. Relojes: ubicación por torre y GPS al salir o llegar (07/11/2026)

Cambios en springGeoloc y en el socket del reloj (FA100S). **El contrato no cambia** (`fuentePosicion` y `radioM` siguen igual) y el front no necesita código; cambia lo que llega.

### Menos huecos en el mapa

- Antes, si el reloj se enganchaba a una antena que no está en las bases (OpenCellID o aprendidas), no había ubicación medida y la posición no se guardaba: huecos de 30 a 55 min en el recorrido del 07/11.
- Ahora esa antena se ubica por los otros sectores de **su misma torre**. Llega como antena (`fuentePosicion = 2`) con `radioM` de alrededor de 1,100 m. Medido contra GPS: error mediano de 450 m.
- Todavía puede haber huecos (antena de una torre sin datos, o el reloj sin WiFi ni antena). **No unir los puntos de un hueco como si fuera un trayecto conocido**: mostrar la última posición con su hora ("hace X min").

### GPS al salir o llegar

- El servidor reconoce el lugar habitual del reloj por sus redes WiFi. Cuando sale de ese lugar o regresa a él y sus routers aún no se conocen, pide GPS al reloj.
- Afuera el reloj fija, el servidor aprende los routers de ese lugar y desde entonces lo ubica ahí por WiFi (`fuentePosicion = 1`, unos 10–20 m). Después ya no vuelve a pedir GPS por ese lugar.
- Es normal que un reloj pase de círculo grande (antena) a punto (GPS) o a círculo chico (WiFi) en el mismo lugar con los días: es el aprendizaje, no un error.
- Las alertas sin ubicación (§27) no cambian.

### Radio de la antena más grande (y más honesto)

- Evaluación con el historial del reloj contra GPS: con el radio anterior (~1 km), el reloj estaba dentro del círculo de la antena solo el 44 % de las veces. Ahora el radio de una antena es de **al menos 1,800 m** y el reloj cae dentro el 81 % (WiFi: 92 %; torre: 88 %).
- En el mapa, las posiciones por antena (`fuentePosicion = 2`) se verán con un círculo más grande. Es lo correcto: el círculo dice dónde puede estar, no hay que achicarlo.

## 30. Teléfonos con la app de rastreo 3.0 (08/11/2026)

La app de rastreo de la fuerza de ventas (Android) pasa del servidor web legacy a un socket propio (springTrackPhone), para varios clientes. Los teléfonos siguen siendo dispositivos tipo **Teléfono** (4); los de la app 2.x conservan su IMEI. El cambio llega por fases: primero un piloto de 3 a 5 teléfonos.

### Ubicación: `fuentePosicion = 4`

| `fuentePosicion` | Qué es | `radioM` | Cómo mostrarlo |
|---|---|---|---|
| 0 | GPS del teléfono | precisión del GPS (3–30 m) | Punto normal |
| 4 | **Ubicación del teléfono** (Android la calcula con WiFi, antenas y GPS cuando puede; no se sabe si fue GPS) | precisión de Android, típico 10–100 m | Círculo del radio, leyenda "Ubicación del teléfono ±R m". Si `radioM` ≤ 30, punto normal |
| 1 / 2 | WiFi / antena (springGeoloc), cuando Android no dio ubicación | igual que en relojes (§15) | Igual que en relojes |

- En el teléfono `radioM` siempre viene, también con GPS: sirve para decidir el tamaño del círculo.
- Sin ubicación medida no llega posición (regla de §27): el teléfono sigue vivo, pero no hay punto nuevo. Mostrar la última con su hora ("hace X min").
- Un reporte que llegó tarde (el teléfono estuvo sin datos) entra con su hora real (`fechaHora`), no la de llegada: el historial queda en orden aunque llegue después.

### Pantalla del dispositivo Teléfono: alta de la app

En el detalle de un dispositivo tipo Teléfono con cliente, agregar una tarjeta **"App de rastreo"**:

| Acción | Endpoint | Roles |
|---|---|---|
| Ver estado | `GET /dispositivos/:id/telefono-app` → `data: { estado, ultimoAt, modelo, appVersion, intervaloSeg }` o `null` (nunca dado de alta) | 1–6 (6: su cliente e hijos) |
| **Generar código de alta** | `POST /dispositivos/:id/telefono-app/codigo-alta` → `data: { codigo, venceAt, imei, estado }`. Con la app dada de baja, roles 1–3 la reactivan (queda `pendiente` hasta teclear el código); roles 4–6 reciben 409 | 1–6 (6: su cliente e hijos) |
| Dar de baja la app | `POST /dispositivos/:id/telefono-app/baja` | 1–3 |

- El código (`ABCD-EF23`) se muestra **una sola vez**, grande, con un QR del mismo texto y la hora en que vence (24 h). El vendedor lo teclea o lo escanea en la app.
- Generar otro código anula el anterior. Sirve para cambiar de aparato: al usar el código nuevo en otro teléfono, el anterior deja de reportar.
- `estado`: `pendiente` (código generado, sin usar), `activo`, `baja`. Mostrar `ultimoAt` como "último reporte hace X min" y la versión de la app.
- Errores: `400` el dispositivo no es teléfono o no tiene cliente; `502` el socket no respondió (reintentar).

### Comandos al teléfono

En la instalación del teléfono, como los del reloj (§23):

- `POST /instalaciones/:id/telefono/comandos` con `{ tipo: 'UBICAR' }` (ubicar ahora), `{ tipo: 'INTERVALO', intervaloSeg: 60 }` (30–3600), `{ tipo: 'ESTADO' }` (permisos, batería y versión en el resultado) o `{ tipo: 'SMS', pin?, numeros? }` (respaldo por SMS). Roles 1–5.
- `GET /instalaciones/:id/telefono/comandos`: lista con estatus. El teléfono lo recibe en su siguiente reporte (a lo más un intervalo) y lo confirma en el que sigue; los eventos de Socket.IO son los mismos que los de los comandos del reloj (§25).

## 31. Alertas de IA de la TrackCam: flujo y configuración (11/11/2026)

Guía completa: [alertas-ia-trackcam.md](alertas-ia-trackcam.md). Lo esencial:

- **Llegan como evento de la posición** (`idEvento` 12–31 y 51–60, §13) por `monitoreo:actualizacion` y `consola:actualizacion`. No hay endpoint aparte.
- **Una alerta = un registro.** El gateway publica solo la primera de cada episodio: si el mismo código de la misma cámara se repite con menos de 60 s entre reportes, no llega otra vez. El front no puede calcular duraciones.
- **Identificar la alerta por `idEvento`, no por `Estado`:** casi todas llegan con Estado 0/1, como una posición normal. Solo fatiga, celular y fumar traen 13.
- **Sin foto ni incidente**, salvo el **sobrecupo** (20): Estado 3, incidente propio y foto de los canales 1 y 2. No mostrar "ver foto" en las demás.
- **Configuración:** la IA (qué alertas, sensibilidad, velocidad mínima) se configura **en la cámara con HikDashcam**. Los interruptores y umbrales de IA de `TrackcamConfig` (`alarma*`, `umbral*`…) **solo se guardan; no llegan a la cámara**: ocultarlos o ponerlos en solo lectura con esa leyenda. De `TrackcamConfig` solo se aplican los canales activos. Los intervalos de reporte y la velocidad máxima se cambian en los parámetros de la cámara (§24).

## 32. Inmueble en incidentes de panel y Socket.IO de Consola, Validaciones y Órdenes (13/11/2026)

### Incidentes de panel con inmueble y ubicación

En `GET /incidentes/:id` y en los listados (`/incidentes/list`, grid de Consola), un incidente de panel (`tipoOrigen = 2`) trae la instalación activa del panel (`Instalaciones.IdDispositivo = idPanel`) y su inmueble:

| Campo | Panel (`tipoOrigen = 2`) | Posición (`tipoOrigen = 1`) |
|---|---|---|
| `idInstalacion` | Instalación activa del panel | Instalación activa del IMEI (igual que antes) |
| `nombreProducto` | Nombre del inmueble (o del producto si el inmueble no tiene nombre) | Producto del vehículo (igual que antes) |
| `inmueble` | Nombre del inmueble | `null` |
| `lat` / `lng` | Coordenadas del inmueble | Coordenadas de la posición que lo originó (las mismas de `datosOrigen`) |

- `lat`/`lng` vienen en `null` cuando no hay ubicación: panel sin instalación activa o inmueble sin coordenadas, o alerta de equipo sin GPS. Nunca en 0.
- `economico`, `placas`, `marca` y `modelo` siguen en `null` en un panel.
- Si el panel no tiene instalación activa (en almacén o dado de baja), todo eso sale en `null`: el incidente se ve como "Sin unidad".

### Socket.IO

Mismo namespace `/monitoreo` y mismo `auth.token`. Todos son solo avisos: con que llegue el evento, volver a pedir la lista. Las salas se fijan al conectar.

| Evento | Cuándo | Payload | Quién lo recibe |
|---|---|---|---|
| `consola:incidente` | Se abre un incidente o se le agrega un seguimiento, **de cualquier origen** (alerta con posición, sin ubicación, pánico de panel, manual, inservible), aunque no tenga instalación. También al reabrirlo con el cambio de estatus (`nuevo: true`) | `{ idIncidente, nuevo, tipoOrigen, estatus, idCliente, idInstalacion \| null, tipoEvento, descripcion, fechaHora? }` y, según el origen, los campos de §25 y §27 | Quien ve ese incidente en el grid: roles 1–5 (y 8) todos; 6 los de su cliente y sus hijos; 7 y 9 los de sus instalaciones asignadas |
| `consola:incidente-cerrado` | Se finaliza un incidente (o se cierra con el cambio de estatus) | `{ idIncidente, idCliente, idInstalacion \| null, fechaCierre }` | Los mismos |
| `validaciones:codigo` | El técnico pide un código, se reinicia, el operador lo ve, el técnico lo valida, se agotan los intentos o vence | `{ idOrden, folio, accion: 'pedido' \| 'reiniciado' \| 'visto' \| 'validado' \| 'agotado' \| 'vencido' }` | Roles 1–5 (`ROLES_TURNO`) |
| `validaciones:prueba` | El técnico pide una prueba o el operador la valida | `{ idOrden, folio, clave, accion: 'pedida' \| 'validada', estatus }` (`estatus` de la orden) | Roles 1–5 |
| `validaciones:autorizacion` | El técnico pide autorizar o se decide (en Next o desde el CRM) | `{ idOrden, folio, accion: 'pedida' \| 'decidida', autorizacion }` | Roles 1–4 (`ROLES_AUTORIZAN`) |
| `ordenes:actualizacion` | Se crea, programa (también desde el CRM), reprograma, inicia, cierra, cancela o queda no cumplida una orden, o se decide su autorización | `{ idOrden, folio, estatus, tipoServicio, idCliente, accion }`; `accion`: `creada`, `programada`, `reprogramada`, `iniciada`, `cerrada`, `cancelada`, `no_cumplida`, `autorizacion` | Roles 1–5 (ven todas) y el técnico de la orden |

- **`vencido`:** el código vence por hora. Next avisa cuando llega su hora sin validarse; si el API se reinició entre medio, ese aviso no llega, pero la lista ya no lo trae al recargar.
- **Seguimientos de alertas repetidas** (`nuevo: false`) siguen la regla de §28: dentro de la ventana de 60 s no hay seguimiento, así que tampoco aviso.
- El `consola:actualizacion` de siempre sigue igual (la última posición del vehículo).

## 33. Unidad sin reporte: alerta roja en Monitoreo (18/11/2026)

Pedido de Lalo (`pedido-alerta-sin-reporte-11min.md`). Código: `src/monitoreo/sin-reporte.reglas.ts` y `sin-reporte.scheduler.ts`; tabla `SinReporteEpisodios` (`deploy/sql/SinReporte.sql`).

### Eventos (namespace `/monitoreo`, mismas salas y alcance que `monitoreo:actualizacion`)

| Evento | Cuándo | Payload |
|---|---|---|
| `monitoreo:sin-reporte` | La unidad cruza su umbral. **Una vez por episodio** | `{ idInstalacion, idCliente, tipoProducto, idTipoDispositivo, cliente, placa, economico, nombre, imei, ultimaPosicion, minutosSinReporte, umbralMin, lat, lng }` |
| `monitoreo:reporte-recuperado` | Llega una posición nueva, o la instalación se da de baja o cambia de equipo | `{ idInstalacion, fechaHora \| null, motivo: 'reporto' \| 'baja' \| 'cambio' }` |
| `monitoreo:sin-reporte-masivo` | Más de 25 unidades entran en falta en el mismo minuto (un socket o la red caídos). Solo roles 1–5 | `{ total, porTipoDispositivo: [{ idTipoDispositivo, total }] }` |

- `nombre`: persona del reloj o teléfono, o descripción del activo. `lat`/`lng`: última ubicación **conocida**, para "Ubicar"; no es una posición nueva. `ultimaPosicion` y `fechaHora`: mismo formato que `fechaHora` del listado.
- Se revisa cada minuto: la alerta llega entre 0 y 60 s después de cruzar el umbral, y el recuperado hasta 60 s después de la posición.
- **Masivo:** no llega ninguna alerta individual de esas unidades (quedan marcadas en el listado). Mostrar un solo aviso, por ejemplo "40 unidades TrackCam dejaron de reportar a la vez".

### Listado

- `GET /monitoreo/list` y `monitoreo:actualizacion`: campo nuevo **`sinReporteDesde`** en cada ítem: la `fechaHora` de la última posición mientras el episodio está abierto; `null` al corriente o si no aplica (paneles). Se vuelve `null` en cuanto llega una posición, aunque el recuperado tarde hasta un minuto.
- `GET /monitoreo/sin-reporte`: `{ posicion: [...] }`, los mismos ítems del listado que están en falta ahora.

### Umbral (respuesta a las dudas del pedido)

| Unidad | Umbral | Variable |
|---|---|---|
| Vehículo **en marcha** en su última posición: en alerta (2, 3, 8, 9, 10, 11), a 20 km/h o más, o con ignición encendida si es TrackCam o TrackGas | 11 min | `SIN_REPORTE_VEHICULO_MIN`, `SIN_REPORTE_VELOCIDAD_KMH` (20) |
| Lo demás: apagado, detenido o a vuelta de rueda | **No aplica** (apagados reportan cada 2 h; lo cubre la vigilancia diaria de transmisión) | `SIN_REPORTE_APAGADO_MIN` (0) |
| Activo | Igual que el vehículo | `SIN_REPORTE_ACTIVO_MIN` |
| Reloj | El doble de su `IntervaloReporteSegundos`, mínimo 11 min | `SIN_REPORTE_RELOJ_MIN` |
| Teléfono | 30 min: quieto, la app no manda la coordenada repetida y sus latidos sin posición no llegan a Next | `SIN_REPORTE_TELEFONO_MIN` |
| Inmueble / panel | No aplica | — |

1. **Unidades apagadas:** la regla de 11 min solo aplica si la unidad iba en marcha o en alerta. En los AVL la ignición no cuenta: varios no reportan el apagado y se quedan estacionados con `ignicion = 1` (8 de 19 revisados el 18/11/2026), y una última posición a 6–12 km/h es la maniobra de estacionarse.
2. **Intervalo por equipo:** fijo para vehículos y activos; el reloj usa su intervalo configurado.
3. **Teléfonos y relojes:** aplica a toda instalación activa que ya haya reportado.
4. **Registro:** cada episodio queda en `SinReporteEpisodios` (inicio, cierre, motivo, umbral y si se avisó).
5. **Sin ninguna posición:** se excluyen (las cubre "sin primera transmisión" de la vigilancia). Solo cuenta lo transmitido en la vigencia de la instalación.

### Frenos contra la alerta falsa

- El silencio se mide con la llegada al servidor (`UltimaPosicion.FHRegistro`), no con la hora del equipo.
- Si en toda la flota no llega ninguna posición en 5 min (`SIN_REPORTE_INGESTA_MAX_MIN`), la falla es de Next o de RabbitMQ: no se abre nada.
- Una unidad que ya llevaba más de su umbral + 30 min (`SIN_REPORTE_AVISO_MAX_MIN`) al detectarse, por ejemplo al desplegar, se registra sin alerta: sale con `sinReporteDesde` pero sin alerta roja.
- `SIN_REPORTE_ENABLED=false` apaga todo.

## 34. Reporte de flota: unidades en movimiento con texto para WhatsApp (19/11/2026)

Reemplaza la vista legacy de Sion "Monitoreo — Reporte de Vehículos". En Next no hace falta capturar usuario y contraseña: se usa el JWT de la sesión. Mismo alcance que `GET /monitoreo/list`: los roles 1–5 y 8 ven todo, el 6 su cliente y sus hijos, y el 7 y el 9 solo las unidades asignadas. Solo incluye vehículos (tipo de producto 1).

### `GET /reporte-flota?situacion=movimiento`

`situacion` puede ser `movimiento` (por defecto), `detenida`, `sinReporte`, `sinPosicion` o `todas`. Filtra la lista; el `resumen` siempre cuenta todos los vehículos.

```json
{
  "generadoEn": "2026-11-19T18:00:00.000Z",
  "criterio": { "velocidadKmh": 5, "vigenciaMin": 15 },
  "resumen": { "total": 230, "enMovimiento": 41, "detenidas": 180, "sinReporte": 3, "sinPosicion": 6 },
  "unidades": [
    {
      "idInstalacion": 1234, "idCliente": 15, "cliente": "Paquetería y Carga…",
      "economico": "41", "placa": "NV4064B", "marca": "Nissan", "modelo": "NP300", "anio": 2022,
      "numeroSerie": "3N6…", "imei": "861923073491335", "idTipoDispositivo": 3,
      "situacion": "movimiento", "estado": 1, "velocidad": 62, "rumbo": 180,
      "ignicion": 1, "ignicionConfiable": false,
      "lat": 19.4, "lng": -99.1, "fechaHora": "…", "fhRegistro": "…", "sinReporteDesde": null,
      "direccion": "Av. Reforma, Juárez, Ciudad de México, Ciudad de México, 06600, México",
      "direccionPendiente": false,
      "mapaUrl": "https://maps.google.com/?q=19.4,-99.1",
      "mensaje": "*Unidad 41 circulando sobre Av. Reforma, …*\n\nPlacas: NV4064B | Nissan NP300 2022\nÚltima posición: 11:58\nVel: 62 km/h\nhttps://maps.google.com/?q=19.4,-99.1\n\nReporte generado: 19/11/2026, 12:00"
    }
  ]
}
```

- **En movimiento:** la última posición llegó hace 15 min o menos (`criterio.vigenciaMin`) y trae 5 km/h o más (`criterio.velocidadKmh`). La ignición no cuenta, porque varios AVL se quedan estacionados con `ignicion = 1`; el legacy los mostraba como "en ruta". Las tarjetas del resumen se arman con `resumen`.
- **Sin reporte:** tiene abierto un episodio de §33. **Sin posición:** nunca ha reportado en su vigencia.
- `GET /monitoreo/list` también trae ahora `anioVehiculo` en los vehículos.
- **`mensaje`:** es el texto para el botón "Copiar texto", con las negritas de WhatsApp (`*`). La línea de ignición solo aparece en TrackCam y TrackGas, porque en los AVL no es confiable.
- **`direccion`:** la resuelve el back con OpenStreetMap, guarda cada coordenada en caché y consulta como máximo una por segundo. Si `direccionPendiente` es `true`, la dirección todavía se está buscando y `mensaje` trae la coordenada en su lugar. Como una unidad en movimiento cambia de coordenada en cada consulta, mientras no haya avanzado más de 500 m desde la última dirección que se le encontró, sale esa y `direccionPendiente` va en `false`. Mientras haya pendientes, volver a pedir el listado cada ~10 s; las que ya se resolvieron llegan con su dirección. **No** pedir una por una todas las tarjetas: el límite de peticiones es de 100 por minuto por usuario.
- **Mapa de la imagen:** usar la llave de mapas que ya tiene el front. Las del HTML legacy no se deben copiar: quedaron expuestas en el código.

### `GET /reporte-flota/:idInstalacion`

Devuelve el mismo ítem, pero espera a tener la dirección. Sirve para "Copiar texto" o "Descargar imagen" de una tarjeta que todavía tiene `direccionPendiente`. Si la instalación no es de un vehículo responde 400; si está fuera del alcance, 404.

### Variables (back)

| Variable | Defecto | Qué hace |
|---|---|---|
| `REPORTE_FLOTA_VELOCIDAD_KMH` | 5 | Velocidad desde la que cuenta como en movimiento |
| `REPORTE_FLOTA_VIGENCIA_MIN` | 15 | Antigüedad máxima de la última posición para contar como en movimiento |
| `REPORTE_FLOTA_PRECARGA_MAX` | 30 | Tope de direcciones en cola (no crece aunque el front repita el listado) |
| `GEOCODIFICACION_ENABLED` | true | `false`: `direccion` siempre `null` |
| `GEOCODIFICACION_URL` | Nominatim público | Otro servidor compatible con Nominatim |
| `GEOCODIFICACION_INTERVALO_MS` | 1100 | Pausa entre consultas |

## 35. Correo libre y aviso masivo (20/11/2026)

Pedido de Lalo (`correos-libre-y-aviso-masivo.md`). Las rutas y los campos quedan **tal cual** el pedido. Código: `src/correos/`; tablas `AvisosMasivos` y `AvisosMasivosDestinatarios` (`deploy/sql/AvisosMasivos.sql`). `POST /incidentes/:id/enviar-correo` no cambia.

### `POST /correos/enviar` (roles 1–5)

`multipart/form-data` con `correos`, `asunto?`, `mensaje?`, `archivo?`, `origen` e `idReferencia?`.

- De 1 a 5 correos separados por coma. Uno solo va en Para; si son varios, van en **CCO**.
- `archivo`: PDF, JPG, PNG, WEBP, Word, Excel o CSV, máximo 10 MB, con su nombre original.
- Si el asunto viene vacío se usa "Aviso de Spring Telecom". Si el mensaje viene vacío se usa el texto por omisión del pedido, con o sin adjunto.
- Queda en bitácora (módulo Reportes): destinatarios, asunto, `origen`, `idReferencia` y el nombre del adjunto.
- Respuesta: `{ status: 'success', message: 'Correo enviado', data: { correos, adjunto } }`.

### `POST /correos/aviso-masivo` (roles 1–4)

`multipart/form-data` con `idUsuarios`, `asunto?`, `mensaje?` y `archivo?`.

- **Destinatarios:** usuarios activos que quien envía puede ver (mismo filtro que `GET /usuarios/list`), con un correo válido en `UserName`. Se quitan los correos repetidos. Los demás ids no reciben nada y se cuentan en `omitidos`.
- **Respuesta inmediata:** `{ status: 'success', message: 'Aviso en proceso de envío', data: { idEnvio, total, omitidos, lotes, minutosEstimados } }`. El envío sigue en segundo plano.
- **Envío:** por lotes en CCO, de 50 usuarios cada 60 s. Nadie ve los correos de los demás. Si un lote falla, se reintenta a los 15 min, hasta 4 veces. Si NextAPI se reinicia, el envío continúa donde se quedó.
- **Límites:**
  - Máximo **300 usuarios por aviso**. Si eligen más, responde 400 "Máximo 300 usuarios por aviso".
  - Máximo **2 avisos por usuario en una hora**. El tercero responde 429 con un `message` claro.
- **Avance:** `GET /correos/aviso-masivo/:idEnvio` regresa `{ total, omitidos, enviados, fallidos, pendientes, estatus: 'enviando' | 'terminado', detalleFallidos: [{ idUsuario, correo, error }] }`. Lo puede consultar quien mandó el aviso y los roles 1–3.
- **`UserName` es el correo:** el front lo puede usar así; el back de todos modos descarta los que no tienen forma de correo. No hay un campo `Correo` aparte.

### Por qué esos límites (cuenta de correo actual)

Next manda todo con una sola cuenta de Zoho Mail: altas de usuarios, órdenes de servicio, reportes y ahora estos avisos. Según los [límites publicados por Zoho](https://www.zoho.com/mail/help/adminconsole/rates-and-limits.html):

- Cada correo admite hasta **150 destinatarios externos** (Para + CC + CCO).
- Se pueden enviar entre **50 y 500 correos externos por hora**. El número cambia según la reputación de la cuenta y no hay un límite diario fijo.
- **Zoho no permite envíos masivos.** Si frena la cuenta, ésta deja de mandar **todo** hasta por una hora, no solo el aviso.

Con lotes de 50 cada minuto, un aviso de 300 usuarios son 6 correos y tarda unos 5 minutos. Para avisos más grandes o frecuentes conviene un servicio de envío masivo, como Zoho ZeptoMail o Amazon SES, que deja libre la cuenta de Next.

| Variable | Defecto | Qué hace |
|---|---|---|
| `AVISO_MASIVO_MAX` | 300 | Usuarios por aviso |
| `AVISO_MASIVO_LOTE` | 50 | Destinatarios por correo (CCO); tope 150 |
| `AVISO_MASIVO_PAUSA_SEG` | 60 | Pausa entre lotes |
| `AVISO_MASIVO_POR_HORA` | 2 | Avisos por usuario por hora |
| `AVISO_MASIVO_ESPERA_ERROR_MIN` | 15 | Espera antes de reintentar un lote que falló |

## 36. Asignación de instalaciones y Sin Transmisión por horas (20/11/2026)

### `POST /usuarios/asignacion/instalaciones`

- **Por qué fallaba:** el usuario 22 (Lord Logistic) tenía asignada la instalación 1000079, que se dio de baja el 19/10. `GET` de sus instalaciones la seguía devolviendo, el front la reenviaba con las demás y el back rechazaba la lista completa con 400.
- **Ahora:**
  - El listado de instalaciones asignadas solo trae instalaciones activas.
  - Si la lista trae una instalación que el usuario ya tenía y que se dio de baja o cambió de cliente, se quita en silencio.
  - Solo responde 400 por las instalaciones **nuevas** que no son válidas, y el `message` dice cuáles son: "Estas instalaciones no existen, no están activas o no pertenecen al cliente del usuario: 123, 456."
- **El front no tiene que cambiar nada.**

### `POST /consola/sin-transmision`: nuevo campo `horas`

- **Antes:** el corte mínimo era `dias: 1`, así que una unidad que dejó de transmitir hace 3 horas no aparecía. No se filtraba por ignición; el hueco era el corte de un día.
- **Ahora:** se puede mandar `horas` (1..8760) en lugar de `dias`. Por ejemplo, `{ "horas": 2 }` lista las unidades que no han transmitido en las últimas 2 horas, con el motor prendido o apagado.
- Si vienen los dos campos, manda `horas`. `{ "dias": 1 }` sigue funcionando igual.
- La respuesta agrega `horas`; `dias` llega en `null` cuando se pidió por horas.
- **Nota:** una unidad apagada que tiene el heartbeat largo puede tardar en reportar. Para "en el transcurso del día" conviene un corte de 1 a 2 horas.

### `POST /consola/sin-transmision`: se mide por la llegada al servidor (21/12/2026)

- **Antes:** `ultimaTransmision` era la hora que el equipo le puso a su última posición. Un equipo que descargaba posiciones guardadas, o que tenía el reloj mal, salía como «sin transmisión» aunque sí estaba transmitiendo.
- **Ahora:** `ultimaTransmision` es la hora en que llegó al servidor lo último que mandó (`FhRegistro`), el mismo criterio del reporte de flota (allá con 15 minutos, aquí con el corte pedido). La hora del equipo viene en el campo nuevo `ultimaPosicion`.
- **Nuevos totales:** `totalSinTransmitir` (transmitieron alguna vez y llevan más del corte sin hacerlo) y `totalNuncaTransmitieron` (nunca transmitieron en la instalación vigente: equipo sin activar o mal instalado). `total` sigue siendo la suma y `data` trae a las dos, con `nuncaTransmitio`.
- **El front debe mostrar las dos cifras por separado.** Son problemas distintos: falla de comunicación contra instalación pendiente.
- Los paneles de alarma no se cuentan: no mandan posiciones.

### Consola: solo alerta primaria, geocerca y paneles

- **Desde este despliegue,** solo abren incidente en Consola:
  - el estado 2 (alerta primaria: pánico, SOS, caída, colisión, volcadura, robo, encendido o desplazamiento ilegal);
  - el estado 8 (fuera de geocerca);
  - los paneles.
- **Ya no abren incidente:**
  - 3, alerta secundaria (en la TrackCam: falla o antena GNSS y sobrecupo);
  - 9, batería baja;
  - 10, falta de energía;
  - 11, alerta de movimiento.
- Esas posiciones se siguen guardando y se ven en el mapa y en el histórico con su estado.
- El incidente de falta de energía que estaba abierto se cierra a mano como cualquier otro.
- **El front no tiene que cambiar nada;** si tenía botones o filtros para 3, 9, 10 u 11 en Consola, ya no van a traer incidentes nuevos. La secundaria (3) volvió el 07/12/2026 y la falta de energía (10) el 30/12/2026 (§39).

## 37. Paro de motor de los Suntech desde Next (03/12/2026)

Hasta hoy el paro se mandaba por SMS desde fuera de Next. Ahora se manda desde la ficha del vehículo para los rastreadores **Suntech** (la mayoría de la flota AVL: ST4315, ST4315B, ST3340, ST4345, ST210…). Los Syrus y Stepp todavía no.

### Botones (roles 1–5; nunca el cliente)

- En la ficha de la instalación, **"Activar paro"** y **"Quitar paro"**. Mostrarlos solo si `GET /instalaciones/:id/paro` responde 200 (si el equipo no es Suntech responde 400: ocultar la sección).
- Cada botón abre un diálogo de confirmación con **motivo obligatorio** (5 a 255 caracteres, p. ej. "Robo reportado por el cliente, folio 1234") y el texto: *"El motor del vehículo se va a cortar. ¿Continuar?"* (o *"…se va a liberar…"*).
- `POST /instalaciones/:id/paro` con `{ accion: 'activar' | 'quitar', motivo }`.
- **Si responde 409 con `codigo: 'EN_MOVIMIENTO'`:** el vehículo va arriba de 20 km/h. Mostrar el `message` (trae la velocidad) y un segundo botón de confirmación ("Activar de todos modos"); si lo acepta, repetir el POST con `confirmarEnMovimiento: true`. Queda registrado.

### Estado y seguimiento

- `GET /instalaciones/:id/paro`:
  - `data.paro`: `{ activo, desde, actualizado }`. Es lo que **reporta el equipo** en su salida 1, así que también refleja los paros mandados por SMS. `null` = el equipo aún no lo reporta: mostrar "Sin dato".
  - Con `activo: true`, mostrar en la ficha (y si se puede en el mapa) un distintivo rojo **"Paro activo desde …"**.
  - `data.comandos`: los últimos 50, con `estatus`, `accion`, `motivo`, `usuario`, `enMovimiento` y las fechas de siempre.
- El avance llega por Socket.IO como el de los comandos del reloj (§25): `comando:actualizacion` en `/monitoreo`. Al llegar `confirmado` o `fallido`, volver a pedir `GET …/paro`.
- Estatus: `pendiente`/`publicado` → `recibido` → `enviado` → **`confirmado`** (el equipo lo aplicó; `resultado.salida1` dice cómo quedó la salida). `fallido` trae el motivo en `detalle` (p. ej. "La salida 1 del equipo no está configurada"). **`vencido`**: el equipo no se conectó en 10 minutos; mostrar "No llegó al equipo: está apagado o sin señal" y dejar reintentar.

## 38. Alertas atendidas: dejan de contar en el header sin perder las nuevas (03/12/2026)

Respuesta a "Alertas atendidas: que dejen de contar en el header" (Lalo, 03/12). Cada ítem de `GET /monitoreo/list` y de `monitoreo:actualizacion` trae ahora:

```json
{ "alertaAtendida": true, "alertaAtendidaEn": "2026-11-30T14:31:51.000Z", "idIncidenteAlerta": 122,
  "alertaAtendidaPor": null, "alertaComentario": null }
```

- **Regla del front:** no contar ni sonar en los botones del header (`flota[...]`, `panels`) los registros con `alertaAtendida === true`. Con `false`, `null` o sin el campo, se cuenta y suena como hoy. El producto sigue mostrando su estado real en el mapa, el detalle, Vehículos En Ruta y Consola.
- `alertaAtendidaEn` va en el mismo formato que `fechaHora`.

### Caso A: 2 (alerta primaria), 8 (fuera de geocerca) y pánico de panel

- Se atiende **cerrando el incidente** en Consola. El reporte por correo solo se manda con el incidente cerrado, así que "cerrado o con correo" es lo mismo.
- Es por episodio:
  - **GPS:** el último incidente de esa alerta (mismo IMEI y estado, y mismo evento si es SOS, caída, colisión…) está cerrado y la unidad no salió del estado desde que empezó.
  - **Panel:** el último incidente de pánico del panel está cerrado y se cerró después de su `ultimoEventoAlarma`.
- Una alerta nueva abre otro incidente y vuelve a contar.
- No hay botón nuevo en Monitoreo.

### Caso B: 9 y 11 (no abren incidente)

- Botón **"Enterado"** en las filas del modal de Batería Baja y Alertas (movimiento). La secundaria (3) y la falta de energía (10) se atienden en Consola. Lleva confirmación (Swal) y comentario opcional (máx. 500). Con selección múltiple, va todo en una sola llamada.
- `POST /monitoreo/alertas/enterado` (roles 1–5):

  ```json
  { "items": [{ "idInstalacion": 1234, "estado": 9 }], "comentario": "Se llamó al cliente, unidad en taller" }
  ```

  - Responde `data: [{ idInstalacion, estado, ok, motivo? }]`. Si la unidad ya cambió de estado, ese ítem regresa `ok: false` con el `motivo`: mostrarlo; la fila nueva sigue contando.
  - El back resuelve el episodio y es idempotente.
- **Pestaña "Revisadas"** en el mismo modal: las filas con `alertaAtendida === true`, con `alertaAtendidaPor`, `alertaAtendidaEn` y `alertaComentario`.
- **Vuelve a contar** cuando la unidad sale del estado y vuelve a entrar, o cambia a otro estado de alerta.
- El recordatorio (que vuelva a contar a las N horas del Enterado) está apagado. Se prende con `ALERTAS_REVISADAS_RECORDAR_HORAS` si operación lo pide.

### Socket.IO (`/monitoreo`, mismas salas que `monitoreo:actualizacion`)

- **`monitoreo:alerta-atendida`** → `{ idInstalacion, idTipoProducto, estado, idEventoAlarma, alertaAtendidaEn, idIncidenteAlerta, alertaAtendidaPor, alertaComentario }`. Sale al cerrar el incidente o al dar Enterado, **solo si es la alerta actual** de la instalación. Al recibirlo, marcar ese registro como atendido y quitarlo del contador.
- Si se cierra un incidente viejo y la unidad ya tiene otra alerta, o si se reabre el incidente, llega el ítem por `monitoreo:actualizacion` con `alertaAtendida: false`: se vuelve a contar.
- `consola:incidente-cerrado` sigue igual; no usarlo para el header, porque no dice si es la alerta actual.

### Lo que no cambia

Qué alertas abren incidente, la Consola, los seguimientos, los webhooks, `estado`, `Posiciones`, `UltimaPosicion` y los triggers. Las tarjetas al centro y el sonido de alertas nuevas siguen igual.

## 39. «Falta de energía» vuelve a Consola (30/12/2026)

Decisión de Israel del 30/12/2026; cambia la del 20/11 solo para el Estado 10. Batería baja (9) y movimiento (11) siguen con «Enterado». Los paneles no cambian: su falla de corriente no abre incidente.

- **Consola:** cuando la unidad entra en Estado 10 se abre un incidente («Alerta automática: Falta de energía») y sale `consola:incidente`, igual que con las demás alertas. Si ya hay uno abierto del Estado 10, la alerta entra como seguimiento.
- **Header:** se atiende cerrando el incidente. Quitar el botón «Enterado» del modal de Falta De Energía **después** de que este cambio esté activo en NextAPI.
- `POST /monitoreo/alertas/enterado` con `estado: 10` responde ese ítem con `ok: false` y el `motivo`; los demás ítems se procesan.
- **Transición:** una unidad que ya estaba en 10 no abre incidente hasta que salga y vuelva a entrar. El «Enterado» que se le dio antes sigue valiendo mientras dure esa alerta.
