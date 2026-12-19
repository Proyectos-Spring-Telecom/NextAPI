-- Geocercas desde la App: permiso por instalación (apagado de inicio).
ALTER TABLE Instalaciones ADD COLUMN GeocercasApp TINYINT NOT NULL DEFAULT 0 AFTER ConfigPanelApp;
-- Después de reiniciar NextAPI con este cambio: el permiso por cliente ya no se usa.
-- ALTER TABLE Clientes DROP COLUMN GeocercasApp;
