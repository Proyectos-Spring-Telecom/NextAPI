import { NotificacionesAppModule } from './notificaciones-app/notificaciones-app.module';
import { SupervisionModule } from './supervision/supervision.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { UsuariosModule } from './usuarios/usuarios.module';
import { AuthModule } from './auth/auth.module';
import { BitacoraModule } from './bitacora/bitacora.module';
import { TelemetriaHuerfanosModule } from './telemetria-huerfanos/telemetria-huerfanos.module';
import { ClientesModule } from './clientes/clientes.module';
import { ModulosModule } from './modulos/modulos.module';
import { PermisosModule } from './permisos/permisos.module';
import { RolesModule } from './roles/roles.module';
import { S3Module } from './s3/s3.module';
import { MailModule } from './mail/mail.module';
import { CatalogosModule } from './catalogos/catalogos.module';
import { SimsModule } from './sims/sims.module';
import { DispositivosModule } from './dispositivos/dispositivos.module';
import { InstalacionesModule } from './instalaciones/instalaciones.module';
import { MotorActivosModule } from './motor-activos/motor-activos.module';
import { VigilanciaTransmisionModule } from './vigilancia-transmision/vigilancia-transmision.module';
import { ReporteFlotaModule } from './reporte-flota/reporte-flota.module';
import { CorreosModule } from './correos/correos.module';
import { OrdenesServicioModule } from './ordenes-servicio/ordenes-servicio.module';
import { IntegracionCrmModule } from './integracion-crm/integracion-crm.module';
import { OperadoresModule } from './operadores/operadores.module';
import { ProductosModule } from './productos/productos.module';
import { AlarmasModule } from './alarmas/alarmas.module';
import { MonitoreoModule } from './monitoreo/monitoreo.module';
import { MessagingModule } from './messaging/messaging.module';
import { ComandosModule } from './comandos/comandos.module';
import { WebhookEmitterModule } from './webhook-emitter/webhook-emitter.module';
import { PuntosInteresModule } from './puntos-interes/puntos-interes.module';
import { GeocercasModule } from './geocercas/geocercas.module';
import { NumerosEmergenciaModule } from './numeros-emergencia/numeros-emergencia.module';
import { IncidentesModule } from './incidentes/incidentes.module';
import { ReportesModule } from './reportes/reportes.module';
import { GeocodificacionModule } from './geocodificacion/geocodificacion.module';
import { LlavesApiModule } from './llaves-api/llaves-api.module';
import { WebhooksClienteModule } from './webhooks-cliente/webhooks-cliente.module';
import { InmovilizadorModule } from './inmovilizador/inmovilizador.module';
import { DespachoModule } from './despacho/despacho.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { ConsolaModule } from './consola/consola.module';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import Joi from 'joi';
import * as jwt from 'jsonwebtoken';

@Module({
  imports: [
    NotificacionesAppModule,
    SupervisionModule,
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60000, limit: 100 }],
      // Evita rate limiting por IP: genera una clave por usuario.
      // Orden de prioridad:
      // 1) JWT access token (Authorization Bearer) -> userId
      // 2) userName en body (login/verify/recuperación)
      // 3) JWT refresh token en body -> userId
      // 4) fallback a IP
      keyGenerator: (req: any) => {
        try {
          const authHeader = req?.headers?.authorization as string | undefined;
          if (authHeader?.startsWith('Bearer ')) {
            const token = authHeader.slice('Bearer '.length);
            const decoded: any = jwt.decode(token);
            return `userId:${decoded?.id ?? decoded?.userId ?? 'unknown'}`;
          }
        } catch { }

        const userName = req?.body?.userName;
        if (userName) return `userName:${userName}`;

        const refreshToken = req?.body?.refreshToken;
        if (refreshToken) {
          try {
            const decoded: any = jwt.decode(refreshToken);
            return `userId:${decoded?.id ?? decoded?.userId ?? 'unknown'}`;
          } catch { }
        }

        return `ip:${req?.ip ?? 'unknown'}`;
      },
    } as any),
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: Joi.object({
        DB_HOST: Joi.string().required(),
        DB_PORT: Joi.number().default(3306),
        DB_USER: Joi.string().required(),
        DB_PASSWORD: Joi.string().allow(''), // Puede estar vacío si no hay pass
        DB_DATABASE: Joi.string().required(),
        JWT_SECRET: Joi.string().required(),
        JWT_EXPIRES_IN: Joi.string().required(),
        JWT_REFRESH_EXPIRES_IN: Joi.string().required(),
        // Throttling (Auth) - defaults alineados a FLUJO-SEGURIDAD-AUTH.md
        THROTTLE_LOGIN_LIMIT: Joi.number().required(),
        THROTTLE_LOGIN_TTL_MS: Joi.number().required(),
        THROTTLE_PIN_LIMIT: Joi.number().required(),
        THROTTLE_PIN_TTL_MS: Joi.number().required(),
        THROTTLE_VERIFY_LIMIT: Joi.number().required(),
        THROTTLE_VERIFY_TTL_MS: Joi.number().required(),
        THROTTLE_RECUPERACION_LIMIT: Joi.number().required(),
        THROTTLE_RECUPERACION_TTL_MS: Joi.number().required(),
        THROTTLE_RECUPERACION_CONFIRMACION_LIMIT: Joi.number().required(),
        THROTTLE_RECUPERACION_CONFIRMACION_TTL_MS: Joi.number().required(),
        THROTTLE_REFRESH_LIMIT: Joi.number().required(),
        THROTTLE_REFRESH_TTL_MS: Joi.number().required(),
        THROTTLE_LOGOUT_LIMIT: Joi.number().required(),
        THROTTLE_LOGOUT_TTL_MS: Joi.number().required(),
        AWS_REGION: Joi.string().required(),
        AWS_ACCESS_KEY_ID: Joi.string().required(),
        AWS_SECRET_ACCESS_KEY: Joi.string().required(),
        AWS_S3_BUCKET: Joi.string().required(),
        UPLOAD_MAX_SIZE: Joi.string().required(),
        HOST: Joi.string().required(),
        SMTP: Joi.number().required(),
        E_MAIL: Joi.string().required(),
        MAIL_PASSWORD: Joi.string().required(),
        MAIL_FRONTEND_URL: Joi.string().optional(),
        MAIL_FRONTEND_URL_NEXT: Joi.string().optional(),
        WEBHOOK_SUBSCRIBERS: Joi.string().allow('').default(''),
        WEBHOOK_SECRET: Joi.string().allow('').default(''),
        TRACKCAM_WEBHOOK_URL: Joi.string().allow('').default(''),
        TRACKCAM_GATEWAY_URL: Joi.string().allow('').default(''),
        GATEWAY_HMAC_SECRET: Joi.string().min(16).required(),
        GATEWAY_API_KEY: Joi.string().allow('').optional(),
        // Integración CRM → órdenes de servicio (vacío = /integracion responde 503).
        CRM_HMAC_SECRET: Joi.string().allow('').default(''),
        CRM_ID_USUARIO: Joi.number().integer().optional(),
        SIA_OFFLINE_THRESHOLD_MS: Joi.number().default(600000),
        // Vigilancia de transmisión (docs/motor-activos.md §7b).
        VIGILANCIA_TRANSMISION_ENABLED: Joi.boolean().default(true),
        VIGILANCIA_PROVEEDOR_MIN: Joi.number().integer().min(1).default(3),
        COMANDOS_VIGENCIA_HORAS: Joi.number().integer().min(1).default(72),
        RABBITMQ_ENABLED: Joi.boolean().default(false),
        RABBITMQ_HOST: Joi.string().default('127.0.0.1'),
        RABBITMQ_PORT: Joi.number().default(5672),
        RABBITMQ_USERNAME: Joi.string().default('backend'),
        RABBITMQ_PASSWORD: Joi.string().allow('').default(''),
        RABBITMQ_VHOST: Joi.string().default('/'),
        RABBITMQ_EXCHANGE: Joi.string().default('telemetry'),
        RABBITMQ_DLX: Joi.string().default('telemetry.dlx'),
        RABBITMQ_QUEUE_AXPRO_EVENTS: Joi.string().default(
          'telemetry.axpro.events',
        ),
        RABBITMQ_QUEUE_AXPRO_HEARTBEATS: Joi.string().default(
          'telemetry.axpro.heartbeats',
        ),
        RABBITMQ_QUEUE_AXPRO_DLQ: Joi.string().default('telemetry.axpro.dlq'),
        RABBITMQ_PREFETCH: Joi.number().default(10),
        RABBITMQ_PREFETCH_EVENTS: Joi.number().default(10),
        RABBITMQ_PREFETCH_HEARTBEATS: Joi.number().default(50),
        RABBITMQ_QUEUE_AVL_EVENTS: Joi.string().default('telemetry.avl.events'),
        RABBITMQ_QUEUE_AVL_ALARMS: Joi.string().default('telemetry.avl.alarms'),
        RABBITMQ_QUEUE_AVL_DLQ: Joi.string().default('telemetry.avl.dlq'),
        RABBITMQ_PREFETCH_AVL: Joi.number().default(10),
        RABBITMQ_MAX_RETRIES: Joi.number().default(3),
        RABBITMQ_HEARTBEAT: Joi.number().default(60),
        RABBITMQ_RECONNECT_MAX_DELAY: Joi.number().default(30000),
        RABBITMQ_MAX_CONCURRENT_DB: Joi.number().default(5),
        CONSUMER_WATCHDOG_MINUTES: Joi.number().default(15),
        QUEUE_IDLE_WARN_SECONDS: Joi.number().default(900),
        DB_CONNECTION_LIMIT: Joi.number().default(10),
        DB_LOGGING: Joi.boolean().default(false),
        LOG_LEVEL: Joi.string()
          .valid('fatal', 'error', 'warn', 'log', 'debug', 'verbose')
          .default('log'),
        DEVICE_LOOKUP_CACHE_TTL_SEC: Joi.number().default(600),
      }),
    }),

    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'mysql',
        host: config.get<string>('DB_HOST'),
        port: config.get<number>('DB_PORT'),
        username: config.get<string>('DB_USER'),
        password: config.get<string>('DB_PASSWORD'),
        database: config.get<string>('DB_DATABASE'),
        autoLoadEntities: false,
        entities: [__dirname + '/entities/*{.ts,.js}'],
        synchronize: false, //Nunca poner en true
        dateStrings: false,
        timezone: config.get<string>('DB_TZ'),
        // true: bigint fuera de MAX_SAFE_INTEGER (p. ej. IMEI/ICCID) llega como string
        bigNumberStrings: true,
        // Solo con DB_LOGGING=true: con NODE_ENV=development imprimía ~12 consultas por mensaje de la cola
        logging: config.get<boolean>('DB_LOGGING') === true,
        extra: {
          decimalNumbers: true,
          connectionLimit: config.get<number>('DB_CONNECTION_LIMIT') ?? 10,
        },
      }),
    }),

    // Primero: sus rutas `sims/:id/historial` deben ganarle a `sims/:page/:limit`.
    MotorActivosModule,
    UsuariosModule,

    AuthModule,

    BitacoraModule,

    TelemetriaHuerfanosModule,

    ClientesModule,

    PermisosModule,

    RolesModule,

    S3Module,

    MailModule,

    ModulosModule,

    CatalogosModule,

    SimsModule,

    DispositivosModule,

    InstalacionesModule,
    OrdenesServicioModule,
    IntegracionCrmModule,

    OperadoresModule,

    ProductosModule,

    AlarmasModule,

    MonitoreoModule,

    PuntosInteresModule,

    GeocercasModule,

    NumerosEmergenciaModule,

    IncidentesModule,

    ReportesModule,
    GeocodificacionModule,
    LlavesApiModule,
    WebhooksClienteModule,
    InmovilizadorModule,
    DespachoModule,

    DashboardModule,

    ConsolaModule,

    VigilanciaTransmisionModule,

    ReporteFlotaModule,

    CorreosModule,

    MessagingModule,

    ComandosModule,

    WebhookEmitterModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule { }
