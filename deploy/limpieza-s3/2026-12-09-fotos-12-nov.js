// Fotos y firmas en S3 de las órdenes de prueba OS-000009 a OS-000012 (12/11/2026),
// cuyas filas se borraron de Next el 09/12/2026 (deploy/sql/limpieza/2026-12-09-datos-12-nov-borrado.sql).
// Toma las credenciales del .env de nextAPI, igual que la API; no las imprime.
//
//   Revisar (no borra):  node deploy/limpieza-s3/2026-12-09-fotos-12-nov.js
//   Borrar:              node deploy/limpieza-s3/2026-12-09-fotos-12-nov.js --borrar
//
// Correr desde /home/ubuntu/development/node/nextAPI.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { S3Client, HeadObjectCommand, DeleteObjectCommand, GetBucketVersioningCommand } = require('@aws-sdk/client-s3');

const BUCKET_ESPERADO = 'nextspring';
const CLAVES = [
  // OS-000009
  'ordenes-servicio/cefcccbb-30c8-45d1-966e-8662dc13ec56.jpeg',
  'ordenes-servicio/6f099b05-da0e-48e6-8d35-b1d56d87051e.jpeg',
  'ordenes-servicio/b57bf94e-34fd-4059-8e3e-3d717099f70a.png',
  'ordenes-servicio/ec830f68-0da0-43be-ae86-c6056235b69a.png',
  // OS-000010
  'ordenes-servicio/9ccee68d-79f7-46c2-b5d6-e4bc37dbb547.jpeg',
  'ordenes-servicio/84969d5b-ebe9-4345-b31e-4b27ab4def27.jpeg',
  'ordenes-servicio/8b365192-31d7-4f7c-851d-62a5f557380d.jpeg',
  'ordenes-servicio/bbd311e8-a6c5-47ca-8cad-d1b2d9f07f7b.jpeg',
  'ordenes-servicio/182c47e0-6390-4b04-8dd3-825fd8c836a9.png',
  'ordenes-servicio/fb078219-4ca0-452e-88a2-630d404f9c0c.png',
  // OS-000011
  'ordenes-servicio/9a4954d1-dab2-44b9-bedf-9ebd33acfe43.jpeg',
  'ordenes-servicio/52c4c475-66a3-443e-a983-25fa6c6fb577.jpeg',
  'ordenes-servicio/05bcc31d-56cb-47c5-b683-b93430ddcdf8.jpeg',
  'ordenes-servicio/45785423-9de8-48e2-9be5-d43ca424e564.jpeg',
  'ordenes-servicio/7d462c49-29e0-41fb-a38e-ca87440d2dbc.png',
  'ordenes-servicio/f4d598eb-8288-4869-8488-b443a3636582.png',
  // OS-000012
  'ordenes-servicio/52a97598-c3ba-489a-ac1d-b8f4d6db8dd6.jpeg',
  'ordenes-servicio/41f48279-206c-4afb-be2b-3a37cb79939a.jpeg',
  'ordenes-servicio/3b9d66e1-b17e-4a8d-89fe-c1c07975a88c.jpeg',
  'ordenes-servicio/3521838d-8306-40dc-9256-6f462847b14d.png',
  'ordenes-servicio/a786fd13-c932-4a64-9fc1-4e9195038e19.png',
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

  try {
    const v = await s3.send(new GetBucketVersioningCommand({ Bucket: bucket }));
    console.log(`Versionado del bucket: ${v.Status || 'apagado'}${v.Status === 'Enabled' ? ' (lo borrado queda como versión anterior y se puede recuperar)' : ' (lo borrado no se puede recuperar)'}`);
  } catch (e) {
    console.log(`Versionado del bucket: no se pudo consultar (${e.name})`);
  }

  console.log(borrar ? '\nBORRANDO:' : '\nREVISIÓN (no se borra nada):');
  let existen = 0, borrados = 0, faltan = 0, errores = 0;
  for (const Key of CLAVES) {
    let tam = null;
    try {
      const h = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key }));
      tam = h.ContentLength;
      existen++;
    } catch (e) {
      if (e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) {
        faltan++;
        console.log(`  ya no existe   ${Key}`);
        continue;
      }
      errores++;
      console.log(`  ERROR (${e.name})  ${Key}`);
      continue;
    }
    if (!borrar) {
      console.log(`  existe ${String(tam).padStart(8)} bytes  ${Key}`);
      continue;
    }
    try {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
      borrados++;
      console.log(`  borrado  ${Key}`);
    } catch (e) {
      errores++;
      console.log(`  ERROR al borrar (${e.name})  ${Key}`);
    }
  }
  console.log(`\nTotal ${CLAVES.length}: existen ${existen}, ya no existían ${faltan}, errores ${errores}${borrar ? `, borrados ${borrados}` : ''}.`);
})();
