-- Velocidad máxima por instalación (8/12/2026): no todos los clientes operan con 90 km/h.
-- NULL = sin límite propio (se queda como hoy: el umbral del equipo y 90 en el tablero).
-- VelocidadApp = el cliente puede cambiarla desde la app o el web (como ParoMotor para el paro).
-- Correr ANTES de desplegar el NextAPI que las lee (la entidad Instalaciones las selecciona).
ALTER TABLE Instalaciones
  ADD COLUMN VelocidadMaxima SMALLINT UNSIGNED NULL DEFAULT NULL COMMENT 'km/h; exceso de velocidad de esta unidad; NULL = umbral del equipo',
  ADD COLUMN VelocidadApp TINYINT NOT NULL DEFAULT 0 COMMENT 'El cliente puede cambiar la velocidad maxima';
