-- Mensajes de equipos que transmiten antes de su alta en Next.
-- El consumidor guarda aquí el envelope completo (además del contador de
-- TelemetryHuerfanos). Al darse de alta el equipo, telemetria-pendiente.scheduler
-- los pasa a Posiciones como históricos (sin incidentes ni avisos) y los borra.
-- Lo que no se da de alta se borra a los TELEMETRY_PENDIENTE_DIAS (15 por defecto).
-- Aplicar una vez en la base `Next` antes de desplegar.
CREATE TABLE IF NOT EXISTS `TelemetryPendiente` (
  `Id` BIGINT NOT NULL AUTO_INCREMENT,
  `Protocol` VARCHAR(16) NOT NULL COMMENT 'fa100s | jimi | phone | suntech | legado',
  `DeviceId` VARCHAR(32) NOT NULL COMMENT 'IMEI con el que se busca en Dispositivos',
  `EventId` VARCHAR(128) NOT NULL,
  `RoutingKey` VARCHAR(128) NULL,
  `Envelope` MEDIUMTEXT NOT NULL COMMENT 'JSON tal como llegó del socket',
  `Recibido` DATETIME NOT NULL,
  PRIMARY KEY (`Id`),
  UNIQUE KEY `UQ_TelemetryPendiente_EventId` (`EventId`),
  KEY `IX_TelemetryPendiente_Equipo` (`Protocol`, `DeviceId`, `Id`),
  KEY `IX_TelemetryPendiente_Recibido` (`Recibido`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
