-- SOLO LECTURA (09/12/2026, Israel): OS-000015 (desinstalación de prueba del vehículo
-- RBH913D, clienta Andrea) se cerró en la app el 09/12 a las 12:44. Qué cambió ese
-- cierre en Next, para decidir si se deshace o se deja.
--   mysql -u root -p Next -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-09-orden-prueba-OS-000015-revision-cierre.sql"

SET @id   := (SELECT Id FROM OrdenesServicio WHERE Folio = 'OS-000015');
SET @prod := (SELECT IdProducto FROM OrdenesServicio WHERE Id = @id);

SELECT '1. Orden' AS Que, o.Id, o.Folio, o.TipoServicio, o.Estatus, o.IdProducto, o.IdTecnico, o.Cita, o.FechaCierre,
       o.IdInstalacion, o.IdInstalacionResultado, o.IdInstalacionRetirada, o.IdHistoricoInstalacion,
       (SELECT COUNT(*) FROM OrdenServicioArchivos a WHERE a.IdOrdenServicio = o.Id) AS Archivos,
       (SELECT COUNT(*) FROM OrdenesServicio r WHERE r.IdOrdenOrigen = o.Id) AS Reprogramaciones
FROM OrdenesServicio o WHERE o.Id = @id;

SELECT '2. Vehículo' AS Que, p.Id, p.IdCliente, v.Placa, p.FechaCreacion
FROM Productos p LEFT JOIN Vehiculos v ON v.IdProducto = p.Id WHERE p.Id = @prod;

SELECT '3. Instalaciones del vehículo hoy' AS Que, i.Id, i.IdDispositivo, i.IdSim, i.EstatusInstalacion, i.Estatus,
       i.DispositivoActivo, i.SimActivo, i.IdHistoricoInstalacion, i.FechaCreacion
FROM Instalaciones i WHERE i.IdProducto = @prod;

SELECT '4. Historial del vehículo' AS Que, h.Id, h.IdInstalacionOriginal, h.IdDispositivo, h.IdSim, h.EstatusInstalacion,
       h.Accion, h.VigenteDesde, h.VigenteHasta, h.FHArchivado, h.IdHistoricoInstalacion
FROM HistoricoInstalaciones h WHERE h.IdProducto = @prod ORDER BY h.Id;

SELECT '5. Movimientos de la orden o del vehículo desde el 08/12' AS Que, m.Id, m.TipoRecurso, m.IdRecurso, m.Accion,
       m.EstatusAnterior, m.EstatusNuevo, m.IdClienteAnterior, m.IdClienteNuevo, m.IdInstalacion, m.IdOrdenServicio, m.Fecha
FROM MovimientosRecurso m
WHERE m.IdOrdenServicio = @id OR (m.TipoRecurso = 'producto' AND m.IdRecurso = @prod AND m.Fecha >= '2026-12-08')
ORDER BY m.Id;

SELECT '6. Equipos y SIM que tocó la orden, hoy' AS Que, 'dispositivo' AS Tipo, d.Id, d.Imei AS Identificador, d.IdCliente, d.Estatus
FROM Dispositivos d WHERE d.Id IN (SELECT IdRecurso FROM MovimientosRecurso WHERE IdOrdenServicio = @id AND TipoRecurso = 'dispositivo')
UNION ALL
SELECT '6. Equipos y SIM que tocó la orden, hoy', 'sim', s.Id, s.NumeroTelefono, s.IdCliente, s.Estatus
FROM Sims s WHERE s.Id IN (SELECT IdRecurso FROM MovimientosRecurso WHERE IdOrdenServicio = @id AND TipoRecurso = 'sim');

SELECT '7. Posiciones del vehículo por día desde el 01/12' AS Que, d.Id AS IdDispositivo, DATE(p.FechaHora) AS Dia, COUNT(*) AS Posiciones
FROM Posiciones p JOIN Dispositivos d ON d.Imei = p.Imei
WHERE d.Id IN (SELECT IdDispositivo FROM HistoricoInstalaciones WHERE IdProducto = @prod
               UNION SELECT IdDispositivo FROM Instalaciones WHERE IdProducto = @prod)
  AND p.FechaHora >= '2026-12-01'
GROUP BY d.Id, DATE(p.FechaHora) ORDER BY Dia;
