-- Paro de motor desde Next (Suntech; comandos/paro-motor.service.ts).
-- Aplicar una vez en la base `Next` antes de desplegar. Ninguna tabla existente cambia.

-- Quién pidió cada paro y por qué (ComandosDispositivo guarda el comando y su recorrido).
CREATE TABLE IF NOT EXISTS `ParoMotorSolicitudes` (
  `IdComando` BIGINT NOT NULL COMMENT 'ComandosDispositivo.Id',
  `IdInstalacion` BIGINT NOT NULL,
  `IdDispositivo` BIGINT NOT NULL,
  `Accion` VARCHAR(8) NOT NULL COMMENT 'activar | quitar',
  `Motivo` VARCHAR(255) NOT NULL,
  `IdUsuario` BIGINT NULL,
  `EnMovimiento` TINYINT NOT NULL DEFAULT 0 COMMENT '1 = se activó con el vehículo en movimiento (confirmado por el usuario)',
  `FechaCreacion` DATETIME NOT NULL,
  PRIMARY KEY (`IdComando`),
  KEY `IX_ParoMotorSolicitudes_Instalacion` (`IdInstalacion`, `IdComando`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Estado de la salida del paro que reporta cada equipo (campo Paro de la posición):
-- también refleja los paros mandados por SMS. FechaHora = desde cuándo (hora del equipo).
CREATE TABLE IF NOT EXISTS `ParoMotorEstado` (
  `Imei` BIGINT NOT NULL,
  `Activo` TINYINT NOT NULL,
  `FechaHora` DATETIME NOT NULL,
  `FechaActualizacion` DATETIME NOT NULL,
  PRIMARY KEY (`Imei`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
