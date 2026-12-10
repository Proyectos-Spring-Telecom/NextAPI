// SOLO LECTURA (09/12/2026, Israel): PDFs de órdenes de servicio en S3
// (ordenes-servicio/pdf/) cuya orden ya no existe en Next.
// Cada vez que se comparte una orden se sube un PDF nuevo y el anterior se queda
// (para no romper enlaces ya enviados), así que un PDF que no es el vigente no es
// por fuerza basura: se clasifica por el folio que trae el propio PDF
// (título "Orden de servicio OS-…"):
//   · vigente: es el RutaPdf actual de su orden;
//   · versión anterior: su orden existe (se queda);
//   · orden borrada: el folio ya no existe en Next  <- candidatos a borrar;
//   · sin folio legible: no se pudo leer el título.
// Credenciales del .env de nextAPI (base y S3), igual que la API; no las imprime.
// No borra nada.
//   cd /home/ubuntu/development/node/nextAPI && node deploy/limpieza-s3/2026-12-09-pdfs-revision.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });
const { S3Client, ListObjectsV2Command, GetObjectCommand } = require('@aws-sdk/client-s3');
const mysql = require('mysql2/promise');

const PREFIJO = 'ordenes-servicio/pdf/';

function folioDelPdf(buf) {
  const txt = buf.toString('latin1');
  const lit = txt.match(/Orden de servicio (OS-\d+)/);
  if (lit) return lit[1];
  // Título en UTF-16 (hex o binario), por si acaso
  const hex = Buffer.from('OS-', 'utf16le').swap16().toString('hex').toUpperCase();
  const m = txt.match(new RegExp('<FEFF[0-9A-Fa-f]*?(' + hex + '(?:003[0-9])+)', 'i'));
  if (m) return Buffer.from(m[1], 'hex').swap16().toString('utf16le');
  return null;
}

(async () => {
  const bucket = process.env.AWS_S3_BUCKET;
  const s3 = new S3Client({
    region: process.env.AWS_REGION,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY },
  });
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE,
  });
  const [ordenes] = await db.query('SELECT Id, Folio, RutaPdf FROM OrdenesServicio');
  await db.end();
  const folios = new Set(ordenes.map((o) => o.Folio));
  const vigentes = new Set(ordenes.filter((o) => o.RutaPdf).map((o) => new URL(o.RutaPdf).pathname.slice(1)));

  const objetos = [];
  let token;
  do {
    const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: PREFIJO, ContinuationToken: token }));
    objetos.push(...(r.Contents || []));
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);

  const grupos = { vigente: [], anterior: [], borrada: [], ilegible: [] };
  for (const o of objetos) {
    if (vigentes.has(o.Key)) { grupos.vigente.push({ ...o }); continue; }
    const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: o.Key }));
    const buf = Buffer.from(await r.Body.transformToByteArray());
    const folio = folioDelPdf(buf);
    const fila = { ...o, folio };
    if (!folio) grupos.ilegible.push(fila);
    else if (folios.has(folio)) grupos.anterior.push(fila);
    else grupos.borrada.push(fila);
  }

  const fecha = (d) => new Date(d).toISOString().slice(0, 16).replace('T', ' ');
  console.log(`PDFs en ${PREFIJO}: ${objetos.length}`);
  console.log(`  vigentes (RutaPdf de su orden): ${grupos.vigente.length}`);
  console.log(`  versiones anteriores de órdenes que existen: ${grupos.anterior.length}`);
  console.log(`  de órdenes que ya no existen en Next: ${grupos.borrada.length}`);
  console.log(`  sin folio legible: ${grupos.ilegible.length}`);
  if (grupos.borrada.length) {
    console.log('\nDe órdenes que ya no existen (candidatos a borrar):');
    grupos.borrada.sort((a, b) => a.folio.localeCompare(b.folio) || new Date(a.LastModified) - new Date(b.LastModified))
      .forEach((f) => console.log(`  ${f.folio}  ${fecha(f.LastModified)} UTC  ${String(f.Size).padStart(8)} bytes  ${f.Key}`));
  }
  if (grupos.ilegible.length) {
    console.log('\nSin folio legible (no se tocan):');
    grupos.ilegible.forEach((f) => console.log(`  ${fecha(f.LastModified)} UTC  ${String(f.Size).padStart(8)} bytes  ${f.Key}`));
  }
})().catch((e) => { console.error('Error:', e.name, e.message); process.exit(1); });
