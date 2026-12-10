-- Vista previa (SOLO LECTURA) en la base del CRM: ¿algo del CRM apunta a la orden
-- de Next OS-000014? Se corre en la base CRM, no en Next.
--   mysql ... CRM -e "SOURCE /home/ubuntu/development/node/nextAPI/deploy/sql/limpieza/2026-12-08-orden-prueba-OS-000014-crm-vista-previa.sql"
-- Si todo sale en 0, no hay nada que hacer en el CRM.

SELECT 'OrdenesInstalacionNext' AS Tabla, COUNT(*) AS Filas FROM OrdenesInstalacionNext WHERE Folio = 'OS-000014'
UNION ALL SELECT 'OrdenesInstalacionApp', COUNT(*) FROM OrdenesInstalacionApp WHERE Folio = 'OS-000014';

SELECT 'Ligas por folio' AS Que, n.* FROM OrdenesInstalacionNext n WHERE n.Folio = 'OS-000014';
SELECT 'Contada en el CRM' AS Que, a.* FROM OrdenesInstalacionApp a WHERE a.Folio = 'OS-000014';
