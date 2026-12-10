-- SOLO LECTURA (09/12/2026, Israel). Primero en Next, luego en el CRM.
-- Orden de prueba OS-000015: desinstalación del 09/12/2026 10:30, cliente de prueba
-- Andrea Daniela Barajas Cruz, vehículo RBH913D. Solo se va la orden: la
-- instalación, el vehículo, el equipo y la SIM se quedan.
--   mysql ... Next -e "SOURCE deploy/sql/limpieza/2026-12-09-orden-prueba-OS-000015-vista-previa.sql"

SET @id := (SELECT Id FROM OrdenesServicio WHERE Folio = 'OS-000015');

SELECT 'Orden (debe ser 1, programada o borrador)' AS Que, o.Id, o.Folio, o.TipoServicio, o.Estatus,
       o.IdCliente, o.IdProducto, o.IdTecnico, o.Cita, o.Origen, o.ReferenciaCrm, o.Unidad,
       o.Autorizacion, o.IdInstalacion, o.IdInstalacionResultado, o.IdInstalacionProgramada,
       o.IdInstalacionRetirada, o.IdDispositivoNuevo, o.IdSimNuevo
FROM OrdenesServicio o WHERE o.Id = @id;

SELECT 'OrdenServicioRespuestas (cascada)' AS Tabla, COUNT(*) AS Filas FROM OrdenServicioRespuestas WHERE IdOrdenServicio = @id
UNION ALL SELECT 'OrdenServicioArchivos (cascada)', COUNT(*) FROM OrdenServicioArchivos WHERE IdOrdenServicio = @id
UNION ALL SELECT 'OrdenServicioPruebas (cascada)', COUNT(*) FROM OrdenServicioPruebas WHERE IdOrdenServicio = @id
UNION ALL SELECT 'MovimientosRecurso (debe ser 0)', COUNT(*) FROM MovimientosRecurso WHERE IdOrdenServicio = @id
UNION ALL SELECT 'Órdenes que la reprograman (debe ser 0)', COUNT(*) FROM OrdenesServicio WHERE IdOrdenOrigen = @id;
