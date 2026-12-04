import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { HttpStringResponseFilter } from './utils/http-string-response.filter';
import { ConfigService } from '@nestjs/config';
import { logLevels } from './utils/log-levels.util';
import { noStoreMiddleware } from './utils/no-store.middleware';
import { ZonaParedInterceptor } from './common/zona-pared.interceptor';

async function bootstrap() {
  process.env.TZ = process.env.TZ || 'America/Mexico_City';
  console.log('TZ', process.env.TZ);
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    bufferLogs: true,
  });
  // LOG_LEVEL puede venir del .env, que se carga con el ConfigModule
  app.useLogger(logLevels(app.get(ConfigService).get<string>('LOG_LEVEL')));
  app.useWebSocketAdapter(new IoAdapter(app));

  // Prefijo global: todas las rutas bajo /api (auth, mesas, clientes, etc.)
  app.setGlobalPrefix('api');

  app.useGlobalFilters(new HttpStringResponseFilter());

  // Datos por usuario: nunca en caché del navegador ni de proxies.
  app.use(noStoreMiddleware);
  // NextApp (token con cli=nextapp): fechas con su zona real (-06:00) en vez de la Z de siempre.
  app.useGlobalInterceptors(new ZonaParedInterceptor());

  app.enableCors({
    origin: '*', // Permitir todas las URLs; puedes poner un array de URLs específicas
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
  });

  const config = new DocumentBuilder()
    .setTitle('Next API')
    .setDescription('Documentación de la API de NEXT')
    .setVersion('2.2.0')
    .addServer('http://localhost:3004', 'Servidor Local')
    .addServer('https://springtelecom.mx/nextAPI', 'Servidor Spring')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'bearer-token',
        description: 'Ingresa el token Bearer',
        in: 'header',
      },
      'bearer-token',
    )
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: 'X-Api-Key',
        description: 'Llave de API del cliente (solo rutas de reportes de lectura)',
      },
      'api-key',
    )
    .addTag('Autenticación', 'Endpoints de autenticación y registro')
    .addTag('Bitácora', 'Registro de actividades del sistema')
    .addTag('Clientes', 'Gestión de clientes')
    .addTag('Modulos', 'Gestión de módulos del sistema')
    .addTag('Permisos', 'Gestión de permisos')
    .addTag(
      'S3 - archivos',
      'Almacenamiento en AWS S3: subir (POST /upload), reemplazar (PATCH /update) y eliminar (DELETE /delete). Requiere JWT; el usuario en bitácora sale del token. Tipos: PNG, JPEG, PDF. Ver carpeta permitida (folder) en cada endpoint.',
    )
    .addTag('Usuarios', 'Gestión de usuarios')
    .addTag('Catálogos', 'Consulta dinámica GET /catalogos/:nombre')
    .addTag('Catálogos - Combustible', 'Tipos de combustible')
    .addTag('Catálogos - Marcas', 'Marcas de vehículos (CatMarcas)')
    .addTag('Catálogos - Modelos', 'Modelos de vehículos (CatModelos)')
    .addTag('Catálogos - Planes Telefonía', 'Planes de datos/telefonía por operador')
    .addTag('Catálogos - Telefonía', 'Operadores de telefonía (Telcel, AT&T, etc.)')
    .addTag('Alarmas', 'Listados REST de paneles y eventos (JWT, filtro por rol)')
    .addTag('Alarmas - Ingest', 'Ingest HMAC desde SpringPanel (sin JWT de usuario)')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      defaultModelsExpandDepth: 2,
      defaultModelExpandDepth: 2,
      docExpansion: 'list',
      tagsSorter: 'alpha',
    },
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await app.listen(process.env.PORT ?? 3004);
}
bootstrap();
