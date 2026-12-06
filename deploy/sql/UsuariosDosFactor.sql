-- Doble factor (TOTP) opcional por usuario (5/12/2026). Sin fila o Activo=0 el login no cambia.
-- Correr ANTES de desplegar el NextAPI que la usa.
CREATE TABLE IF NOT EXISTS UsuariosDosFactor (
  IdUsuario BIGINT NOT NULL,
  SecretoCifrado VARCHAR(255) NOT NULL COMMENT 'TOTP cifrado AES-256-GCM (DOS_FACTOR_KEY)',
  Activo TINYINT NOT NULL DEFAULT 0,
  CodigosRespaldo TEXT NULL COMMENT 'Hashes bcrypt de los codigos de respaldo (JSON)',
  UltimoPaso BIGINT NULL COMMENT 'Ultimo paso TOTP aceptado (anti repeticion)',
  Fallos INT NOT NULL DEFAULT 0,
  BloqueadoHasta DATETIME NULL,
  FechaActivacion DATETIME NULL,
  FechaCreacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FechaActualizacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (IdUsuario),
  CONSTRAINT FK_UsuariosDosFactor_Usuarios FOREIGN KEY (IdUsuario) REFERENCES Usuarios (Id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
