# Reporte de posiciones por páginas

`POST /reportes/posiciones` con `limite` o `cursor` responde por páginas; `POST /reportes/posiciones/exportar` descarga el CSV de todo el periodo. El body es el mismo de siempre (`idCliente`, `fechaInicio`, `fechaFinal`, `filtro`, `valores`).

Sin `limite` ni `cursor`, la respuesta completa en **modo ligero**: `data.total` y todas las posiciones en `data.posiciones[]` con los campos de una fila de página (abajo), salvo `lat`/`lng`, que llegan en 0 sin coordenada medida. Antes traía unos 60 campos por posición; con 234 unidades y 3 días pesaba 225 MB. Se retira cuando el front use las páginas: un mes de toda la flota son más de 2 millones de posiciones y no caben en el navegador.

## Páginas

Primera página: el body más `limite` (1 a 1000, por defecto 500). Siguientes: el mismo body más `cursor` = `paginacion.cursorSiguiente` de la anterior, hasta que llegue en `null`. El cursor es opaco; no se arma a mano.

```json
{
  "data": {
    "idCliente": 22,
    "fechaInicio": "2026-12-16 00:00:00",
    "fechaFinal": "2026-12-18 23:59:59",
    "total": 96871,
    "resumen": { "porUnidadEstado": [
      { "idInstalacion": 7, "placas": "ABC-123", "economico": "E1", "descripcion": "Torton", "imei": "86…", "estado": 1, "total": 812 }
    ] },
    "posiciones": [
      { "id": 1, "idInstalacion": 7, "placas": "ABC-123", "economico": "E1", "descripcion": "Torton",
        "imei": "86…", "lat": 19.4, "lng": -99.1, "velocidad": 40, "estado": 1, "ignicion": 1,
        "fechaHora": "2026-12-18T23:59:10" }
    ],
    "paginacion": { "limite": 1000, "devueltas": 1000, "hayMas": true, "cursorSiguiente": "eyJ…" }
  }
}
```

- `total` y `resumen` vienen solo en la primera página. `resumen.porUnidadEstado` cuenta todas las posiciones del periodo por unidad, IMEI y estado: la gráfica sale de ahí, no de las filas.
- Orden: `fechaHora` descendente, luego `id`.
- `lat`/`lng` en `null` cuando la posición no trae coordenada medida.
- `descripcion`: nombre del producto (o del activo o inmueble).
- Tras un cambio de vehículo, cada posición lleva la etiqueta de la unidad en la que estaba el equipo.

## CSV

`POST /reportes/posiciones/exportar` (mismo body; `limite` y `cursor` se ignoran). UTF-8 con BOM, separado por comas: fecha y hora, placas, económico, descripción, IMEI, latitud, longitud, velocidad, estado (nombre) e ignición. Ordenado por IMEI y fecha. Se genera en streaming: no tiene tope de renglones (Excel abre hasta 1,048,576).

## Rendimiento (19/12/2026)

| Caso | Posiciones | Primera página | Siguientes | CSV |
|------|-----------:|---------------:|-----------:|----:|
| Cliente con 144 unidades, 3 días | 96,871 | 0.5 s, 272 KB | ≤ 53 ms | 9.9 MB, 0.9 s |
| Mismo cliente, 31 días | 582,978 | 23 s, 278 KB | ≤ 209 ms | 59 MB, 28 s |

La primera página tarda por los conteos de la gráfica. Con muchas posiciones (más de 50 mil) las páginas se leen por el índice de fecha y con pocas por el de IMEI.
