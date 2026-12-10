-- Base CRM (08/12/2026, Israel): cancela la orden de instalación de prueba 10
-- (cliente de prueba Andrea Daniela Barajas Cruz) cuya orden de Next OS-000014
-- ya se borró en Next. Lo mismo que hace el botón Cancelar del CRM, pero sin
-- llamar a Next (ahí ya no existe):
--   · orden 10 -> CANCELADA, con nota;
--   · liga OS-000014 -> cancelada (si se quitara, la sincronización vería una
--     unidad sin programar y mandaría una orden nueva a la app);
--   · servicios POR_INSTALAR de la orden -> CANCELADO (si los hay).
-- OS-000013 (no cumplida) se queda como está, como historial.
-- Cargos y sobreprecios solo se muestran, no se tocan.
--   mysql ... CRM -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-08-orden-prueba-OS-000014-crm-cancelar-orden-10.sql"

SELECT 'Cargos de la orden (no se tocan)' AS Que, c.Id, c.Tipo, c.Estatus, c.Concepto, c.Total, c.IdOrdenServicioNext FROM Cargos c WHERE c.IdOrdenInstalacion = 10;
SELECT 'Sobreprecios (no se tocan)' AS Que, s.* FROM SobreprecioAutorizaciones s WHERE s.IdOrden = 10;

START TRANSACTION;
SET @motivo := 'Orden de prueba: OS-000014 borrada en Next el 08/12/2026';

UPDATE OrdenesInstalacion
   SET Estatus = 'CANCELADA', Notas = LEFT(CONCAT_WS('\n', Notas, CONCAT('Cancelada: ', @motivo)), 1000)
 WHERE Id = 10 AND Estatus = 'AGENDADA';
SET @hecho := ROW_COUNT();

UPDATE OrdenesInstalacionNext SET Estatus = 'cancelada'
 WHERE IdOrdenServicioNext = 14 AND IdOrden = 10 AND @hecho = 1;

UPDATE ServiciosCambios sc JOIN ServiciosContratados s ON s.Id = sc.IdServicio
   SET sc.Estatus = 'REEMPLAZADO', sc.FechaResolucion = NOW()
 WHERE s.IdOrdenInstalacion = 10 AND s.Estatus = 'POR_INSTALAR' AND sc.Estatus = 'PENDIENTE' AND @hecho = 1;
UPDATE ServiciosContratados
   SET Estatus = 'CANCELADO', MotivoBaja = LEFT(CONCAT('Orden de instalación cancelada: ', @motivo), 300),
       FechaBaja = CURDATE(), ProximoCorte = NULL
 WHERE IdOrdenInstalacion = 10 AND Estatus = 'POR_INSTALAR' AND @hecho = 1;

SELECT IF(@hecho = 1, 'Cancelada', 'NO SE CAMBIÓ: la orden 10 ya no estaba AGENDADA') AS Resultado,
       (SELECT Estatus FROM OrdenesInstalacion WHERE Id = 10) AS Orden10,
       (SELECT Estatus FROM OrdenesInstalacionNext WHERE IdOrdenServicioNext = 14) AS LigaOS14,
       (SELECT COUNT(*) FROM ServiciosContratados WHERE IdOrdenInstalacion = 10 AND Estatus = 'POR_INSTALAR') AS ServiciosPorInstalar;
COMMIT;
