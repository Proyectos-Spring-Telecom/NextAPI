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

- **Fuente:** Nominatim (OpenStreetMap), igual que sionAPI. Su política pide máximo 1 consulta por segundo y un User-Agent que identifique la aplicación.
- **Una fila para todos:** las consultas a Nominatim salen de una en una, con al menos `NOMINATIM_MIN_INTERVAL_MS` (1100 ms) entre ellas.
- **Caché en memoria:** 20 mil direcciones por coordenada redondeada a 4 decimales (unos 11 m) y 20 mil búsquedas por texto. Una dirección no cambia, así que no caduca; se pierde al reiniciar.
- **Sin límite por usuario** (`@SkipThrottle`): un PDF o un Excel con direcciones hace muchas consultas seguidas. Las protegen la caché y la fila.

Variables opcionales: `NOMINATIM_BASE_URL` (por defecto `https://nominatim.openstreetmap.org`), `NOMINATIM_USER_AGENT` (por defecto `NextAPI/1.0 (springtelecom.mx)`; la política de Nominatim recomienda agregar un contacto) y `NOMINATIM_MIN_INTERVAL_MS`.

Código: `src/geocodificacion/`.
