-- Funciones por instalación (5/12/2026): además de que el modelo las soporte, operación las
-- enciende en cada instalación (el cliente puede no quererlas o el vehículo no permitirlas).
-- Todo arranca apagado. Correr ANTES de desplegar el NextAPI que las lee.
ALTER TABLE Instalaciones
  ADD COLUMN Fotos TINYINT NOT NULL DEFAULT 0 COMMENT 'Galeria de fotos encendida',
  ADD COLUMN CamaraEnVivo TINYINT NOT NULL DEFAULT 0 COMMENT 'Video en vivo y foto/clip a peticion encendidos',
  ADD COLUMN ParoMotor TINYINT NOT NULL DEFAULT 0 COMMENT 'Paro de motor encendido';
