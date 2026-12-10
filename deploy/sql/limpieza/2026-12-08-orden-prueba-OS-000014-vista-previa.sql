-- Vista previa (SOLO LECTURA) del borrado del 08/12/2026 (Israel): la orden de
-- servicio de prueba OS-000014 (instalación del 13/11/2026, "En curso" en la
-- app; cliente Andrea Daniela Barajas Cruz, vehículo ABCDE12345 · AND 01).
-- Solo la orden: el cliente, el vehículo, el equipo y la SIM NO se tocan.
-- No borra nada.
--   mysql ... Next -e "SOURCE deploy/sql/limpieza/2026-12-08-orden-prueba-OS-000014-vista-previa.sql"
-- El borrado va aparte: 2026-12-08-orden-prueba-OS-000014-borrado.sql

SET @id := (SELECT Id FROM OrdenesServicio WHERE Folio = 'OS-000014');

SELECT 'Orden (debe ser 1, borrador, instalacion)' AS Que, o.Id, o.Folio, o.TipoServicio, o.Estatus,
       o.IdCliente, o.IdProducto, o.IdTecnico, o.Cita, o.Origen, o.ReferenciaCrm, o.Unidad,
       o.Autorizacion, o.IdInstalacion, o.IdInstalacionResultado, o.IdInstalacionProgramada,
       o.IdInstalacionRetirada, o.IdDispositivoNuevo, o.IdSimNuevo
FROM OrdenesServicio o WHERE o.Id = @id;

SELECT 'Cliente y vehículo (se conservan)' AS Que, c.Id AS IdCliente, CONCAT_WS(' ', c.Nombre, c.ApellidoPaterno, c.ApellidoMaterno) AS Cliente, v.Placa
FROM OrdenesServicio o
LEFT JOIN Clientes c ON c.Id = o.IdCliente
LEFT JOIN Vehiculos v ON v.IdProducto = o.IdProducto
WHERE o.Id = @id;

SELECT 'OrdenServicioRespuestas (cascada)' AS Tabla, COUNT(*) AS Filas FROM OrdenServicioRespuestas WHERE IdOrdenServicio = @id
UNION ALL SELECT 'OrdenServicioArchivos (cascada)', COUNT(*) FROM OrdenServicioArchivos WHERE IdOrdenServicio = @id
UNION ALL SELECT 'OrdenServicioPruebas (cascada)', COUNT(*) FROM OrdenServicioPruebas WHERE IdOrdenServicio = @id
UNION ALL SELECT 'MovimientosRecurso (debe ser 0)', COUNT(*) FROM MovimientosRecurso WHERE IdOrdenServicio = @id
UNION ALL SELECT 'Órdenes que la reprograman (debe ser 0)', COUNT(*) FROM OrdenesServicio WHERE IdOrdenOrigen = @id;

-- Si hay movimientos u órdenes que la reprograman, NO correr el borrado: avisar.
SELECT 'Movimientos ligados' AS Que, m.* FROM MovimientosRecurso m WHERE m.IdOrdenServicio = @id;
SELECT 'Órdenes que la reprograman' AS Que, o.Id, o.Folio, o.Estatus FROM OrdenesServicio o WHERE o.IdOrdenOrigen = @id;
