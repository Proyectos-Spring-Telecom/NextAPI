-- Permiso por cliente para crear y asociar geocercas desde la App (apagado de inicio).
ALTER TABLE Clientes ADD COLUMN GeocercasApp TINYINT NOT NULL DEFAULT 0 AFTER Estatus;
