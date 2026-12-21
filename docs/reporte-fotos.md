# Fotos del periodo (Visor de Imágenes)

`POST /reportes/fotos` (JWT). Desde el 21/12/2026 reemplaza a Sion (`Authentication/TokenApp`, `Vehiculos` e `Imagenes/ObtenerFotosMovil`): el front usa la sesión y las unidades de Next.

## Body

| Campo | Uso |
|---|---|
| `idCliente` | Cliente (con sus hijos, según el rol) |
| `fechaInicio` / `fechaFinal` | Periodo, máximo 31 días |
| `filtro` + `valores` | Opcional: `imei`, `numeroSerie`, `placa` o `economico` (igual que Distancia) |
| `page` / `limit` | 1..200, por defecto 20 |

## Respuesta

`data.fotos[]`, la más reciente primero:

- `idFoto`, `idPosicion` (null si la foto no quedó ligada a una posición), `idInstalacion`, `imei`, `placas`, `economico`, `descripcion`.
- `fechaHora` (hora de la foto), `canal` (1..3 = cámara del equipo; null = foto única).
- `url`: imagen pública; se abre directo en `<img>`, sin token.
- `lat` / `lng` de la posición ligada (null sin GPS; solo coordenadas medidas) y `velocidad`.

Además `data.total` y `paginated { total, page, limit, totalPages }`.

## Cómo funciona

- Parte de la tabla `Fotos` (unas 24 mil filas) acotada por los tramos de vigencia de cada instalación, igual que los demás reportes: una foto se le atribuye a la unidad que tenía el equipo en ese momento.
- La posición se liga por `Posiciones.IdFoto1..3` (canal) o `IdFoto` (foto única).
- **Alcance:** el de los demás reportes (rol, cliente con hijos y asignación de unidades para los roles 7 y 9).
- **Tiempos medidos (21/12):** toda la flota del cliente 1 en 31 días, 0.9 s (15,892 fotos); una unidad, 30–40 ms.

Código: `ReportesService.fotos` en `src/reportes/reportes.service.ts`.
