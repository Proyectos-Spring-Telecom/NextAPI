-- SOLO LECTURA, base CRM (09/12/2026, Israel): lo que falta ver antes de borrar la
-- prueba del 12/11 en el CRM: la venta COT-2026-0045 (cotización 51) y todo lo que
-- apunta a ella o a las órdenes 6 a 9.
--   mysql -u root -p CRM -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-09-datos-12-nov-crm-vista-previa.sql"

SELECT 'Cotización' AS Que, c.Id, c.Folio, c.Version, c.IdCliente, c.IdSolicitud, c.Estatus, c.Total, c.FechaEmision, c.FechaCreacion
FROM Cotizaciones c WHERE c.Id = 51;

SELECT 'Otras cotizaciones de la clienta' AS Que, c.Id, c.Folio, c.Version, c.Estatus, c.Total, c.FechaCreacion
FROM Cotizaciones c WHERE c.IdCliente = 34 AND c.Id <> 51;

SELECT 'Lo que cuelga de la cotización' AS Que, 'Partidas (cascada)' AS De, COUNT(*) AS Filas FROM CotizacionesPartidas WHERE IdCotizacion = 51
UNION ALL SELECT 'Lo que cuelga de la cotización', 'Historial (cascada)', COUNT(*) FROM CotizacionesHistorial WHERE IdCotizacion = 51
UNION ALL SELECT 'Lo que cuelga de la cotización', 'Órdenes (debe ser solo la 6)', COUNT(*) FROM OrdenesInstalacion WHERE IdCotizacion = 51
UNION ALL SELECT 'Lo que cuelga de la cotización', 'Servicios contratados', COUNT(*) FROM ServiciosContratados WHERE IdCotizacion = 51
UNION ALL SELECT 'Lo que cuelga de la cotización', 'Cargos (deben ser el 1 y el 2)', COUNT(*) FROM Cargos WHERE IdCotizacion = 51
UNION ALL SELECT 'Lo que cuelga de las órdenes 6-9', 'Citas', COUNT(*) FROM OrdenesInstalacionCitas WHERE IdOrden IN (6, 7, 8, 9)
UNION ALL SELECT 'Lo que cuelga de las órdenes 6-9', 'Ligas con Next', COUNT(*) FROM OrdenesInstalacionNext WHERE IdOrden IN (6, 7, 8, 9)
UNION ALL SELECT 'Lo que cuelga de las órdenes 6-9', 'Marcas de hechas en la app', COUNT(*) FROM OrdenesInstalacionApp WHERE IdOrden IN (6, 7, 8, 9)
UNION ALL SELECT 'Lo que cuelga de las órdenes 6-9', 'Operaciones con Next', COUNT(*) FROM OperacionesNext WHERE IdOrden IN (6, 7, 8, 9)
UNION ALL SELECT 'Lo que cuelga de las órdenes 6-9', 'Sobreprecios', COUNT(*) FROM SobreprecioAutorizaciones WHERE IdOrden IN (6, 7, 8, 9)
UNION ALL SELECT 'Lo que cuelga de las órdenes 6-9', 'Servicios contratados', COUNT(*) FROM ServiciosContratados WHERE IdOrdenInstalacion IN (6, 7, 8, 9)
UNION ALL SELECT 'Lo que cuelga de las órdenes 6-9', 'Cargos', COUNT(*) FROM Cargos WHERE IdOrdenInstalacion IN (6, 7, 8, 9) OR IdOrdenServicioNext IN (9, 10, 11, 12, 13)
UNION ALL SELECT 'Lo que cuelga de las órdenes 6-9', 'Pagos a instaladores', COUNT(*) FROM PagosInstaladorDetalle WHERE IdOrdenServicioNext IN (9, 10, 11, 12, 13);

SELECT 'Cargos que se borran' AS Que, Id, IdCliente, Tipo, Estatus, Concepto, Total, IdOrdenInstalacion, IdCotizacion, ParteVenta, FechaPago, EstatusFactura
FROM Cargos WHERE Id IN (1, 2) OR IdCotizacion = 51 OR IdOrdenInstalacion IN (6, 7, 8, 9);
