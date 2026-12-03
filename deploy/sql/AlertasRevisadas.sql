-- "Enterado" de alertas que no abren incidente (3 secundaria, 9 batería baja,
-- 10 falta de energía, 11 movimiento), por episodio: IdPosicionInicio es la
-- primera posición del estado. Si la unidad sale del estado y vuelve, es otro
-- episodio y vuelve a contar en el header de Monitoreo.
-- Aplicar una vez en la base `Next` antes de desplegar. Ninguna tabla existente cambia.
CREATE TABLE IF NOT EXISTS `AlertasRevisadas` (
  `Id` BIGINT NOT NULL AUTO_INCREMENT,
  `IdInstalacion` BIGINT NOT NULL,
  `Estado` INT NOT NULL,
  `IdPosicionInicio` BIGINT NOT NULL COMMENT 'Posiciones.Id donde empezó el estado (episodio)',
  `IdUsuario` BIGINT NULL,
  `Comentario` VARCHAR(500) NULL,
  `Fecha` DATETIME NOT NULL,
  PRIMARY KEY (`Id`),
  UNIQUE KEY `UQ_AlertasRevisadas_Episodio` (`IdInstalacion`, `Estado`, `IdPosicionInicio`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
