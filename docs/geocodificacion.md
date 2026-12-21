# Geocodificación (coordenada ↔ dirección)

Desde el 21/12/2026 el front de Next pide las direcciones a NextAPI y no a sionAPI. Ninguna vista de Next debe traer datos de Sion: todo pasa por el back de Next.

## Endpoints (con JWT)

| Endpoint | Respuesta |
|---|---|
| `GET /geocodificacion/reversa?lat=&lng=` | `{ address, full }`: `address` corta (vía y número, colonia, ciudad), `full` completa |
| `GET /geocodificacion/buscar?q=&limite=` | `{ found, lat, lng, address, full, resultados }`: el primer resultado arriba (igual que sionAPI) y en `resultados` hasta `limite` (1..5, por defecto 1). Sin coincidencias: `{ found: false, resultados: [] }` |

- **400:** `lat`/`lng` fuera de rango, o `q` vacío o de más de 300 caracteres.
- **503:** Nominatim no respondió o ya hay 10 consultas en espera. El front usa su respaldo.

## Cómo funciona

- **Un solo servicio** (`src/geocodificacion/`) para estos endpoints y para las direcciones del reporte de flota: una sola fila y una sola caché en todo el proceso. Dos filas por separado podían llegar a 2 consultas por segundo.
- **Fuente:** Nominatim (OpenStreetMap). Su política pide máximo 1 consulta por segundo y un User-Agent que identifique la aplicación.
- **Fila:** al menos `GEOCODIFICACION_INTERVALO_MS` (1100 ms) entre consultas.
- **Caché en memoria:** 20 mil coordenadas redondeadas a 4 decimales (unos 11 m), 7 días; un punto sin dirección, 10 minutos. Las búsquedas por texto no caducan. Todo se pierde al reiniciar.
- **Formatos:** los endpoints dan `address` corta (como sionAPI) y `full`; el reporte de flota usa la larga (calle, colonia, ciudad, estado, CP, México).
- **Sin límite por usuario** (`@SkipThrottle`): un PDF o un Excel con direcciones hace muchas consultas seguidas. Las protegen la caché y la fila.

Variables opcionales: `GEOCODIFICACION_ENABLED` (`false` la apaga: endpoints 503, reporte sin dirección), `GEOCODIFICACION_URL` (por defecto `https://nominatim.openstreetmap.org`), `GEOCODIFICACION_USER_AGENT` (por defecto `NextAPI/1.0 (springtelecom.mx)`; la política de Nominatim recomienda agregar un contacto) y `GEOCODIFICACION_INTERVALO_MS`.

Código: `src/geocodificacion/`.
