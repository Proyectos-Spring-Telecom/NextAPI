# Cálculo de km

Una sola función calcula los km de todos los reportes: `calcularKmRecorrido` (`src/utils/km-recorrido.util.ts`). La usan:

- el reporte de distancia y el histórico de Monitoreo (`calcularDistanciaHistoricoMonitoreo`);
- la jornada, la flota del día y el motor (`jornadasDelPeriodo`);
- el resumen diario (`ResumenDiarioUnidad`), del que salen el odómetro y los contadores, y el webhook `jornada.cerrada`.

No modifica posiciones: solo decide cuáles suman km. Todas se siguen viendo en el mapa y en las tablas.

## Reglas, en orden

1. **Precisión.** No suman:
   - las ubicaciones por WiFi, antena o «última válida» (`FuentePosicion` 1, 2 y 3). Su radio es fijo, no medido, y una red mal registrada manda a la unidad a otra ciudad;
   - las posiciones con `RadioM` mayor a 100 m.
   GPS (0), la ubicación del teléfono (4, con su radio medido) y las que no informan fuente sí suman.
2. **Saltos.** Se quita una excursión imposible de hasta 5 posiciones: la unidad salta lejos y regresa, los dos tramos a más de 200 km/h y de más de 1 km, y al volver queda a menos del 30 % del salto. Un traslado real sin regreso se conserva, aunque vaya en avión.
   - **Tope de traslado:** un tramo sin regreso de más de 50 km a más de 1,000 km/h no suma (la posición se queda y sigue desde ahí). Ni un avión comercial va a esa velocidad: el equipo «apareció» en otro lado.
   - En tramos de menos de 50 km no hay tope: hay equipos que mandan posiciones guardadas con segundos de diferencia, y el odómetro confirma esos km (un AVL perdía 19 km reales en una semana con el tope sin mínimo).
3. **Odómetro.** Si el equipo reporta odómetro y en el periodo cuadra con el GPS filtrado, los km salen del odómetro, porque cuenta las curvas y los huecos sin reporte. Cuadra cuando se cumplen todas estas condiciones:
   - al menos el 90 % de las posiciones lo traen;
   - no se reinicia;
   - si el GPS filtrado suma 5 km o más, el odómetro da entre 0.8 y 1.6 veces eso; con menos, el odómetro no pasa al GPS por más de 2 km.
   Un tramo con una lectura imposible del odómetro (más de 200 km/h) usa el GPS.

**No hay recorte por velocidad fija.** Con el odómetro como referencia, recortar los tramos a más de 250 km/h quitó km reales en 4 de 21 equipos y no mejoró ninguno.

## Por qué (análisis del 19/12/2026)

Semana del 12 al 18/12/2026: 527 mil posiciones de 287 equipos.

| Tipo | Equipos | km legado | km nuevo |
|------|--------:|----------:|---------:|
| AVL | 194 | 95,617 | 95,120 (19 con odómetro) |
| Teléfono | 72 | 20,077 | 13,300 |
| Rastreador GPS | 18 | 4,213 | 4,213 |
| TrackCam | 1 | 677 | 677 |
| TrackGas | 1 | 127 | 127 |
| Reloj | 1 | 6 | 0 (solo WiFi) |

- **AVL con odómetro:** el cálculo legado queda entre 3 y 10 % por debajo del odómetro (entre posiciones mide en línea recta). El nuevo usa el odómetro y en general queda a menos de 5 %.
- **Teléfonos:**
  - un teléfono sumaba 4,315 km en una semana por ubicaciones WiFi que lo mandaban de la CDMX a Cancún y de regreso en 2 minutos, y por un vaivén de 3 km entre una red WiFi y la ubicación de Android;
  - con las reglas quedan 1,564 km, de los que 1,286 son un viaje real Cancún → CDMX;
  - lo que queda es circulación entre 35 y 75 km/h.
- **AVL con salto de GPS:** un equipo sumaba 705 km por tres espigas de 102 km que iban y regresaban en segundos; quedan 122.
- **Traslados reales:** un rastreador apareció en Monterrey 93 min después de estar en Querétaro y se quedó ahí. Se conserva, porque un recorte lo habría borrado.

`scripts/validar-km.ts` repite este análisis con cualquier periodo (solo lectura).

## Modo de despliegue (`KM_CALCULO`)

| Valor | Qué hace |
|-------|----------|
| `paralelo` (por defecto) | Responde y guarda con el cálculo legado y registra en el log cuánto daría el nuevo: una línea por consulta de distancia y una por resumen diario, `[Km paralelo] …` |
| `nuevo` | Usa el cálculo nuevo. En distancia agrega `recorridos[].calculoKm` (opcional): `{ fuente: 'odometro' \| 'gps', puntosDescartados: { impreciso, salto } }` |
| `legado` | Solo el cálculo anterior, para regresar si hiciera falta |

## Pasos

1. **Paralelo** (al desplegar): revisar las líneas `[Km paralelo]` en `/var/log/nextAPI.log` por una o dos semanas, sobre todo las de `resumen diario`, que cubren toda la flota cada día.
2. **Encender:** con el visto bueno, `KM_CALCULO=nuevo` en `.env` y reiniciar.
3. **Recalcular lo guardado:** `POST /reportes/resumen-diario/recalcular` (hasta 31 días por llamada, solo días anteriores a hoy), para que el odómetro y los contadores usen el cálculo nuevo hacia atrás.

## Retiro

Una vez encendido y recalculado, se borran el cálculo legado (`distanciaLegada` en `monitoreo-distancia.helpers.ts` y la rama Haversine de `lineaDeTiempo`), el modo `paralelo` y la variable `KM_CALCULO`. Queda solo `calcularKmRecorrido`.

## Fuera de esta regla

- **TrackGas 866381059451002:** su odómetro marca 39 km en la semana contra 126 km de GPS en movimiento. No cuadra, así que se usa el GPS. Cuál de los dos es correcto se revisa en el socket de TrackGas, no aquí.
- **Equipos que viajan** (activos, relojes o teléfonos en avión o autobús, o un vehículo transportado): el traslado cuenta como km. Por eso el límite de un vehículo (200 km/h) solo se usa para reconocer una excursión que va y regresa, y el de un traslado es 1,000 km/h.
  - Ejemplo del 21/12/2026: un teléfono voló de la CDMX a Guadalajara. El GPS lo siguió a 500–690 km/h, y entre esos puntos el teléfono mandó su ubicación por WiFi, que seguía marcando el aeropuerto. El cálculo legado sumó 6,117 km por las idas y vueltas; el nuevo da 568 km (el vuelo más lo recorrido en tierra), porque la regla de precisión ya no suma las ubicaciones por WiFi.
