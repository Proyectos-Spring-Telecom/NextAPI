-- Gestión de paneles de alarma, nivel 1 (10/12/2026). Contrato: docs/paneles-gestion.md.
--
-- Todo vive en Next; no se le manda nada al panel (SIA es de un solo sentido).
-- Nombres de zonas, usuarios del teclado, contactos, procedimientos y horario
-- esperado por panel. IdPanel = PanelAlarma.IdDispositivo.
--
-- Solo crea tablas nuevas. Aplicar en la base `Next` ANTES de desplegar
-- NextAPI con esta versión. Se puede correr dos veces.

CREATE TABLE IF NOT EXISTS `PanelZonas` (
  `Id` bigint NOT NULL AUTO_INCREMENT,
  `IdPanel` bigint NOT NULL,
  `Zona` int NOT NULL COMMENT 'Número de zona que manda el panel',
  `Nombre` varchar(60) NOT NULL COMMENT 'Lo que ven monitoreo y el cliente: «Puerta de bodega»',
  `Tipo` varchar(20) NULL COMMENT 'panico | intrusion | incendio | sirena | repetidor | otro',
  `Ubicacion` varchar(150) NULL COMMENT 'Referencia para quien acude: «planta baja, junto a caja»',
  `IdUsuario` bigint NOT NULL COMMENT 'Último que la editó',
  `FechaCreacion` datetime NOT NULL,
  `FechaActualizacion` datetime NOT NULL,
  `Estatus` tinyint NOT NULL DEFAULT 1,
  PRIMARY KEY (`Id`),
  UNIQUE KEY `UQ_PanelZonas_Panel_Zona` (`IdPanel`, `Zona`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `PanelUsuariosCodigo` (
  `Id` bigint NOT NULL AUTO_INCREMENT,
  `IdPanel` bigint NOT NULL,
  `Codigo` int NOT NULL COMMENT 'Código de usuario del teclado o la app del panel (EventoAlarma.CodigoUsuario)',
  `Nombre` varchar(100) NOT NULL,
  `Puesto` varchar(60) NULL,
  `Telefono` varchar(20) NULL,
  `IdUsuario` bigint NOT NULL,
  `FechaCreacion` datetime NOT NULL,
  `FechaActualizacion` datetime NOT NULL,
  `Estatus` tinyint NOT NULL DEFAULT 1,
  PRIMARY KEY (`Id`),
  UNIQUE KEY `UQ_PanelUsuariosCodigo_Panel_Codigo` (`IdPanel`, `Codigo`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `PanelContactos` (
  `Id` bigint NOT NULL AUTO_INCREMENT,
  `IdPanel` bigint NOT NULL,
  `Orden` tinyint NOT NULL COMMENT '1 = primero a quien se llama',
  `Nombre` varchar(100) NOT NULL,
  `Relacion` varchar(60) NULL COMMENT 'Encargado, dueño, guardia, policía…',
  `Telefono` varchar(20) NOT NULL,
  `TelefonoAlterno` varchar(20) NULL,
  `Notas` varchar(250) NULL COMMENT 'Horario en que contesta, etc.',
  `IdUsuario` bigint NOT NULL,
  `FechaCreacion` datetime NOT NULL,
  `FechaActualizacion` datetime NOT NULL,
  `Estatus` tinyint NOT NULL DEFAULT 1,
  PRIMARY KEY (`Id`),
  KEY `IX_PanelContactos_Panel` (`IdPanel`, `Estatus`, `Orden`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `PanelProcedimientos` (
  `Id` bigint NOT NULL AUTO_INCREMENT,
  `IdPanel` bigint NOT NULL,
  `Tipo` varchar(20) NOT NULL COMMENT 'general | panico | intrusion | energia | sabotaje | sin_armar',
  `Instrucciones` text NOT NULL,
  `IdUsuario` bigint NOT NULL,
  `FechaCreacion` datetime NOT NULL,
  `FechaActualizacion` datetime NOT NULL,
  `Estatus` tinyint NOT NULL DEFAULT 1,
  PRIMARY KEY (`Id`),
  UNIQUE KEY `UQ_PanelProcedimientos_Panel_Tipo` (`IdPanel`, `Tipo`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `PanelHorarios` (
  `Id` bigint NOT NULL AUTO_INCREMENT,
  `IdPanel` bigint NOT NULL,
  `DiaSemana` tinyint NOT NULL COMMENT '1 = lunes … 7 = domingo',
  `HoraArmado` time NULL COMMENT 'Debe quedar armado a más tardar a esta hora; NULL = ese día no se exige',
  `HoraDesarmado` time NULL COMMENT 'Desarmar antes de esta hora es fuera de horario; NULL = sin límite',
  `ToleranciaMin` smallint NOT NULL DEFAULT 15,
  `IdUsuario` bigint NOT NULL,
  `FechaCreacion` datetime NOT NULL,
  `FechaActualizacion` datetime NOT NULL,
  PRIMARY KEY (`Id`),
  UNIQUE KEY `UQ_PanelHorarios_Panel_Dia` (`IdPanel`, `DiaSemana`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
