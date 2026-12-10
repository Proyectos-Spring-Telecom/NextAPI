-- Borrado FÍSICO de la prueba del 12/11/2026 en Next (09/12/2026, Israel).
-- Solo la clienta de prueba Andrea Daniela Barajas Cruz (cliente 33); Grupo Sizedel
-- (OS-000006, OS-000008, vehículo JEKGIF3848) NO se toca.
--   · órdenes OS-000009 a OS-000013 (respuestas, archivos y pruebas en cascada);
--   · vehículo ABCDE12345 (producto 1000437), su instalación 1000454 y su historial
--     (30, 31, 32), con los usuarios ligados a la instalación;
--   · los 13 movimientos de la prueba (161-164 y 166-174). Se quedan 159, 160 y 165
--     (traspasos de inventario sin orden) y 175 (Sizedel);
--   · el equipo 1000437 (IMEI 222) y la SIM 423 regresan al almacén como estaban
--     antes del 12/11 (estatus 1, sin cliente). El equipo 1000446 y la SIM 427 ya
--     están así y no se tocan.
-- No hay posiciones, avisos, correcciones, geocercas ni eventos de esos equipos
-- (detalle del 09/12). La ficha de la clienta se queda.
-- Las fotos y firmas de las órdenes viven en S3: se borran sus filas, no los
-- objetos (la lista sale abajo, antes del borrado).
--
-- CANDADO: si algo no coincide con el detalle revisado, no borra nada y lo dice.
-- Termina en COMMIT.
--   mysql -u root -p Next -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-09-datos-12-nov-borrado.sql"

DROP TEMPORARY TABLE IF EXISTS t_os, t_mov;

CREATE TEMPORARY TABLE t_os (Id BIGINT PRIMARY KEY) AS
SELECT Id FROM OrdenesServicio
WHERE Id IN (9, 10, 11, 12, 13) AND IdCliente = 33
  AND Folio IN ('OS-000009', 'OS-000010', 'OS-000011', 'OS-000012', 'OS-000013')
  AND (IdProducto = 1000437 OR IdProductoAutorizacion = 1000437);

CREATE TEMPORARY TABLE t_mov (Id BIGINT PRIMARY KEY) AS
SELECT Id FROM MovimientosRecurso
WHERE Id IN (161, 162, 163, 164, 166, 167, 168, 169, 170, 171, 172, 173, 174)
  AND DATE(Fecha) = '2026-11-12';

-- Comprobaciones (cada una debe dar lo esperado)
SET @c_os      := (SELECT COUNT(*) FROM t_os);                                   -- 5
SET @c_mov     := (SELECT COUNT(*) FROM t_mov);                                  -- 13
SET @c_otrosos := (SELECT COUNT(*) FROM OrdenesServicio
                   WHERE (IdProducto = 1000437 OR IdProductoAutorizacion = 1000437)
                     AND Id NOT IN (9, 10, 11, 12, 13));                         -- 0
SET @c_reprog  := (SELECT COUNT(*) FROM OrdenesServicio
                   WHERE IdOrdenOrigen IN (9, 10, 11, 12, 13)
                     AND Id NOT IN (9, 10, 11, 12, 13));                         -- 0
SET @c_movsuel := (SELECT COUNT(*) FROM MovimientosRecurso
                   WHERE (IdOrdenServicio IN (9, 10, 11, 12, 13)
                          OR IdInstalacion IN (1000452, 1000453, 1000454)
                          OR (TipoRecurso = 'producto' AND IdRecurso = 1000437))
                     AND Id NOT IN (161, 162, 163, 164, 166, 167, 168, 169, 170, 171, 172, 173, 174)); -- 0
SET @c_inst    := (SELECT COUNT(*) FROM Instalaciones WHERE IdProducto = 1000437);  -- 1 (la 1000454)
SET @c_inst54  := (SELECT COUNT(*) FROM Instalaciones WHERE Id = 1000454 AND IdProducto = 1000437 AND IdCliente = 33); -- 1
SET @c_hist    := (SELECT COUNT(*) FROM HistoricoInstalaciones WHERE IdProducto = 1000437);  -- 3
SET @c_histext := (SELECT COUNT(*) FROM HistoricoInstalaciones h
                   WHERE h.IdHistoricoInstalacion IN (SELECT Id FROM (SELECT Id FROM HistoricoInstalaciones WHERE IdProducto = 1000437) x)
                     AND h.IdProducto <> 1000437);                                -- 0
SET @c_instext := (SELECT COUNT(*) FROM Instalaciones i
                   WHERE i.IdProducto <> 1000437
                     AND (i.IdDispositivo IN (1000437, 1000446) OR i.DispositivoActivo IN (1000437, 1000446)
                          OR i.IdSim IN (423, 427) OR i.SimActivo IN (423, 427))); -- 0 (los equipos no están en otra instalación)
SET @c_disp    := (SELECT COUNT(*) FROM Dispositivos WHERE Id = 1000437 AND Imei = '222' AND Estatus = 3 AND IdCliente IS NULL); -- 1
SET @c_sim     := (SELECT COUNT(*) FROM Sims WHERE Id = 423 AND Estatus = 3 AND IdCliente IS NULL);   -- 1

SET @ok := (@c_os = 5 AND @c_mov = 13 AND @c_otrosos = 0 AND @c_reprog = 0 AND @c_movsuel = 0
            AND @c_inst = 1 AND @c_inst54 = 1 AND @c_hist = 3 AND @c_histext = 0 AND @c_instext = 0
            AND @c_disp = 1 AND @c_sim = 1);

SELECT IF(@ok, 'OK: todo coincide, se borra', 'NO SE BORRA NADA: algo cambió desde el detalle') AS Candado,
       @c_os AS Ordenes_5, @c_mov AS Movimientos_13, @c_otrosos AS OtrasOrdenes_0, @c_reprog AS Reprogramadas_0,
       @c_movsuel AS MovSueltos_0, @c_inst AS Instalaciones_1, @c_inst54 AS Inst1000454_1, @c_hist AS Historial_3,
       @c_histext AS HistAjeno_0, @c_instext AS EquiposEnOtra_0, @c_disp AS Equipo1000437_1, @c_sim AS Sim423_1;

SELECT 'Archivos en S3 que quedan huérfanos' AS Que, a.IdOrdenServicio, a.Clave, a.Ruta
FROM OrdenServicioArchivos a JOIN t_os t ON t.Id = a.IdOrdenServicio WHERE @ok ORDER BY a.IdOrdenServicio, a.Id;

-- ===== Borrado =====
START TRANSACTION;

-- Movimientos y órdenes (respuestas, archivos y pruebas se van en cascada)
DELETE m FROM MovimientosRecurso m JOIN t_mov t ON t.Id = m.Id WHERE @ok;
UPDATE OrdenesServicio o JOIN t_os t ON t.Id = o.Id SET o.IdOrdenOrigen = NULL WHERE @ok;
DELETE o FROM OrdenesServicio o JOIN t_os t ON t.Id = o.Id WHERE @ok;

-- Instalación 1000454 y lo que cuelga de ella
DELETE FROM UsuariosInstalaciones WHERE IdInstalacion IN (1000452, 1000453, 1000454) AND @ok;
DELETE FROM CorreccionesInstalacion WHERE IdInstalacion IN (1000452, 1000453, 1000454) AND @ok;
DELETE FROM AvisosSinTransmision WHERE IdInstalacion IN (1000452, 1000453, 1000454) AND @ok;
DELETE FROM EventosPuntoInteres WHERE (IdInstalacion IN (1000452, 1000453, 1000454) OR IdProducto = 1000437) AND @ok;
DELETE FROM Instalaciones WHERE Id = 1000454 AND IdProducto = 1000437 AND @ok;

-- Historial (la cadena apunta a sí misma: primero se suelta)
UPDATE HistoricoInstalaciones SET IdHistoricoInstalacion = NULL WHERE IdProducto = 1000437 AND @ok;
DELETE FROM HistoricoInstalaciones WHERE IdProducto = 1000437 AND @ok;

-- Vehículo (configuración, geocercas y puntos de interés se van en cascada)
DELETE FROM Vehiculos WHERE IdProducto = 1000437 AND @ok;
DELETE FROM Productos WHERE Id = 1000437 AND @ok;

-- Equipo y SIM regresan al almacén, como antes del 12/11
UPDATE Dispositivos SET Estatus = 1, IdCliente = NULL WHERE Id = 1000437 AND Estatus = 3 AND @ok;
UPDATE Sims SET Estatus = 1, IdCliente = NULL WHERE Id = 423 AND Estatus = 3 AND @ok;

SELECT IF(@ok, 'Borrado', 'Sin cambios') AS Resultado,
       (SELECT COUNT(*) FROM OrdenesServicio WHERE Id IN (9, 10, 11, 12, 13)) AS OrdenesRestantes,
       (SELECT COUNT(*) FROM MovimientosRecurso WHERE Id IN (161, 162, 163, 164, 166, 167, 168, 169, 170, 171, 172, 173, 174)) AS MovimientosRestantes,
       (SELECT COUNT(*) FROM Instalaciones WHERE IdProducto = 1000437) AS InstalacionesRestantes,
       (SELECT COUNT(*) FROM HistoricoInstalaciones WHERE IdProducto = 1000437) AS HistorialRestante,
       (SELECT COUNT(*) FROM Productos WHERE Id = 1000437) AS VehiculoRestante,
       (SELECT CONCAT('Estatus ', Estatus, ', cliente ', IFNULL(IdCliente, 'ninguno')) FROM Dispositivos WHERE Id = 1000437) AS Equipo1000437,
       (SELECT CONCAT('Estatus ', Estatus, ', cliente ', IFNULL(IdCliente, 'ninguno')) FROM Sims WHERE Id = 423) AS Sim423;
COMMIT;
