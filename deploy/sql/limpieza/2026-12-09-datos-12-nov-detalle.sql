-- SOLO LECTURA, base Next (09/12/2026, Israel): detalle para el borrado de los datos de
-- prueba del 12/11/2026 (Andrea Daniela Barajas Cruz, vehículo ABCDE12345).
--   mysql ... Next -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-09-datos-12-nov-detalle.sql"

-- 1. Estado actual de los equipos y SIM que usó la prueba
SELECT '1. Equipos hoy' AS Que, d.Id, d.Imei, d.NumeroSerie, d.IdCliente, d.Estatus, d.FechaCreacion FROM Dispositivos d WHERE d.Id IN (1000437, 1000446);
SELECT '1. SIM hoy' AS Que, s.Id, s.NumeroTelefono, s.IdCliente, s.Estatus, s.FechaCreacion FROM Sims s WHERE s.Id IN (423, 427);

-- 2. Movimientos de esos recursos fuera del 12/11 (antes y después): si alguno se usó
--    después en algo real, no se regresa a su estado anterior.
SELECT '2. Movimientos fuera del 12/11' AS Que, m.Id, m.TipoRecurso, m.IdRecurso, m.Accion, m.EstatusAnterior, m.EstatusNuevo,
       m.IdClienteAnterior, m.IdClienteNuevo, m.IdInstalacion, m.IdOrdenServicio, m.Fecha
FROM MovimientosRecurso m
WHERE ((m.TipoRecurso = 'dispositivo' AND m.IdRecurso IN (1000437, 1000446))
    OR (m.TipoRecurso = 'sim' AND m.IdRecurso IN (423, 427))
    OR (m.TipoRecurso = 'producto' AND m.IdRecurso = 1000437))
  AND DATE(m.Fecha) <> '2026-11-12'
ORDER BY m.Fecha, m.Id;

-- 3. Instalaciones de la prueba (vigente y archivadas) y lo que cuelga de ellas
SELECT '3. Instalación vigente' AS Que, i.Id, i.IdProducto, i.IdDispositivo, i.IdSim, i.EstatusInstalacion, i.Estatus, i.DispositivoActivo, i.SimActivo
FROM Instalaciones i WHERE i.IdProducto = 1000437 OR i.Id IN (1000452, 1000453, 1000454);
SELECT '3. Dependientes' AS Tabla, 'UsuariosInstalaciones' AS De, COUNT(*) AS Filas FROM UsuariosInstalaciones WHERE IdInstalacion IN (1000452, 1000453, 1000454)
UNION ALL SELECT '3. Dependientes', 'CorreccionesInstalacion', COUNT(*) FROM CorreccionesInstalacion WHERE IdInstalacion IN (1000452, 1000453, 1000454)
UNION ALL SELECT '3. Dependientes', 'AvisosSinTransmision', COUNT(*) FROM AvisosSinTransmision WHERE IdInstalacion IN (1000452, 1000453, 1000454)
UNION ALL SELECT '3. Dependientes', 'EventosPuntoInteres', COUNT(*) FROM EventosPuntoInteres WHERE IdInstalacion IN (1000452, 1000453, 1000454) OR IdProducto = 1000437
UNION ALL SELECT '3. Dependientes', 'Geocercas', COUNT(*) FROM Geocercas WHERE IdProducto = 1000437
UNION ALL SELECT '3. Dependientes', 'Historial del vehículo', COUNT(*) FROM HistoricoInstalaciones WHERE IdProducto = 1000437;

-- 4. Posiciones de esos equipos por día (solo se borrarían las del 12/11)
SELECT '4. Posiciones por día' AS Que, d.Id AS IdDispositivo, p.Imei, DATE(p.FechaHora) AS Dia, COUNT(*) AS Posiciones
FROM Posiciones p JOIN Dispositivos d ON d.Imei = p.Imei
WHERE d.Id IN (1000437, 1000446)
GROUP BY d.Id, p.Imei, DATE(p.FechaHora) ORDER BY Dia;

-- 5. Órdenes del vehículo de prueba (todas las fechas)
SELECT '5. Órdenes del vehículo ABCDE12345' AS Que, o.Id, o.Folio, o.TipoServicio, o.Estatus, o.ReferenciaCrm, o.Cita, o.FechaCierre,
       (SELECT COUNT(*) FROM OrdenServicioArchivos a WHERE a.IdOrdenServicio = o.Id) AS Archivos
FROM OrdenesServicio o WHERE o.IdProducto = 1000437 OR o.IdProductoAutorizacion = 1000437 ORDER BY o.Id;
