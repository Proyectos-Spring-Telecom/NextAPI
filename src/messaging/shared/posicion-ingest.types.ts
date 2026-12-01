import { Posiciones } from 'src/entities/Posiciones';

/**
 * Contrato común de ingest a Posiciones para cualquier gateway GPS/dashcam.
 * Cada protocolo mapea su envelope → este request y llama a PosicionIngestService.
 */
export type PosicionIngestKind = 'position' | 'alarm' | 'photo' | string;

/** URLs públicas de media (opcionales). Paths absolutos del gateway se ignoran. */
export interface PosicionIngestMedia {
  Foto1?: string | null;
  Foto2?: string | null;
  Foto3?: string | null;
  Video1?: string | null;
  Video2?: string | null;
  Video3?: string | null;
  /** ID multimedia del protocolo (p. ej. JT808) → Fotos.IdFoto, no FK de Posiciones */
  multimediaId?: number | null;
}

export interface PosicionIngestBase {
  /** Idempotencia global (ideal: SHA-256 hex 64). Prefijar por protocolo si hace falta. */
  eventId: string;
  /** jt808 | teltonika | ... */
  protocol: string;
  kind: PosicionIngestKind;
  /** Identificador del dispositivo en el gateway (NumeroSerie, etc.) */
  deviceId: string;
  routingKey: string;
  /** IMEI ya resuelto (Dispositivos.Imei) */
  imei: string;
  /** CatTipoDispositivo.Id (RASTREADOR/AVL/TELEFONO/TRACKCAM/TRACKGAS, …) */
  idTipoDispositivo?: number | null;
  /** Instalación activa del dispositivo (geocerca requiere IdInstalacion no null). */
  idInstalacion?: number | null;
  /**
   * Estatus del dispositivo (CatEstatusRecurso). Sin instalación activa la
   * posición se guarda pero no abre incidentes al cliente; 5 (inservible)
   * abre un incidente propio (docs/motor-activos.md §7).
   */
  estatusDispositivo?: number | null;
  /** JSON de auditoría → TelemetryIngestLog.PayloadJson */
  auditPayload?: unknown;
  /**
   * Mensaje atrasado que llegó cuando el equipo aún no tenía alta y se
   * guarda al darlo de alta (telemetria-huerfanos/telemetria-pendiente).
   * Va a Posiciones, pero no abre incidentes ni avisa geocercas/puntos de
   * interés: pasó hace horas y nadie lo puede atender ya.
   */
  historico?: boolean;
}

export interface PosicionIngestAlarmRequest extends PosicionIngestBase {
  kind: 'alarm' | string;
}

export interface PosicionIngestPositionRequest extends PosicionIngestBase {
  kind: 'position' | 'photo' | string;
  /** Fila lista para INSERT (Estado/Ignicion del gateway; no forzar NULL). */
  posicion: Partial<Posiciones>;
  media?: PosicionIngestMedia;
}

/**
 * Trama sin ubicación medida (regla 9 de springSocketKit: los sockets no
 * mandan coordenadas que no midieron). No va a Posiciones.
 */
export interface PosicionIngestSinUbicacionRequest extends PosicionIngestBase {
  /** Estado / IdEvento / FechaHora (hora de México) de la trama. */
  alerta: { estado: number | null; idEvento: number | null; fechaHora: Date };
  media?: PosicionIngestMedia;
}

export type PosicionIngestResult = {
  posicionId?: number;
  duplicate?: boolean;
  audited?: boolean;
};

/** Opciones del ingest de cada protocolo. */
export interface IngestOpciones {
  /** Reproceso de un mensaje guardado mientras el equipo no tenía alta. */
  historico?: boolean;
}
