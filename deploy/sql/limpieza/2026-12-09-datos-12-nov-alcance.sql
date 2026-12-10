-- SOLO LECTURA (09/12/2026, Israel): qué se creó o cambió en Next el 12/11/2026, para
-- decidir el alcance de la limpieza de los datos de prueba de ese día. No borra nada.
--   mysql ... Next -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-09-datos-12-nov-alcance.sql"

SET @d := '2026-11-12';

SELECT 'A. Órdenes de servicio del 12/11 (creadas, citadas o cerradas)' AS Que, o.Id, o.Folio, o.TipoServicio, o.Estatus,
       o.IdCliente, CONCAT_WS(' ', c.Nombre, c.ApellidoPaterno, c.ApellidoMaterno) AS Cliente, o.IdProducto,
       o.IdInstalacion, o.IdInstalacionResultado, o.IdInstalacionRetirada, o.IdDispositivoNuevo, o.IdSimNuevo,
       o.Origen, o.ReferenciaCrm, o.FechaCreacion, o.Cita, o.FechaCierre
FROM OrdenesServicio o LEFT JOIN Clientes c ON c.Id = o.IdCliente
WHERE DATE(o.FechaCreacion) = @d OR DATE(o.Cita) = @d OR DATE(o.FechaCierre) = @d
ORDER BY o.Id;

SELECT 'B. Instalaciones creadas el 12/11' AS Que, i.Id, i.IdCliente, i.IdProducto, v.Placa, i.IdDispositivo, d.Imei, i.IdSim,
       i.EstatusInstalacion, i.Estatus, i.FechaCreacion
FROM Instalaciones i LEFT JOIN Vehiculos v ON v.IdProducto = i.IdProducto LEFT JOIN Dispositivos d ON d.Id = i.IdDispositivo
WHERE DATE(i.FechaCreacion) = @d ORDER BY i.Id;

SELECT 'C. Historial archivado el 12/11' AS Que, h.Id, h.IdInstalacionOriginal, h.IdCliente, h.IdProducto, h.IdDispositivo, h.IdSim, h.Accion, h.FHArchivado
FROM HistoricoInstalaciones h WHERE DATE(h.FHArchivado) = @d ORDER BY h.Id;

SELECT 'D. Productos (vehículos) creados el 12/11' AS Que, p.Id, p.IdCliente, p.Nombre, v.Placa, p.Estatus, p.FechaCreacion
FROM Productos p LEFT JOIN Vehiculos v ON v.IdProducto = p.Id WHERE DATE(p.FechaCreacion) = @d ORDER BY p.Id;

SELECT 'E. Equipos creados el 12/11' AS Que, d.Id, d.Imei, d.NumeroSerie, d.IdCliente, d.Estatus, d.FechaCreacion
FROM Dispositivos d WHERE DATE(d.FechaCreacion) = @d ORDER BY d.Id;

SELECT 'F. SIM creadas el 12/11' AS Que, s.Id, s.NumeroTelefono, s.IdCliente, s.Estatus, s.FechaCreacion
FROM Sims s WHERE DATE(s.FechaCreacion) = @d ORDER BY s.Id;

SELECT 'G. Clientes creados el 12/11' AS Que, c.Id, CONCAT_WS(' ', c.Nombre, c.ApellidoPaterno, c.ApellidoMaterno) AS Cliente, c.FechaCreacion
FROM Clientes c WHERE DATE(c.FechaCreacion) = @d;

SELECT 'H. Movimientos de recursos del 12/11' AS Que, m.Id, m.TipoRecurso, m.IdRecurso, m.Accion, m.EstatusAnterior, m.EstatusNuevo,
       m.IdClienteAnterior, m.IdClienteNuevo, m.IdInstalacion, m.IdOrdenServicio, m.Origen, m.Fecha
FROM MovimientosRecurso m WHERE DATE(m.Fecha) = @d ORDER BY m.Id;

-- Lo que queda de esos vehículos y equipos en OTROS días (para no dejar cabos sueltos)
SELECT 'I. Otras órdenes sobre los mismos vehículos (fuera del 12/11)' AS Que, o.Id, o.Folio, o.TipoServicio, o.Estatus, o.Cita, o.IdProducto
FROM OrdenesServicio o
WHERE o.IdProducto IN (SELECT IdProducto FROM (SELECT IdProducto FROM OrdenesServicio
                        WHERE DATE(FechaCreacion) = @d OR DATE(Cita) = @d OR DATE(FechaCierre) = @d) x WHERE IdProducto IS NOT NULL)
  AND NOT (DATE(o.FechaCreacion) = @d OR DATE(o.Cita) = @d OR DATE(o.FechaCierre) = @d)
ORDER BY o.Id;
SELECT 'J. Posiciones de los equipos instalados el 12/11' AS Que, d.Imei, COUNT(p.Id) AS Posiciones, MIN(p.Id) AS Primera, MAX(p.Id) AS Ultima
FROM Dispositivos d JOIN Posiciones p ON p.Imei = d.Imei
WHERE d.Id IN (SELECT IdDispositivo FROM Instalaciones WHERE DATE(FechaCreacion) = @d)
GROUP BY d.Imei;
