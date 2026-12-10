# Supervisión de la operación (Telegram, front y agente)

Monitoreo y servicios de campo de Next, **solo lectura**. Una sola capa de consultas
(`src/supervision/supervision.consultas.ts`) alimenta tres salidas:

- **Bot de Telegram** (grupo privado de supervisión, `SUPERVISION_ENABLED=true`): avisos en tiempo real, cierre de turno a las 07:30 y 19:30 y comandos de detalle.
- **API `/supervision/*`** para el front de Next.
- **textAgent** (solución `next`, pendiente): cada operación del agente llama a uno de estos endpoints con el JWT del usuario.

## Bot: comandos

Sin argumento = turno en curso; agregar `anterior` = turno anterior completo.

| Comando | Qué contesta |
|---|---|
| `/turno` | Resumen del turno en curso |
| `/pendientes` | Alertas sin atender ahora |
| `/alertas [anterior]` | Cada alerta del turno y cómo se atendió («Enterado» o incidente) |
| `/incidente 172` | Bitácora completa del incidente |
| `/operador Crystal` | Atenciones y respuesta promedio (turno y 24 h) |
| `/personal` (o `/equipo`) | Nombres del personal: monitoristas (jefe y monitoreo) y técnicos de campo activos, con su último acceso |
| `/servicios [anterior]` | Órdenes de servicio del turno, una por una |
| `/tecnico Juan [anterior]` | Servicios de un técnico (turno y 7 días) |
| `/unidad 247 [anterior]` | Alertas, incidentes, paros y último reporte de una unidad |
| `/paros [anterior]` | Paros del turno y cómo terminaron |
| `/sinreporte` | Unidades sin reporte ahora |
| `/preguntas [texto]` | Sin texto: cómo funcionarán las preguntas abiertas (en preparación). Con texto: guarda la pregunta como ejemplo para el agente (`data/supervision-preguntas.jsonl`, o `SUPERVISION_PREGUNTAS_PATH`) |
| `/ayuda` | Capacidades del bot |

El menú de «/» se registra en el grupo al arrancar (`setMyCommands` con alcance de chat).

## API

JWT de usuario (`Authorization: Bearer`), roles **SA, DEV y ADMIN** (ve toda la flota; los roles acotados por cliente quedan fuera hasta definir su alcance). Perfil del usuario: `GET /auth/me`.

**Periodo** (todos los que lo aceptan): `turno=actual|anterior` (omisión: actual) o `fechaInicio`/`fechaFin` en `YYYY-MM-DD` (días completos, máx. 31). Error de formato → 400.
**Paginado** (listas): `page` (desde 1) y `limit` (1–200, omisión 50) → `{ data, paginated: { total, page, lastPage, limit }, resumen?, periodo }`.
**Fechas**: ISO 8601 con offset de México (`2026-12-09T15:24:43-06:00`). **Duraciones**: minutos numéricos. **Estados**: texto estable.

| Endpoint | Devuelve |
|---|---|
| `GET /supervision/turno` | Reporte de turno como datos (alertas por tipo, operadores, incidentes con detalle, servicios, paros, sin reporte) |
| `GET /supervision/equipo` | Catálogo del equipo operativo: `monitoreo[]`, `tecnicos[]` y `apoyo[]` (SA/DEV/ADMIN que atendieron monitoreo en 7 días, con `acciones`), con `idUsuario`, `nombre`, `rol`, `ultimoAcceso` |
| `GET /supervision/incidentes` | Incidentes abiertos o cerrados en el periodo: unidad, cliente, `codigoAlerta`, primera respuesta, quién cerró, duración, resultado |
| `GET /supervision/incidentes/:id` | Incidente + `bitacora[]` ordenada (404 si no existe) |
| `GET /supervision/alertas?estatus=` | Inicio de cada episodio; `estatus` `ENTERADO` \| `INCIDENTE` \| `SIN_ATENDER`, `atendidaPor`, `atendidaEn`, `respuestaMin`, `enteradoPor`, `enteradoEn`, `idIncidente` |
| `GET /supervision/operadores?nombre=` | Atenciones y `promedioMin` por operador |
| `GET /supervision/servicios?tecnico=&idTecnico=&estatus=` | Órdenes de servicio; `estatus` `PROGRAMADA` \| `EN_CURSO` \| `CERRADA` \| `NO_CUMPLIDA` \| `CANCELADA`, `enSitioMin`, `motivo`, `atrasado` |
| `GET /supervision/paros` | Paros: `accion` `ACTIVAR` \| `QUITAR`, usuario, motivo, `estatus` del comando (`CONFIRMADO`, `VENCIDO`, `FALLIDO`…) |
| `GET /supervision/sin-reporte` | Unidades sin reporte ahora con su último reporte |
| `GET /supervision/unidades?buscar=` | Unidades activas que coinciden (máx. 20): `idInstalacion`, `unidad`, `cliente` |
| `GET /supervision/unidades/:idInstalacion` | Último reporte, alertas, incidentes y paros de la unidad en el periodo |

## Reglas

- **Primera respuesta de un incidente**: la primera acción de un operador; la nota «Alerta automática» (sin usuario) no cuenta.
- **Alerta atendida**: «Enterado» o incidente abierto desde esa alerta (`Incidentes.IdPosicionOrigen`), lo que llegó primero.
- **Pruebas** (p. ej. resultado «Pruebas reloj») sí cuentan en el tiempo de respuesta (Israel, 10/12/2026).
- Alcance: monitoreo y servicios de instalación de Next (`OrdenesServicio`); Sion no entra.
