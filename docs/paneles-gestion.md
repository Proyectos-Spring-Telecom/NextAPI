# Gestión de paneles de alarma — nivel 1 (contrato)

10/12/2026. Rama `dev-isra`. SQL: `deploy/sql/PanelesGestion.sql`.

**Qué es:** datos que Next guarda de cada panel para que monitoreo y el cliente entiendan los eventos: nombres de zonas, quién es cada código de usuario del teclado, a quién llamar, qué hacer ante cada alarma y a qué hora debe armarse.

**Qué no es:** no se le manda nada al panel. El canal SIA (springPanel) es de un solo sentido: el panel reporta y Next confirma. Armar, desarmar, anular zonas o cambiar códigos desde Next es el nivel 2 (otro canal con el panel) y queda fuera.

**El modo del panel es un estado, no una configuración.** «Desarmado», «Armado en casa» y «Armado total» son el último armado o desarmado que reportó el panel (`OP`, `NL`, `CL`), hecho por alguien desde el teclado o la app del panel. Si el panel deja de reportar aperturas y cierres, la tarjeta se queda con el último modo conocido: por eso el detalle trae `armadoDesde` y, con este contrato, `armadoPorNombre` y el aviso `sinArmadoReciente`.

Convenciones: las de `docs/contratos.md`. camelCase, fechas ISO con `-06:00`, `:id` = `PanelAlarma.IdDispositivo`. Alcance igual que `GET /alarmas/paneles/:id` (403 fuera del alcance por cliente; 404 si el rol 7/9 no tiene asignada la instalación).

## 1. Permisos

| | Leer | Editar |
|---|---|---|
| Zonas y usuarios del panel | Todos los que ven el panel | Roles 1–5; el cliente (6) en su propio panel solo con `ConfigPanelApp` |
| Contactos | Roles 1–5 y el cliente (6) | Roles 1–5; el cliente (6) solo con `ConfigPanelApp` |
| Procedimientos | Roles 1–5 | Roles 1–5 |
| Horario esperado | Roles 1–5 y el cliente (6) | Roles 1–5; el cliente (6) solo con `ConfigPanelApp` |

Roles 7 (operador) y 9 (usuario) solo leen zonas y usuarios del panel (los ven en sus tarjetas y eventos). Monitoreo (5) lee todo pero no edita: lo cambia el jefe de monitoreo (4) o administración.

## 2. Leer todo de un panel

`GET /alarmas/paneles/:id/configuracion`

```json
{
  "idPanel": 1000002,
  "zonas": [
    { "zona": 2, "nombre": "Botón de pánico recepción", "tipo": "panico", "ubicacion": "Planta baja, junto a caja",
      "nombrePanel": "Boton_A", "ultimoEvento": "2026-12-09T17:57:28-06:00" }
  ],
  "usuarios": [
    { "codigo": 622, "nombre": "Juan Pérez", "puesto": "Encargado", "telefono": "7771234567",
      "ultimoEvento": "2026-11-23T08:49:13-06:00" }
  ],
  "contactos": [
    { "id": 15, "orden": 1, "nombre": "Juan Pérez", "relacion": "Encargado", "telefono": "7771234567",
      "telefonoAlterno": null, "notas": "Contesta de 8 a 20 h" }
  ],
  "procedimientos": [
    { "tipo": "panico", "tipoEtiqueta": "Pánico", "instrucciones": "Llamar al encargado; si no contesta, policía." }
  ],
  "horario": {
    "toleranciaMin": 15,
    "dias": [ { "dia": 1, "diaEtiqueta": "Lunes", "horaArmado": "21:00", "horaDesarmado": "07:00" } ]
  },
  "sinNombre": {
    "zonas": [ { "zona": 5, "nombrePanel": "Repetidor_DD1003", "ultimoEvento": "2026-10-20T14:00:12-06:00" } ],
    "usuarios": [ { "codigo": 502, "ultimoEvento": "2026-10-01T16:47:24-06:00" } ]
  }
}
```

- `zonas` y `usuarios`: los que ya tienen nombre en Next. `nombrePanel` es el nombre que el panel manda en sus eventos (puede no venir); `ultimoEvento` sale de `EventoAlarma`.
- `sinNombre`: zonas y códigos que aparecieron en eventos de los últimos 90 días y todavía no tienen nombre en Next. Es la lista para llenar.
- Las secciones que el rol no puede leer vienen como `null` (no se omiten).
- `horario.dias` trae solo los días configurados; sin horario, `dias: []`.

## 3. Editar

Todas responden el objeto editado (200) o `204` al borrar. Errores: `400` validación, `403` sin permiso de edición o fuera del alcance, `404` panel inexistente.

| Método y ruta | Cuerpo | Notas |
|---|---|---|
| `PUT /alarmas/paneles/:id/zonas/:zona` | `{ nombre, tipo?, ubicacion? }` | Crea o reemplaza. `nombre` 1–60, `tipo` del catálogo (§5) |
| `DELETE /alarmas/paneles/:id/zonas/:zona` | — | Vuelve a mostrarse el nombre del panel o «Zona N» |
| `PUT /alarmas/paneles/:id/usuarios/:codigo` | `{ nombre, puesto?, telefono? }` | Crea o reemplaza. `telefono` 10 dígitos |
| `DELETE /alarmas/paneles/:id/usuarios/:codigo` | — | |
| `POST /alarmas/paneles/:id/contactos` | `{ nombre, relacion?, telefono, telefonoAlterno?, notas? }` | Se agrega al final. Máximo 10 |
| `PATCH /alarmas/paneles/:id/contactos/:idContacto` | mismos campos, parciales | |
| `PUT /alarmas/paneles/:id/contactos/orden` | `{ ids: [15, 12, 18] }` | Todos los contactos activos, en el orden nuevo |
| `DELETE /alarmas/paneles/:id/contactos/:idContacto` | — | Baja lógica |
| `PUT /alarmas/paneles/:id/procedimientos/:tipo` | `{ instrucciones }` | 1–2000 caracteres. `tipo` del catálogo (§5) |
| `DELETE /alarmas/paneles/:id/procedimientos/:tipo` | — | |
| `PUT /alarmas/paneles/:id/horario` | `{ toleranciaMin, dias: [{ dia, horaArmado, horaDesarmado }] }` | Reemplaza la semana completa. Horas `HH:mm` o `null`. `toleranciaMin` 0–120 |

## 4. Lo que cambia en lo que ya existe

Sin campos quitados; solo se agregan.

**Panel** (`GET /alarmas/paneles`, `/alarmas/paneles/:id` y el ítem de inmueble de `/monitoreo/list`):

| Campo nuevo | Qué es |
|---|---|
| `armadoPorNombre` | Nombre del usuario del panel que armó o desarmó (`armadoPor`); `null` si no tiene nombre en Next |
| `alarmaNombreZona` | Ya existía; ahora usa primero el nombre de Next, luego el del panel, luego «Zona N» |
| `sinArmadoReciente` | `true` si el último armado o desarmado tiene más de 7 días (con o sin horario). La app muestra «Sin reporte de armado desde {armadoDesde}» junto al modo: puede que nadie arme o que el panel haya dejado de reportar aperturas y cierres |
| `fueraDeHorario` | `{ tipo: 'no_armado' \| 'desarmado_temprano', desde, horaArmado, horaDesarmado, toleranciaMin }` o `null` (sin horario o dentro de él). `desde` con el mismo formato que `armadoDesde`. Ver §6 |

**Evento** (`GET /alarmas/eventos`, `/alarmas/eventos/:id`, `ultimoEvento` de `/alarmas/ultimos-eventos` y de `/monitoreo/list`, y el evento nuevo del socket `/alarmas`):

| Campo nuevo | Qué es |
|---|---|
| `nombreZona` | Mismo orden: Next, panel, «Zona N» |
| `usuarioNombre` | Nombre del código de usuario, o `null` |

**Consola (incidente de panel):** `GET /incidentes/:id` (roles 1–5) trae `panel: { idPanel, contactos, procedimiento }` (el del tipo de la alarma o, si no hay, el `general`), para que monitoreo los tenga a la vista al atender.

## 5. Catálogos

`GET /alarmas/catalogos` →

```json
{
  "tiposZona": [ { "clave": "panico", "etiqueta": "Botón de pánico" }, { "clave": "intrusion", "etiqueta": "Intrusión" },
                 { "clave": "incendio", "etiqueta": "Incendio" }, { "clave": "sirena", "etiqueta": "Sirena" },
                 { "clave": "repetidor", "etiqueta": "Repetidor" }, { "clave": "otro", "etiqueta": "Otro" } ],
  "tiposProcedimiento": [ { "clave": "general", "etiqueta": "General" }, { "clave": "panico", "etiqueta": "Pánico" },
                          { "clave": "intrusion", "etiqueta": "Intrusión" }, { "clave": "energia", "etiqueta": "Corte de energía" },
                          { "clave": "sabotaje", "etiqueta": "Sabotaje" }, { "clave": "sin_armar", "etiqueta": "No se armó a tiempo" } ],
  "dias": [ { "dia": 1, "etiqueta": "Lunes" }, "…", { "dia": 7, "etiqueta": "Domingo" } ]
}
```

## 6. Horario esperado y avisos

Cada fila del horario es una **ventana**: empieza el día `dia` a `horaArmado` y termina a `horaDesarmado` (al día siguiente si es igual o menor; 21:00 → 07:00 cruza la medianoche) o, sin `horaDesarmado`, a la medianoche. Un día sin `horaArmado` no tiene ventana. Dentro de la ventana el panel debe estar armado (total o en casa):

- **Desarmado temprano:** el último desarmado cayó dentro de la ventana y la fila tiene `horaDesarmado` → `tipo: 'desarmado_temprano'`, `desde` = hora del desarmado. Avisa de inmediato (puede ser alguien entrando de noche).
- **No armado:** sigue desarmado pasada `horaArmado + toleranciaMin` → `tipo: 'no_armado'`, `desde` = ese límite.
- Se limpia al armar o al terminar la ventana.
- Con `sinArmadoReciente` no se marca «no armado» (no se sabe si es que no arman o que el panel no reporta).

`fueraDeHorario` se calcula al leer el panel (siempre al día). Además, cada minuto NextAPI revisa los paneles con horario y, cuando uno **entra o sale** de fuera de horario:

- emite en el socket `/alarmas`, sala del panel, `panel:fuera-horario` → `{ idPanel, fueraDeHorario }` (`null` = ya está bien);
- al **entrar**, avisa al grupo de supervisión de Telegram (lugar, cliente, hora, quién desarmó y el horario);
- al **entrar**, push `panel.fuera-horario` (motor: preferencia `panel_schedule`) **solo a monitoreo (roles 4 y 5)**, prioridad normal y sin sonido de alarma: `eventId` = `fh:<idPanel>:<desde>` (el mismo en socket y push), `deepLink` = `/panel/<idInstalacion>`, `data` = `{ noArmado, tipo, horaArmado, horaDesarmado, desde, toleranciaMin, inmueble }`. Al volver a horario no hay push, solo el socket.
- No abre incidente, no crea evento de alarma y no manda nada al panel (el canal SIA es de un solo sentido): nunca dispara sirena (Israel, 10/12/2026).

No avisa a Telegram si el panel está sin conexión (su modo no está al día) ni repite al reiniciar NextAPI lo que empezó hace más de 30 min.

## 7. Decisiones (Israel, 10/12/2026)

1. El cliente (6) edita zonas, usuarios, contactos y horario de su propio panel; los procedimientos solo Spring (1–5; monitoreo edita desde el 10/12/2026).
2. Sin palabra clave de verificación por contacto.
3. «No armado» y «desarmado temprano» solo avisan (socket y Telegram); no abren incidente.

## 8. Estado

- **Fase 1 (hecha):** tablas, `configuracion`, edición, catálogos, `armadoPorNombre`, `nombreZona`, `usuarioNombre`, `sinArmadoReciente` y `panel` en el incidente.
- **Fase 2 (hecha):** evaluación del horario (`fueraDeHorario`, `panel:fuera-horario` en el socket y aviso a Telegram).
