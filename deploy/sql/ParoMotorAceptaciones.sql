-- Aceptación de responsabilidad del paro de motor (rol Cliente, NextApp), una vez por usuario y versión del texto (5/12/2026).
-- Correr ANTES de desplegar el NextAPI que la usa.
CREATE TABLE IF NOT EXISTS ParoMotorAceptaciones (
  IdUsuario BIGINT NOT NULL,
  Version VARCHAR(20) NOT NULL,
  FechaAceptacion DATETIME NOT NULL,
  PRIMARY KEY (IdUsuario, Version),
  CONSTRAINT FK_ParoMotorAceptaciones_Usuarios FOREIGN KEY (IdUsuario) REFERENCES Usuarios (Id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
