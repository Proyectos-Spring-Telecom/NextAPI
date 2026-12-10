-- Borrado FÍSICO en el CRM de la prueba del 12/11/2026 (09/12/2026, Israel), clienta
-- de prueba Andrea Barajas Cruz (cliente 34). Correr después de la vista previa
-- (2026-12-09-datos-12-nov-crm-vista-previa.sql) y del borrado en Next.
--   · órdenes 6 a 9 (INSTALADAS) con sus citas, ligas con Next (OS-000009 a
--     OS-000012), marcas de hechas en la app y la operación de reprogramación 2;
--   · la liga 13 (OS-000013, orden 10): la orden 10 ya está CANCELADA y su orden de
--     Next se borra hoy. La liga 14 (OS-000014, cancelada) y la orden 10 se quedan;
--   · los cargos 1 y 2 (anticipo y resto de la venta COT-2026-0045);
--   · la cotización 51 (COT-2026-0045) con sus partidas e historial (cascada).
-- Se quedan: la ficha de la clienta, la orden 10, la orden 11 (OS-000015, en
-- revisión aparte) y la solicitud web de la que salió la cotización, si la hay.
--
-- CANDADO: si algo no coincide con lo revisado, no borra nada y lo dice. Termina en COMMIT.
--   mysql -u root -p CRM -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-09-datos-12-nov-crm-borrado.sql"

SET @c_ord    := (SELECT COUNT(*) FROM OrdenesInstalacion WHERE Id IN (6, 7, 8, 9) AND IdCliente = 34 AND Estatus = 'INSTALADA'); -- 4
SET @c_cot    := (SELECT COUNT(*) FROM Cotizaciones WHERE Id = 51 AND IdCliente = 34 AND Folio LIKE 'COT-2026-0045%');           -- 1
SET @c_cotord := (SELECT COUNT(*) FROM OrdenesInstalacion WHERE IdCotizacion = 51 AND Id <> 6);                                  -- 0
SET @c_cargos := (SELECT COUNT(*) FROM Cargos WHERE Id IN (1, 2) AND IdCliente = 34 AND Estatus = 'PENDIENTE' AND FechaPago IS NULL); -- 2
SET @c_cargex := (SELECT COUNT(*) FROM Cargos WHERE (IdCotizacion = 51 OR IdOrdenInstalacion IN (6, 7, 8, 9)
                                                     OR IdOrdenServicioNext IN (9, 10, 11, 12, 13)) AND Id NOT IN (1, 2));   -- 0
SET @c_serv   := (SELECT COUNT(*) FROM ServiciosContratados WHERE IdCotizacion = 51 OR IdOrdenInstalacion IN (6, 7, 8, 9));  -- 0
SET @c_pagos  := (SELECT COUNT(*) FROM PagosInstaladorDetalle WHERE IdOrdenServicioNext IN (9, 10, 11, 12, 13));             -- 0
SET @c_sobre  := (SELECT COUNT(*) FROM SobreprecioAutorizaciones WHERE IdOrden IN (6, 7, 8, 9) OR IdCargo IN (1, 2));       -- 0
SET @c_liga13 := (SELECT COUNT(*) FROM OrdenesInstalacionNext WHERE IdOrdenServicioNext = 13 AND IdOrden = 10 AND Folio = 'OS-000013'); -- 1

SET @ok := (@c_ord = 4 AND @c_cot = 1 AND @c_cotord = 0 AND @c_cargos = 2 AND @c_cargex = 0
            AND @c_serv = 0 AND @c_pagos = 0 AND @c_sobre = 0 AND @c_liga13 = 1);

SELECT IF(@ok, 'OK: todo coincide, se borra', 'NO SE BORRA NADA: algo cambió desde la vista previa') AS Candado,
       @c_ord AS Ordenes_4, @c_cot AS Cotizacion_1, @c_cotord AS OtrasOrdenesCot_0, @c_cargos AS Cargos_2,
       @c_cargex AS OtrosCargos_0, @c_serv AS Servicios_0, @c_pagos AS PagosInstalador_0, @c_sobre AS Sobreprecios_0,
       @c_liga13 AS Liga13_1;

START TRANSACTION;

DELETE FROM OrdenesInstalacionApp   WHERE IdOrden IN (6, 7, 8, 9) AND @ok;
DELETE FROM OperacionesNext         WHERE IdOrden IN (6, 7, 8, 9) AND @ok;
DELETE FROM OrdenesInstalacionCitas WHERE IdOrden IN (6, 7, 8, 9) AND @ok;
DELETE FROM OrdenesInstalacionNext  WHERE IdOrden IN (6, 7, 8, 9) AND @ok;
DELETE FROM OrdenesInstalacionNext  WHERE IdOrdenServicioNext = 13 AND IdOrden = 10 AND Folio = 'OS-000013' AND @ok;
DELETE FROM Cargos                  WHERE Id IN (1, 2) AND IdCliente = 34 AND Estatus = 'PENDIENTE' AND @ok;
DELETE FROM OrdenesInstalacion      WHERE Id IN (6, 7, 8, 9) AND IdCliente = 34 AND @ok;
DELETE FROM Cotizaciones            WHERE Id = 51 AND IdCliente = 34 AND @ok;

SELECT IF(@ok, 'Borrado', 'Sin cambios') AS Resultado,
       (SELECT COUNT(*) FROM OrdenesInstalacion WHERE Id IN (6, 7, 8, 9)) AS OrdenesRestantes,
       (SELECT COUNT(*) FROM OrdenesInstalacionNext WHERE IdOrdenServicioNext BETWEEN 9 AND 13) AS LigasRestantes,
       (SELECT COUNT(*) FROM Cargos WHERE Id IN (1, 2)) AS CargosRestantes,
       (SELECT COUNT(*) FROM Cotizaciones WHERE Id = 51) AS CotizacionRestante,
       (SELECT GROUP_CONCAT(CONCAT(Id, ' ', Estatus) ORDER BY Id) FROM OrdenesInstalacion WHERE IdCliente = 34) AS OrdenesQueQuedan;
COMMIT;
