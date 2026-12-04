# Contrato NextAPI ↔ NextApp, fase (a): migrar lo actual

**Versión:** aprobada por Israel el 04/12/2026.
**Responsables:**
- Back: sesión "socket - next" (NextAPI, en `dev-isra`).
- App y push: sesión "nextApp - pushNotifications - sionAPILegacy".

**Alcance:** la app actual (Inicio, Vehículos/Personas/Activos, detalle, recorrido, geocercas, dirección y notificaciones) deja sionAPI y pushNotifications-sobre-SionDev y pasa a NextAPI.

**Fuera de (a):**
- paneles (d);
- TrackCam (b);
- paro (c);
- segundo factor.

**Datos y permisos:** la app no calcula nada que Next ya calcule.
- Estado, ignición y geocercas vienen de NextAPI.
- Los permisos los aplica el back. El rol 6 ve su cliente y sus hijos; el rol 9, solo lo que tiene asignado.

---

## 0. Generales

| Tema | Valor |
|---|---|
| **App** | `https://nextapp.springtelecom.mx/`, en la raíz (`--base-href /`). Rutas con hash (`/#/activity`) |
| **API** | `https://nextapp.springtelecom.mx/api/…`, el mismo origen de la app. Nginx del subdominio → `127.0.0.1:3004/api/` (B9). Sin CORS y sin depender de dónde viva el web de Next |
| **Socket.IO** | Origen `https://nextapp.springtelecom.mx`, `path: /socket.io/` (constante de build propia en la app, separada del path del API), namespace `/monitoreo` |
| **Auth** | `Authorization: Bearer <token>` (access token de 1 h). El socket recibe el token en `auth: { token }` |
| **Fechas** | Con la sesión de la app (`cliente: "nextapp"`, HTTP y socket), todas las fechas llegan en ISO 8601 con su zona real: `2026-12-04T15:26:02.000-06:00` (hora de México). El web sigue recibiendo la `Z` de siempre. El `fecha` del histórico es hora de pared sin zona. Los parámetros de consulta del histórico van en hora de pared, `YYYY-MM-DD HH:mm:ss`. `occurredAt` de los avisos de push es UTC real (`Z`) |
| **Caché** | Todas las respuestas de `/api` llevan `Cache-Control: no-store` (B3). La app conserva su cache-buster |
| **Errores** | `401` token vencido o inválido · `403` rol sin permiso · `404` fuera de su alcance o inexistente · `400` parámetros inválidos · `429` throttle. El cuerpo trae `{ statusCode, message }` |
| **Roles con acceso a la app** | 6 y 9. Otros roles pueden entrar, pero la app es para cliente; si un rol 1–5 entra, ve toda la flota (no se recomienda) |

**Validación:** el parser de la app acepta alias, así que un nombre equivocado queda nulo sin avisar. En el piloto se compara **valor contra valor** con el web de Next para el mismo usuario, no solo que la pantalla cargue.

---

## 1. Sesión

### 1.1 Login
`POST /api/login?Nombres=NXT`

```json
{ "userName": "usuario@cliente.mx", "password": "••••••••", "cliente": "nextapp" }
```

Respuesta 200:
```json
{ "token": "<access JWT>", "refreshToken": "<refresh JWT>", "expiresIn": 3600 }
```

- **`cliente: "nextapp"`** (B1): la sesión de refresh dura **7 días** y se renueva con cada uso. Sin ese campo dura 8 h, como el web.
- **`expiresIn`** (B1, se agrega al login): segundos de vida del access token.
- **Throttle:** 5 intentos por minuto por usuario. Con credenciales inválidas responde `401` "Credenciales inválidas", sin decir si existe el usuario.
- **Requisitos para entrar:** usuario activo, cliente activo y la solución `NXT` asignada. Es el mismo usuario y la misma contraseña del web.

### 1.2 Perfil
`GET /api/login/me`

```json
{
  "id": 1234, "nombre": "Ana", "apellidoPaterno": "Pérez", "apellidoMaterno": "",
  "idCliente": 22, "nombreCliente": "Transportes X", "logotipo": "https://…",
  "telefono": "", "fotoPerfil": "", "userName": "ana@cliente.mx",
  "rol": { "id": 6, "nombre": "Cliente" }, "permisos": [{ "idPermiso": 3 }],
  "ultimoLogin": "…", "fechaCreacion": "…"
}
```

La app lo pide justo después del login y al reabrir con una sesión guardada. `userName` es el correo; no hay un campo `correo` aparte.

### 1.3 Refresh
`POST /api/login/refresh`

Petición:
```json
{ "refreshToken": "…" }
```

Respuesta 200:
```json
{ "token": "…", "refreshToken": "…", "expiresIn": 3600 }
```

- **Rotación:** cada refresh entrega un `refreshToken` nuevo y el anterior queda revocado.
- **Gracia de 30 s** (B2): un `refreshToken` recién rotado sigue aceptándose durante 30 s y entrega su propio par nuevo. Esto cubre las pestañas que renuevan al mismo tiempo. Pasados los 30 s, el token viejo responde `401`.
- **La duración se hereda:** una sesión `nextapp` sigue durando 7 días en cada rotación.
- **`401` en refresh:** la app limpia la sesión y manda al login.
- **En la app:** se enciende con `--dart-define=AUTH_REFRESH_PATH=/api/login/refresh`.

### 1.4 Logout
`POST /api/login/logout`

```json
{ "refreshToken": "…" }
```

Revoca la sesión de refresh. Antes de salir, la app debe dar de baja su suscripción de push (§6.2).

---

## 2. Flota: última posición

### 2.1 Lista
`GET /api/monitoreo/list`

- Responde `{ "posicion": [ … ], "puntos-interes": [ … ] }`, **sin** el envoltorio `data`.
- La lista ya viene filtrada por los permisos del usuario. La app ignora `puntos-interes` en (a).

**Campos comunes a todos los ítems:**

| Campo | Tipo | Uso en la app |
|---|---|---|
| `idInstalacion` | number | **Llave** del ítem: ruta de detalle, merge del socket y destino de los avisos |
| `idProducto` | number | **Nuevo (B4).** Id del vehículo, persona o activo |
| `idTipoProducto` | number | **Pestaña:** 1 Vehículos, 2 Activos, 4 Personas. El 3 (panel) se ignora en (a) |
| `idTipoDispositivo`, `codigoTipoDispositivo`, `nombreTipoDispositivo` | number / string | **Tarjeta e ícono.** Códigos actuales de `CatTipoDispositivo`: `AVL`, `RASTREADOR`, `TELEFONO`, `RELOJ INTELIGENTE`, `TRACKCAM`, `TRACKGAS`, `PANEL`. La app usa el **código** y nunca el id. Un código desconocido se muestra con la tarjeta genérica de su producto |
| `imagen` | string \| null | **Nuevo (B4).** Foto del vehículo (`Vehiculos.Foto`), de la persona o del activo |
| `cliente` | string | Nombre del cliente dueño |
| `economico` | string \| null | Etiqueta corta |
| `imei` | string | Siempre texto, nunca número (algunos IMEI empiezan con ceros) |
| `lat`, `lng` | number \| null | **`null` = sin GPS válido.** No se dibuja marcador; la app muestra "Sin ubicación". Nunca inventar una posición |
| `fechaHora` | ISO con `-06:00` | Última posición |
| `velocidad`, `direccion` | number \| null | km/h y grados |
| `estado` | number \| null | Catálogo de Next 0–11 (§2.3) |
| `ignicion` | 0 \| 1 \| null | **`null` = sin dato.** No es "apagado" |
| `movimiento` | 0 \| 1 \| null | En movimiento. Sustituye a `estaEnMovimiento` |
| `bateria`, `alimentacion`, `gps`, `gsm` | number \| null | Personas y activos |
| `geocercas` | string \| null | Nombres separados por coma (`"Planta Norte, Patio"`). El detalle de cada geocerca está en §4 |
| `detenidoDesde` | ISO \| null | Desde cuándo está detenido (estados 4/5/6) |
| `sinReporteDesde` | ISO \| null | Si la unidad no está reportando, desde cuándo |

**Campos propios de cada producto:**
- **Vehículo (1):** `placa`, `marca`, `modelo`, `colorVehiculo`, `numeroSerieVehiculo`, `anioVehiculo`.
- **Persona (4):** `persona` (nombre), `fotoPersona`, `numeroSerie`, `modelo`, `marca`.
- **Activo (2):** `descripcion`, `numeroSerie`, `modelo`, `marca`.

### 2.2 Correspondencia con lo que lee la app hoy

| Hoy (sionAPI) | NextAPI |
|---|---|
| `id` | `idInstalacion` |
| `imeiFk` / `imei` | `imei` (texto) |
| `placas` | `placa` |
| `color` | `colorVehiculo` |
| `numeroSerie` (vehículo) | `numeroSerieVehiculo` |
| `descripcion` (vehículo) | No hay. Usar `economico` / `placa` / `marca modelo` |
| `nombre` | `economico`, o `persona` en Personas |
| `fechaHoraUltimaPosicion` / `fechaHora` | `fechaHora` (ahora ISO UTC) |
| `estaEnMovimiento` | `movimiento === 1` |
| `geocercas: [{id,nombre}]` | `geocercas: "A, B"` (texto) |
| `imagen` | `imagen` (B4) |
| Pestaña Teléfonos | Personas (`idTipoProducto` 4), que incluye teléfonos y relojes |

### 2.3 Estado (catálogo de Next)

| Estado | Significado |
|---|---|
| 0 | Detenido |
| 1 | En movimiento |
| 2 | Alerta primaria (pánico, SOS, caída) |
| 3 | Alerta secundaria |
| 4 / 5 / 6 | Detenido más de 30 / 60 / 90 min |
| 7 | Exceso de velocidad |
| 8 | Fuera de geocerca |
| 9 | Batería baja |
| 10 | Falta de energía |
| 11 | Alerta de movimiento |

En Next el 8 sí llega guardado; en Sion no llegaba.

### 2.4 Tiempo real
Socket.IO, namespace `/monitoreo`.

- **Al conectar:** `conexion:lista` → `{ idsInstalaciones: number[], posicion: [...], "puntos-interes": [...] }`. Trae la misma forma que §2.1 y **reemplaza** la lista en memoria.
- **Después:** `monitoreo:actualizacion` → **un** ítem con la misma forma que `posicion[]`. Se hace merge por `idInstalacion`.
- **Opcionales:** `monitoreo:sin-reporte` y `monitoreo:reporte-recuperado`, con `{ idInstalacion, … }`.
- **Token inválido:** el servidor **desconecta**; no existe el evento `auth:error`. Si la desconexión viene del servidor, la app renueva el token (§1.3) y reconecta con el nuevo. Si falla, manda al login.
- **Al renovar el token:** el socket conectado sigue funcionando. La app usa el token nuevo en la siguiente reconexión.
- **Reconexión:** cada vez que reconecta llega de nuevo `conexion:lista`.
- **`conexion:consola`:** no se envía si el handshake trae `auth: { token, cliente: "nextapp" }` (B5). La app no lo necesita y pesa.

---

## 3. Recorrido (histórico)
`GET /api/monitoreo/:idInstalacion/historico?fechaInicio=2026-12-04 00:00:00&fechaFinal=2026-12-04 23:59:59`

- Responde `{ "totalDistancia": 12.34, "posiciones": [ … ] }`, ordenado **del más reciente al más antiguo**.
- **Cada punto:** `id`, `fecha` (hora de pared, `2026-12-04T13:30:12`), `fechaHora` (ISO con `-06:00`), `lat`, `lng`, `velocidad`, `direccion`, `ignicion`, `estado`, `idEvento`, `nombreEvento`, `bateria`, `totalDistancia` (km acumulados) y `rutaFoto…`/`rutaVideo…` (para (b), hoy se ignoran).
- **Rango:**
  - con rol 6 o 9, el máximo es **31 días** (B6); si se pasa, responde `400`;
  - si la fecha inicial es mayor que la final, también `400`.
- **"Hoy":** la app manda `00:00:00` a la hora actual.
- **Fuera de su alcance:** `404`. Paneles: `400`.
- **Solo coordenadas medidas:** no hay puntos inventados. Un punto sin GPS no llega en el histórico.

---

## 4. Geocercas
`GET /api/geocercas/list`

Responde `{ "data": [ … ] }`. Cada geocerca:

```json
{
  "id": 5, "nombre": "Planta Norte", "descripcion": "…", "estatus": 1,
  "vehiculos": [{ "idProducto": 812, "idInstalacion": 1000192, "…": "…" }],
  "geocerca": { "type": "Polygon", "coordinates": [[[-99.1783, 18.7841], [-99.1782, 18.7829], "…"]] }
}
```

- **`geocerca` es GeoJSON**, con coordenadas `[lng, lat]`. La app las voltea a `{latitud, longitud}`.
- **Para un solo vehículo:** `GET /api/geocercas/list?idProducto=812`.
- **`idsProducto`, `idProducto` e `idInstalacion`** al nivel de la geocerca son de compatibilidad. Usar `vehiculos[]`.

---

## 5. Dirección de un punto (nuevo, B7)
`GET /api/geocodificacion/reversa?lat=18.87&lng=-99.22`

- Requiere JWT.
- Responde:
  ```json
  { "address": "Av. … 100, Col. …, Cuernavaca", "full": "…" }
  ```
- Sin resultado: `{ "address": null }`.
- **Comportamiento:** es la misma geocodificación del web (Nominatim con caché). Tiene throttle por usuario; la app la pide solo al abrir el detalle, no por cada marcador.

---

## 6. Notificaciones (motor push aparte)

### 6.1 Eventos que publica NextAPI (B8)

- **Exchange:** `telemetry.notificaciones` (topic), routing key `notificacion.<type>`. NextAPI lo declara (con `NOTIFICACIONES_APP_ENABLED=true`).
- **Cola:** `telemetry.notificaciones.push` (la declara NextAPI; TTL 10 min, tope 10 000, `drop-head`). Push la consume en modo pasivo con el usuario `sock_push` (solo lectura de esa cola), por `mq.springtelecom.mx:5671` con TLS.
- **`occurredAt`:** ISO 8601 UTC del momento en que Next detectó el aviso. La hora de pared de la posición, si hace falta, va en `data`.

```json
{
  "eventId": "uuid-v4",
  "occurredAt": "2026-12-04T20:26:54.000Z",
  "type": "ignicion.on",
  "recipients": [1234, 5678],
  "device": {
    "idInstalacion": 1000192, "idProducto": 812, "kind": "vehiculo",
    "codigoTipoDispositivo": "AVL", "label": "Barajas"
  },
  "deepLink": "/vehicle/1000192",
  "position": { "lat": 18.87, "lng": -99.22, "velocidad": 0 },
  "data": { "idPosicion": 3804317, "estado": 6 }
}
```

- **`recipients`:** ids de usuarios de Next con rol **6 o 9** que pueden ver esa instalación (los mismos permisos de `/monitoreo/list`). Monitoreo no recibe push.
- **`kind`:** `vehiculo` | `persona` | `activo`.
- **`label`:** el económico, la placa o el nombre de la persona. Push compone `title`/`body` con él. Si algún día llega `body`, ese manda.
- **Entrega "al menos una vez":** push deduplica por `eventId` y descarta lo que tenga más de **10 min** (`occurredAt`) para no mandar avisos viejos después de un reinicio.

| `type` | Cuándo lo publica Next |
|---|---|
| `alerta.primaria` | Se abre un incidente por estado 2 (pánico, SOS, caída). Trae `data.idIncidente` |
| `geocerca.salida` | Sale de una geocerca (mismo punto del webhook `geocerca.salida`) |
| `detenido.30` / `detenido.60` / `detenido.90` | Pasa a estado 4 / 5 / 6 |
| `exceso.velocidad` | Entra a estado 7 (solo en la transición, no en cada posición) |
| `ignicion.on` / `ignicion.off` | Cambia `Ignicion` contra la posición anterior. `null` no cuenta como cambio |

Las 6 familias que hoy ofrece la app (`panic`, `geofence`, `stopped_over_threshold`, `excess_speed`, `ignition_on/off`) quedan cubiertas.

### 6.2 Suscripciones (en el motor push)

- **`POST /subscriptions`** con el Bearer de Next:
  ```json
  { "endpoint", "keys": { "p256dh", "auth" }, "types": [...] }
  ```
  - Push valida el JWT con `GET /api/login/me` (NextAPI firma con HS256 y el secreto **no** se comparte) y toma `id` y `rol` de la respuesta. Roles distintos de 6 y 9 → 403.
  - Rutas públicas: `/api/push/subscriptions` y `/api/push/vapid-public-key`. Nginx quita el prefijo `/api/push`.
  - **La app ya no manda `imeis[]`, y push no acepta `userId` en el cuerpo.**
- **Preferencias por suscripción, como hoy:** apagar un tipo en un teléfono no afecta a otras sesiones ni a monitoreo.
- **Transición:** push acepta la forma vieja (`imeis[]`) solo para las suscripciones de la app vieja, hasta el corte.
- **`DELETE /subscriptions`** al cerrar sesión.
- **Un solo par VAPID** para los dos orígenes (las llaves no dependen del origen). No se rotan.
- **Publicación:** push se publica en el mismo subdominio, `https://nextapp.springtelecom.mx/api/push/…`, proxy al servicio. Así la app no tiene que ir a otro origen, y `/push/` queda libre para el scope del service worker.

---

## 7. Cambios en NextAPI (los hace "socket - next")

| # | Cambio | Riesgo para el web |
|---|---|---|
| B1 | `cliente: "nextapp"` en el login → refresh de 7 días heredado en la rotación (columna `Cliente` en `RefreshSessions`). `expiresIn` en la respuesta del login | Ninguno: sin el campo, igual que hoy |
| B2 | Gracia de 30 s en `/login/refresh` (columna `RevokedAt` + ventana) | Bajo. El web también deja de cerrar sesión por pestañas simultáneas |
| B3 | `Cache-Control: no-store` en todas las respuestas de `/api` | Bajo: el web ya pide datos frescos |
| B4 | `idProducto` e `imagen` en el ítem de `/monitoreo/list` y del socket | Ninguno (campos nuevos) |
| B5 | Handshake `cliente: "nextapp"` sin `conexion:consola` | Ninguno |
| B6 | Tope de 31 días en el histórico para los roles 6 y 9 | Bajo: el web de cliente tendría el mismo tope. Operación (1–5) sin tope |
| B7 | `GET /api/geocodificacion/reversa` con JWT | Ninguno |
| B8 | Eventos `notificacion.*` en RabbitMQ con destinatarios (`NOTIFICACIONES_APP_ENABLED`, apagado por omisión) | Ninguno: es un publicador más. Si RabbitMQ no está, el aviso se pierde (no hay outbox): un aviso viejo ya no sirve |
| B9 | Nginx de `nextapp.springtelecom.mx`: `/` sirve la app; `/api/push/` → motor push; `/api/` y `/socket.io/` → NextAPI; `build_info.json` y `push-sw.js` con `no-store` | Ninguno. Lo corre Israel con los comandos que le paso |
| B10 | Login con PIN solo para el rol 7 (los demás roles usan el PIN solo para confirmar acciones) | Revisar antes que ningún rol distinto al 7 entre con PIN hoy |
| B12 | Fechas con su zona real para la sesión de la app (interceptor HTTP + salas `app:instalacion:<id>` en el socket) | Ninguno: el web no cambia |
| B11 | Aparte: `/productos/vehiculos/list` filtra a los roles 7 y 9 por sus asignaciones | Error actual del web; se corrige solo |

Cada cambio lleva pruebas. Van a `dev-isra` y se despliegan con los comandos en orden para Israel.

---

## 8. Piloto y criterio de salida de (a)

1. **Usuario de prueba con rol 6** en un cliente de prueba, con un vehículo, un teléfono, un reloj y un activo reales, por ejemplo el Suntech 2300000858 y el reloj FA100S.
2. **Comparación valor contra valor**, app contra web de Next, para el mismo usuario:
   - lista;
   - última posición;
   - recorrido de un día;
   - geocercas;
   - dirección.
3. **Sesión:**
   - dos pestañas abiertas pasando la hora no sacan al usuario;
   - después de 7 días sin usar la app, pide login.
4. **Push:** un encendido real del 2300000858 llega al teléfono del usuario de prueba, y no le llega a un usuario de otro cliente.
5. **Piloto con 2 o 3 clientes reales.** Después, el banner en la dirección vieja.
