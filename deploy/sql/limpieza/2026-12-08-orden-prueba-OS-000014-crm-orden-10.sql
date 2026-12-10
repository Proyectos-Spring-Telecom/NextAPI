-- SOLO LECTURA, base CRM: estado de la orden de instalación 10 del CRM, a la que
-- estaba ligada la orden de Next OS-000014 (ya borrada en Next el 08/12/2026).
--   mysql ... CRM -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-08-orden-prueba-OS-000014-crm-orden-10.sql"

SELECT 'Orden del CRM' AS Que, o.Id, o.Estatus, o.TipoServicio, o.Unidades, o.Cita, o.IdTecnicoNext, o.IdCliente,
       c.IdClienteNext, o.FechaCreacion
FROM OrdenesInstalacion o JOIN Clientes c ON c.Id = o.IdCliente WHERE o.Id = 10;

SELECT 'Ligas con Next' AS Que, n.* FROM OrdenesInstalacionNext n WHERE n.IdOrden = 10;
SELECT 'Contadas' AS Que, a.* FROM OrdenesInstalacionApp a WHERE a.IdOrden = 10;
SELECT 'Operaciones pendientes con Next' AS Que, x.* FROM OperacionesNext x WHERE x.IdOrden = 10 OR x.IdOrdenServicioNext = 14;
SELECT 'Otras órdenes del mismo cliente' AS Que, o.Id, o.Estatus, o.TipoServicio, o.Cita
FROM OrdenesInstalacion o WHERE o.IdCliente = (SELECT IdCliente FROM OrdenesInstalacion WHERE Id = 10);
