import { EventEmitter } from 'events';

/**
 * Canal interno hacia la supervisión: los módulos que generan los hechos (paro,
 * acks de comandos, incidentes) solo emiten; si la supervisión está apagada,
 * nadie escucha y no pasa nada. Evita dependencias entre módulos y no cambia
 * constructores (ni sus pruebas).
 */
export const busSupervision = new EventEmitter();
busSupervision.setMaxListeners(20);

export interface ParoEnviadoEvento {
  idComando: number;
  idInstalacion: number;
  accion: string;
  motivo: string;
  enMovimiento: boolean;
  idUsuario: number | null;
  rol: number | null;
  idIncidente: number | null;
}

export interface ParoAvanceEvento {
  idComando: number;
  /** confirmado | vencido | fallido | SIN_CONEXION | SIN_RESPUESTA */
  avance: string;
}

export interface IncidenteClienteEvento {
  idIncidente: number;
  idUsuario: number | null;
  descripcion: string | null;
}

/** Panel fuera de su horario esperado (docs/paneles-gestion.md §6). Horas de pared. */
export interface PanelHorarioEvento {
  idPanel: number;
  tipo: 'no_armado' | 'desarmado_temprano';
  /** «HH:mm» del desarmado o del límite para armar. */
  hora: string;
  horaArmado: string;
  horaDesarmado: string | null;
  toleranciaMin: number;
  inmueble: string | null;
  cliente: string | null;
  armadoPor: number | null;
  armadoPorNombre: string | null;
}

export function emitirSupervision(evento: 'paro' | 'paro-avance' | 'incidente-cliente' | 'panel-horario', datos: unknown): void {
  try {
    busSupervision.emit(evento, datos);
  } catch {
    /* un listener que falla no debe tumbar al que emite */
  }
}
