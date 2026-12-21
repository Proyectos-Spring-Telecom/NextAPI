-- Índice para los km de POST /reportes/distancia con soloResumen (21/12/2026).
--
-- Trae en el propio índice las columnas del cálculo de km, así la consulta no
-- va a la tabla por cada posición. Medido con 100 instalaciones y 21 días
-- (517 mil posiciones): leyendo solo el índice, 1.8 s; leyendo la fila, 14.8 s.
-- Sin él, un mes de toda la flota tarda ~60 s y Nginx corta a los 60.
--
-- Aplicar en la base `Next` ANTES de desplegar NextAPI con esta versión: la
-- consulta lo pide con FORCE INDEX y sin él responde error.
-- En línea (ALGORITHM=INPLACE, LOCK=NONE): las inserciones siguen mientras se
-- construye (1–3 min con ~5 M de filas, ~250 MB más de disco).
--
-- Revisar antes que no exista (si sale una fila, ya está creado):
--   SHOW INDEX FROM Posiciones WHERE Key_name = 'IX_Posiciones_Imei_Fecha_Km';

ALTER TABLE Posiciones
  ADD INDEX IX_Posiciones_Imei_Fecha_Km (Imei, FechaHora, Lat, Lng, Odometro, FuentePosicion, RadioM),
  ALGORITHM = INPLACE, LOCK = NONE;
