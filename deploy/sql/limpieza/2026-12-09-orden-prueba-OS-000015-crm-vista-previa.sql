-- SOLO LECTURA, base CRM (09/12/2026): la orden 11 del CRM (desinstalación de prueba),
-- ligada a la orden de Next OS-000015.
--   mysql ... CRM -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-09-orden-prueba-OS-000015-crm-vista-previa.sql"

SELECT 'Orden del CRM (debe ser AGENDADA, desinstalacion)' AS Que, o.Id, o.Estatus, o.TipoServicio, o.Unidades, o.Cita,
       o.IdTecnicoNext, o.IdCliente, o.IdInstalacionNext
FROM OrdenesInstalacion o WHERE o.Id = 11;
SELECT 'Ligas con Next' AS Que, n.* FROM OrdenesInstalacionNext n WHERE n.IdOrden = 11;
SELECT 'Contadas' AS Que, a.* FROM OrdenesInstalacionApp a WHERE a.IdOrden = 11;
SELECT 'Operaciones con Next' AS Que, x.Id, x.Tipo, x.Estatus, x.IdOrdenServicioNext, x.FechaCreacion FROM OperacionesNext x WHERE x.IdOrden = 11;
SELECT 'Servicios por instalar' AS Que, s.Id, s.Concepto, s.Estatus FROM ServiciosContratados s WHERE s.IdOrdenInstalacion = 11;
SELECT 'Cargos' AS Que, c.Id, c.Tipo, c.Estatus, c.Concepto, c.Total FROM Cargos c WHERE c.IdOrdenInstalacion = 11;
SELECT 'Sobreprecios' AS Que, s.* FROM SobreprecioAutorizaciones s WHERE s.IdOrden = 11;
