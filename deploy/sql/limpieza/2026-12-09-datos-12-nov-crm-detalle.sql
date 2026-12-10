-- SOLO LECTURA, base CRM (09/12/2026, Israel): lo que el CRM tiene de las órdenes de
-- prueba del 12/11 (clienta de prueba = cliente 34 del CRM).
--   mysql ... CRM -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-09-datos-12-nov-crm-detalle.sql"

SELECT 'Órdenes del CRM' AS Que, o.Id, o.IdCliente, c.RazonSocial, o.TipoServicio, o.Estatus, o.Unidades, o.Cita, o.IdCotizacion, o.FechaInstalada, o.FechaCreacion
FROM OrdenesInstalacion o JOIN Clientes c ON c.Id = o.IdCliente
WHERE o.IdCliente = 34 ORDER BY o.Id;
SELECT 'Ligas con Next' AS Que, n.IdOrdenServicioNext, n.Referencia, n.IdOrden, n.Folio, n.Estatus, n.TipoServicio, n.Cobrable, n.FechaCierre
FROM OrdenesInstalacionNext n WHERE n.IdOrden IN (SELECT Id FROM OrdenesInstalacion WHERE IdCliente = 34) ORDER BY n.IdOrdenServicioNext;
SELECT 'Contadas como hechas' AS Que, a.* FROM OrdenesInstalacionApp a
WHERE a.IdOrden IN (SELECT Id FROM OrdenesInstalacion WHERE IdCliente = 34);
SELECT 'Pagos a instaladores' AS Que, d.Id, d.IdPago, d.IdOrdenServicioNext, d.Folio, d.TipoServicio, d.Monto, p.Fecha, p.Total
FROM PagosInstaladorDetalle d LEFT JOIN PagosInstalador p ON p.Id = d.IdPago
WHERE d.IdOrdenServicioNext BETWEEN 6 AND 15;
SELECT 'Servicios contratados' AS Que, s.Id, s.IdCliente, s.Concepto, s.Estatus, s.IdOrdenInstalacion, s.IdCotizacion, s.FechaInicio, s.ProximoCorte
FROM ServiciosContratados s WHERE s.IdCliente = 34 OR s.IdOrdenInstalacion IN (SELECT Id FROM OrdenesInstalacion WHERE IdCliente = 34);
SELECT 'Cargos' AS Que, c.Id, c.IdCliente, c.Tipo, c.Estatus, c.Concepto, c.Total, c.IdOrdenInstalacion, c.IdOrdenServicioNext, c.FechaPago, c.EstatusFactura
FROM Cargos c WHERE c.IdCliente = 34 OR c.IdOrdenInstalacion IN (SELECT Id FROM OrdenesInstalacion WHERE IdCliente = 34);
SELECT 'Sobreprecios' AS Que, s.* FROM SobreprecioAutorizaciones s WHERE s.IdOrden IN (SELECT Id FROM OrdenesInstalacion WHERE IdCliente = 34);
SELECT 'Operaciones con Next' AS Que, x.Id, x.IdOrden, x.IdOrdenServicioNext, x.Tipo, x.Estatus FROM OperacionesNext x
WHERE x.IdOrden IN (SELECT Id FROM OrdenesInstalacion WHERE IdCliente = 34);
SELECT 'Cliente' AS Que, c.Id, c.RazonSocial, c.IdClienteNext, c.FechaCreacion FROM Clientes c WHERE c.Id = 34;
