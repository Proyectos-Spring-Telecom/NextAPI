# Reportes de jornada y motor on/off (guía para el front)

Tres endpoints nuevos y un parámetro opcional en dos existentes. Todos son de solo lectura: se calculan al consultar con las posiciones del periodo. El contrato completo y los ejemplos están en Swagger, en la etiqueta **Reportes**.

## Endpoints

Los tres reciben el mismo body (`JornadaDto`):

```json
{ "idCliente": 15, "filtro": "placa", "valores": ["PXP613F"], "fechaInicio": "2026-11-12", "fechaFinal": "2026-11-12" }
```

- `fechaFinal` es opcional (por defecto, `fechaInicio`). El máximo es 31 días.
- `filtro` / `valores` funcionan igual que en distancia. Sin ellos, el reporte cubre toda la flota del alcance.

| Endpoint | Para qué | Respuesta |
|---|---|---|
| `POST /reportes/flota-dia` | Tabla de la flota: una fila por unidad y día. | `data.filas[]` con el resumen de la jornada. |
| `POST /reportes/jornada` | El detalle de una unidad: la barra del día. | `data.unidades[].jornadas[]` con el resumen + `tramos`, `ciclos`, `cambiosEstado` y `eventos`. |
| `POST /reportes/motor` | Medición de motor on/off. | `data.unidades[]` con `horasMotor`, `porDia[]` y `ciclos[]`. |
| `POST /reportes/paradas` | Paradas con duración, motor y lugar. Acepta `minutosMinimos` (opcional). | `data.unidades[].paradas[]`: `inicio`, `fin`, `min`, `motor` (`encendido` / `apagado` / `mixto` / `sin_ignicion`), `lat` / `lng`, `geocercas[]` y `puntoInteres`. |
| `POST /reportes/geocercas/eventos` | Entradas y salidas de geocerca, con el tiempo dentro. Acepta `idsGeocerca` (opcional). | `data.unidades[].visitas[]`: `entrada`, `salida`, `minDentro` y `minFueraAntes`. Cuentan desde el despliegue (13/11/2026); antes de esa fecha, `salidas-geocerca`. |

**Resumen de cada día:**
- `primerEncendido` y `ultimoApagado`;
- `encendidoDesdeDiaAnterior` y `terminaEncendido`;
- `primerMovimiento` y `ultimoMovimiento`;
- `jornadaMin`, `km`, `horasMotor`, `velocidadMax` y `velocidadPromedio`;
- `tiempos` (`movimientoMin`, `detenidoEncendidoMin`, `apagadoMin`, `detenidoMin`, `sinDatosMin`);
- `ciclosMotor`, `excesosVelocidad`, `posiciones` y `reportaIgnicion`.

**`incluirJornada: true`** en `POST /reportes/velocidad` y `POST /reportes/distancia`:
- en velocidad agrega `data.jornadas[]`, con las mismas filas de flota-dia;
- en distancia agrega `recorridos[].jornada[]`, el resumen por día.

Sin el parámetro, las respuestas no cambian.

## Reglas

- **El día va de 00:00 a 23:59.** Un tramo que cruza la medianoche se parte. El día en curso termina en la hora actual.
- **Semáforo:** la unidad está detenida con velocidad menor a 5 km/h o con la ignición apagada. Es el mismo umbral con que el socket pone `Estado` 0, así que la barra y el semáforo coinciden, y el ruido del GPS parado (1–4 km/h) no cuenta como movimiento.

| `tipo` de tramo | Cuándo | Color sugerido |
|---|---|---|
| `movimiento` | Velocidad ≥ 5 km/h | Verde |
| `detenido_encendido` | Menos de 5 km/h con motor encendido | Ámbar |
| `apagado` | Ignición apagada | Gris |
| `detenido` | Menos de 5 km/h en equipos sin ignición (teléfono, reloj) | Ámbar claro |
| `sin_datos` | Hueco mayor al doble del intervalo de reporte con motor encendido (mínimo 10 min) | Rayado |

- Apagada, una unidad que reporta cada 2 h sigue contando como apagada; ese hueco no es `sin_datos`.
- **Un ciclo de motor** va del encendido al apagado. Un hueco `sin_datos` entre dos tramos encendidos queda dentro del ciclo (`sinDatosMin`).
- **Distancia:** solo cuenta entre coordenadas medidas, con las reglas de [calculo-km.md](./calculo-km.md) (sin WiFi/antena ni saltos imposibles; odómetro del equipo cuando cuadra).
- **Equipos sin ignición** (`reportaIgnicion: false`): no tienen ciclos ni horas de motor. Para ellos se usan `primerMovimiento` y `ultimoMovimiento`, y `jornadaMin` va del primer al último movimiento.
  Teléfonos, relojes y rastreadores Hope ZX siempre cuentan como equipos sin ignición, aunque la app de teléfonos y el Hope ZX manden `Ignicion` 0. Antes del 21/12/2026 salían apagados todo el día aunque tuvieran km.
- **`eventos`** trae los que no son informativos (exceso, alertas, ADAS/DSM). El encendido y el apagado van en `ciclos`.
- **`cambiosEstado`** compara cada posición con el estado con que amaneció la unidad.

## Ideas de presentación

- **Flota del día:**
  - columnas de primer encendido, último apagado, horas de motor, km, % en movimiento, detenido encendido y excesos;
  - ordenable;
  - un clic abre la jornada.
- **Jornada:**
  - una barra de 24 h con los tramos por color;
  - marcadores de `eventos`;
  - tarjetas de encendido, apagado, km y horas;
  - la lista de paradas, de `POST /reportes/paradas`, con la dirección resuelta en el front con OpenStreetMap.
- **Paradas:**
  - un mapa con un pin por parada, con color según `motor`;
  - una tabla con duración, geocerca y punto de interés;
  - un filtro de minutos mínimos en el front.
  - Una parada que cruza la medianoche sale en los dos días (`continuaDelDiaAnterior` / `continuaAlDiaSiguiente`); el front puede unirlas.
- **Geocercas:**
  - una línea de tiempo por geocerca con las visitas;
  - una tabla de entradas y salidas con el tiempo dentro;
  - `entrada: null` se muestra como "ya estaba dentro", y `salida: null` como "sigue dentro".
- **Motor:**
  - una gráfica de horas de motor por día (`porDia`);
  - la tabla de ciclos;
  - un ranking de unidades por horas de motor o por tiempo detenido encendido.

## Odómetro y horas de motor acumulados

| Endpoint | Para qué |
|---|---|
| `POST /reportes/contadores` | Odómetro y horas de motor actuales por vehículo (`filtro` / `valores` como siempre). |
| `POST /reportes/odometro` | Por día: `km`, `odometroAlCierre`, `horasMotor` y `horasMotorAlCierre`. Hasta 366 días. |
| `PUT /reportes/contadores/:idProducto` | Captura la lectura del tablero: `{ "km": 215097, "horasMotor": 5120.5, "fecha": "2026-11-13 08:00:00" }` (uno o ambos). Roles SA, Dev, Admin y Cliente. Queda en bitácora. |

- **Base:** la última lectura capturada (`fuente: captura`). Sin ella, `Vehiculos.KM` y 0 horas en la fecha de alta del vehículo (`fuente: alta_vehiculo`).
- **Acumulado:** a la base se le suma lo de cada día **posterior** al de la lectura, más el día en curso.
- **`historialCompleto: false`:** el resumen diario todavía no cubre desde la base, así que el valor se queda corto. Conviene mostrarlo como "estimado parcial" o pedir la lectura del tablero.
- **`odometroEquipo`:** lo que reporta la cámara, sin ajustar. Puede venir en `null`.

**Resumen diario (tabla `ResumenDiarioUnidad`):**
- se llena solo: ayer, poco después de medianoche;
- hacia atrás completa un día cada 10 min, hasta 60 días;
- `POST /reportes/resumen-diario/recalcular` (SA y Dev) rehace días ya guardados.

**Ideas de presentación:**
- en la ficha del vehículo, el odómetro y las horas con la fecha de la última lectura y un botón "Capturar lectura";
- una gráfica de km por día con la línea del odómetro;
- un aviso cuando `historialCompleto` es falso.

## Caché de páginas (Distancia)

Con `page`/`limit`, `POST /reportes/distancia` calcula el reporte completo una vez y guarda el resultado 5 minutos, incluida la jornada si se pidió `incluirJornada`.

- **Página 1:** siempre recalcula, así que una consulta nueva trae datos frescos.
- **Páginas siguientes:** la misma consulta del mismo usuario (cliente, filtro, valores, fechas e `incluirJornada`) reusa el cálculo. Cambiar `limit` también reusa.
- **Periodo que incluye hoy:** las páginas quedan fijas al momento de la página 1 y no se recorren cuando llegan posiciones nuevas.
- **Memoria:** hasta 6 consultas y 500 mil renglones en total. Sale primero la más vieja, y una consulta más grande no se guarda (se recalcula en cada página).
- **Sin `page` ni `limit`:** sin caché.

Medido el 19/12/2026 con un cliente de 144 unidades y 3 días (96,871 renglones): la página 1 tarda 2.5 s y las siguientes 0 ms, idénticas a recalcularlas.

## Km por día de toda la flota (Distancia `soloResumen`)

El detalle de `POST /reportes/distancia` (respuesta completa o paginada) guarda en memoria todas las posiciones del periodo, unos 3 KB por posición. El 21/12/2026, el Excel de Distancia del front pidió un mes de toda la flota (cliente 1, unas 1.4 millones de posiciones) y tumbó NextAPI dos veces por falta de memoria (límite de 2.2 GB).

- **`soloResumen: true`:** solo totales y `porDia` de cada recorrido, sin posiciones ni `filas`. Calcula por lotes de 50 instalaciones con solo las columnas del cálculo de km (con el índice `IX_Posiciones_Imei_Fecha_Km`, que trae esas columnas, así la consulta no toca la tabla; [deploy/sql/IX_Posiciones_Imei_Fecha_Km.sql](../deploy/sql/IX_Posiciones_Imei_Fecha_Km.sql)), así que la memoria no crece con el periodo ni con la flota. Ignora `page` y `limit` y no usa la caché. Los km son los mismos que los del detalle.
- **Tope del detalle:** sin `soloResumen`, si el periodo pasa de 250,000 posiciones responde 400 con el conteo y la sugerencia de usar `soloResumen` o acotar.
- **De una en una:** las consultas con detalle esperan su turno, para que varias a la vez no sumen memoria.

## Jornada de toda la flota (`soloResumen`)

`POST /reportes/jornada` con `soloResumen: true` manda cada día sin `tramos`, `ciclos`, `cambiosEstado` ni `eventos`: el mismo resumen que la respuesta completa, con los mismos valores. El detalle de una unidad se pide al abrirla, con `filtro: "imei"` y su IMEI en `valores`. Sin `soloResumen`, la respuesta completa.

Medido el 19/12/2026 con toda la flota (400 unidades) del 16 al 18/12: la respuesta completa pesa 10.9 MB y congelaba el navegador al pintarla; con `soloResumen`, 618 KB. El detalle de la unidad con más posiciones pesa 26 KB y tarda 66 ms. El cálculo tarda lo mismo (unos 6 s): lo que baja es lo que viaja y lo que pinta el navegador.

