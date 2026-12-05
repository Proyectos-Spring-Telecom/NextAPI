-- Índice para unir Posiciones con su registro de ingesta (origen de fotos/clips en /historico).
-- En línea: no bloquea escrituras (InnoDB INPLACE). ~3.9 M filas, tarda unos minutos.
ALTER TABLE TelemetryIngestLog
  ADD INDEX IX_TelemetryIngestLog_PosicionId (PosicionId),
  ALGORITHM = INPLACE, LOCK = NONE;
