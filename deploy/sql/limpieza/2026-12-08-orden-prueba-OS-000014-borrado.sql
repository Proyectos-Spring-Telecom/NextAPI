-- Borrado FÍSICO de la orden de servicio de prueba OS-000014 (08/12/2026, Israel).
-- Solo la orden y lo que cuelga de ella en cascada (respuestas, archivos y
-- pruebas). Cliente, vehículo, equipo y SIM se conservan. La bitácora no se toca.
-- Correr SOLO después de revisar la vista previa
-- (2026-12-08-orden-prueba-OS-000014-vista-previa.sql). Termina en COMMIT.
--   mysql ... Next -e "SOURCE deploy/sql/limpieza/2026-12-08-orden-prueba-OS-000014-borrado.sql"

-- Candado: solo si sigue en borrador y nada más depende de ella.
SET @id := (SELECT o.Id FROM OrdenesServicio o
            WHERE o.Folio = 'OS-000014' AND o.Estatus = 'borrador'
              AND NOT EXISTS (SELECT 1 FROM MovimientosRecurso m WHERE m.IdOrdenServicio = o.Id)
              AND NOT EXISTS (SELECT 1 FROM (SELECT IdOrdenOrigen FROM OrdenesServicio) r WHERE r.IdOrdenOrigen = o.Id));

START TRANSACTION;
DELETE FROM OrdenesServicio WHERE Id = @id;
SELECT IF(@id IS NULL, 'NO SE BORRÓ: no cumple el candado (revisar la vista previa)', 'Borrada') AS Resultado,
       (SELECT COUNT(*) FROM OrdenesServicio WHERE Folio = 'OS-000014') AS OrdenesRestantes,
       (SELECT COUNT(*) FROM OrdenServicioArchivos WHERE IdOrdenServicio = @id) AS ArchivosRestantes;
COMMIT;
