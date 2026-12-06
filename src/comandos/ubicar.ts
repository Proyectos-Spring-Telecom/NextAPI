import { EnumTipoDispositivo } from 'src/common/estatus.enum';

/**
 * Transmisión forzada («Ubicar ahora»): Next pide al equipo que reporte su
 * posición en ese momento. Cada socket traduce `UBICAR` a lo de su protocolo
 * (Suntech StatusReq, TrackCam 0x8201, FA100S CR, Syrus `>QPV<`, teléfono un fix de GPS).
 */
export const TIPO_UBICAR = 'UBICAR';
export const COMANDO_UBICAR = { tipo: TIPO_UBICAR, contenido: 'UBICAR' } as const;
/** Una posición pedida que llega tarde ya no sirve. */
export const UBICAR_VIGENCIA_MS = 5 * 60_000;

/** Protocolo del socket que sabe pedir la posición a este equipo; null si ninguno. */
export function protocoloUbicar(equipo: { idTipoDispositivo?: unknown; marca?: unknown; modelo?: unknown }): string | null {
  const tipo = Number(equipo.idTipoDispositivo);
  const marca = String(equipo.marca ?? '').trim().toLowerCase();
  const modelo = String(equipo.modelo ?? '').trim().toLowerCase();
  if (tipo === EnumTipoDispositivo.TRACKCAM) return 'jt808';
  if (tipo === EnumTipoDispositivo.AVL && marca === 'suntech') return 'suntech';
  if (tipo === EnumTipoDispositivo.RELOJ && modelo.includes('fa100s')) return 'fa100s';
  // Syrus 3G (DCT) en springLegado: consulta de posición TAIP `>QPV<`.
  if (tipo === EnumTipoDispositivo.AVL && marca === 'dct' && modelo.includes('syrus')) return 'legado';
  // Teléfonos con la app de rastreo (springTrackPhone); la app vieja de Star911 va por el IIS y no recibe comandos.
  if (tipo === EnumTipoDispositivo.TELEFONO && marca !== 'star911') return 'phone';
  return null;
}
