// PDFs en S3 de órdenes de servicio que ya no existen en Next (revisión del 09/12/2026,
// deploy/limpieza-s3/2026-12-09-pdfs-revision.js): OS-000001, OS-000003 (3 versiones),
// OS-000004 (2) y OS-000012. Israel decidió borrar los 7.
// Candado por archivo: antes de borrarlo se vuelve a leer su folio del PDF y se
// confirma que coincide con el esperado y que esa orden sigue sin existir en Next.
// Credenciales del .env de nextAPI, igual que la API; no las imprime.
//
//   Revisar (no borra):  node deploy/limpieza-s3/2026-12-09-pdfs-ordenes-borradas.js
//   Borrar:              node deploy/limpieza-s3/2026-12-09-pdfs-ordenes-borradas.js --borrar
//
// Correr desde /home/ubuntu/development/node/nextAPI.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });
const { S3Client, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const mysql = require('mysql2/promise');

const BUCKET_ESPERADO = 'nextspring';
const PDFS = [
  ['OS-000001', 'ordenes-servicio/pdf/4e7aa9c6-7ce9-4e92-bad5-476d23028004.pdf'],
  ['OS-000003', 'ordenes-servicio/pdf/1edfb6d9-cf90-474b-aea1-0d4098df841b.pdf'],
  ['OS-000003', 'ordenes-servicio/pdf/00cfecda-e01d-4f4f-862e-cd8fe550c422.pdf'],
  ['OS-000003', 'ordenes-servicio/pdf/2ca7ee17-fd56-4920-962d-fb9f6bfe3b53.pdf'],
  ['OS-000004', 'ordenes-servicio/pdf/0c6bfbee-16c7-4315-8290-4fe4e99aab29.pdf'],
  ['OS-000004', 'ordenes-servicio/pdf/0e1764b8-771e-4422-ae22-1bb92761de03.pdf'],
  ['OS-000012', 'ordenes-servicio/pdf/22de90db-a13c-4efd-a105-3a8c34fa0aca.pdf'],
];

(async () => {
  const borrar = process.argv.includes('--borrar');
  const bucket = process.env.AWS_S3_BUCKET;
  if (bucket !== BUCKET_ESPERADO) {
    console.error(`El bucket del .env no es ${BUCKET_ESPERADO}: no se hace nada.`);
    process.exit(1);
  }
  const s3 = new S3Client({
    region: process.env.AWS_REGION,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY },
  });
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE,
  });
  const folios = [...new Set(PDFS.map(([f]) => f))];
  const [vivas] = await db.query('SELECT Folio FROM OrdenesServicio WHERE Folio IN (?)', [folios]);
  const [ligadas] = await db.query('SELECT COUNT(*) AS n FROM OrdenesServicio WHERE RutaPdf LIKE ?', ['%ordenes-servicio/pdf/%']);
  await db.end();
  const existen = new Set(vivas.map((r) => r.Folio));

  console.log(borrar ? 'BORRANDO:' : 'REVISIÓN (no se borra nada):');
  let ok = 0, borrados = 0, saltados = 0;
  for (const [esperado, Key] of PDFS) {
    if (existen.has(esperado)) { saltados++; console.log(`  SE SALTA: ${esperado} existe en Next  ${Key}`); continue; }
    let folio = null;
    try {
      const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key }));
      const txt = Buffer.from(await r.Body.transformToByteArray()).toString('latin1');
      folio = (txt.match(/Orden de servicio (OS-\d+)/) || [])[1] || null;
    } catch (e) {
      saltados++; console.log(`  SE SALTA: no se pudo leer (${e.name})  ${Key}`); continue;
    }
    if (folio !== esperado) { saltados++; console.log(`  SE SALTA: el PDF dice ${folio}, se esperaba ${esperado}  ${Key}`); continue; }
    ok++;
    if (!borrar) { console.log(`  listo para borrar  ${esperado}  ${Key}`); continue; }
    try {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
      borrados++; console.log(`  borrado  ${esperado}  ${Key}`);
    } catch (e) {
      saltados++; console.log(`  ERROR al borrar (${e.name})  ${Key}`);
    }
  }
  console.log(`\nTotal ${PDFS.length}: coinciden ${ok}, saltados ${saltados}${borrar ? `, borrados ${borrados}` : ''}.`);
  console.log(`Órdenes de Next con PDF vigente en S3: ${ligadas[0].n} (ninguna de estas).`);
})().catch((e) => { console.error('Error:', e.name, e.message); process.exit(1); });
