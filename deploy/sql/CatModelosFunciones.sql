-- Funciones por marca/modelo (5/12/2026): la app y el web muestran fotos, video en vivo y paro
-- según el modelo del equipo. Una cámara de accesorio en un equipo concreto va en Dispositivos.Camara.
-- Correr ANTES de desplegar el NextAPI que lee estas columnas.
ALTER TABLE CatModelos
  ADD COLUMN Camara TINYINT NOT NULL DEFAULT 0 COMMENT 'El modelo trae camara (galeria de fotos)' AFTER Descripcion,
  ADD COLUMN CamaraEnVivo TINYINT NOT NULL DEFAULT 0 COMMENT 'Video en vivo y foto/clip a peticion' AFTER Camara,
  ADD COLUMN ParoMotor TINYINT NOT NULL DEFAULT 0 COMMENT 'Admite paro de motor desde Next' AFTER CamaraEnVivo;
