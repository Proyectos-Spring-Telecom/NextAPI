-- SOLO LECTURA (09/12/2026, Israel): antes de deshacer la desinstalación de prueba
-- OS-000015 (vehículo RBH913D, instalación 1000192, equipo 1000174, SIM 166).
-- ¿Qué pasó con el equipo y la SIM después del cierre (12:44)? ¿El equipo sigue
-- transmitiendo desde el vehículo? ¿Algo más ocupó el equipo o la SIM?
--   mysql -u root -p Next -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-09-orden-prueba-OS-000015-deshacer-vista-previa.sql"

SELECT '1. Todos los movimientos del equipo, la SIM y el vehículo desde el 09/12' AS Que, m.Id, m.TipoRecurso, m.IdRecurso, m.Accion,
       m.EstatusAnterior, m.EstatusNuevo, m.IdClienteAnterior, m.IdClienteNuevo, m.IdInstalacion, m.IdOrdenServicio, m.IdUsuario, m.Fecha
FROM MovimientosRecurso m
WHERE ((m.TipoRecurso = 'dispositivo' AND m.IdRecurso = 1000174)
    OR (m.TipoRecurso = 'sim' AND m.IdRecurso = 166)
    OR (m.TipoRecurso = 'producto' AND m.IdRecurso = 1000177))
  AND m.Fecha >= '2026-12-09'
ORDER BY m.Id;

SELECT '2. Equipo, SIM y vehículo hoy' AS Que, 'dispositivo' AS Tipo, d.Id, d.Imei AS Identificador, d.IdTipoDispositivo AS TipoODato, d.IdCliente, d.Estatus
FROM Dispositivos d WHERE d.Id = 1000174
UNION ALL SELECT '2. Equipo, SIM y vehículo hoy', 'sim', s.Id, s.NumeroTelefono, NULL, s.IdCliente, s.Estatus FROM Sims s WHERE s.Id = 166
UNION ALL SELECT '2. Equipo, SIM y vehículo hoy', 'producto', p.Id, NULL, NULL, p.IdCliente, p.Estatus FROM Productos p WHERE p.Id = 1000177;

SELECT '3. Otras instalaciones con ese equipo, SIM o vehículo' AS Que, i.Id, i.IdCliente, i.IdProducto, i.IdDispositivo, i.IdSim, i.Estatus, i.FechaCreacion
FROM Instalaciones i
WHERE i.Id <> 1000192 AND (i.IdDispositivo = 1000174 OR i.IdSim = 166 OR i.IdProducto = 1000177);

SELECT '4. Posiciones del equipo el 09/12, antes y después del cierre' AS Que,
       IF(p.FechaHora < '2026-12-09 12:44:10', 'antes de 12:44', 'después de 12:44') AS Momento,
       COUNT(*) AS Posiciones, MIN(p.FechaHora) AS Primera, MAX(p.FechaHora) AS Ultima
FROM Posiciones p JOIN Dispositivos d ON d.Imei = p.Imei
WHERE d.Id = 1000174 AND p.FechaHora >= '2026-12-09'
GROUP BY Momento;

SELECT '5. Avisos sin transmisión de la instalación' AS Que, a.Id, a.Estatus, a.MotivoCierre, a.FechaCreacion, a.FechaCierre
FROM AvisosSinTransmision a WHERE a.IdInstalacion = 1000192 ORDER BY a.Id DESC LIMIT 5;

SELECT '6. Historial de la instalación' AS Que, h.Id, h.Accion, h.EstatusInstalacion, h.VigenteDesde, h.VigenteHasta, h.IdHistoricoInstalacion
FROM HistoricoInstalaciones h WHERE h.IdInstalacionOriginal = 1000192 OR h.IdProducto = 1000177 ORDER BY h.Id;
