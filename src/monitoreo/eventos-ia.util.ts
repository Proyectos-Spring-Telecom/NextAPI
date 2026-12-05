/**
 * Eventos de IA de la TrackCam (ADAS/DSM, conducción y técnicos), catálogo de
 * docs/alertas-ia-trackcam.md §3. Llegan como `IdEvento` de la posición; aquí se
 * clasifican para el histórico de NextApp (`GET /monitoreo/:id/eventos-ia`).
 */
export type CategoriaIa = 'conductor' | 'entorno' | 'conduccion' | 'tecnico';
export type NivelIa = 'urgente' | 'aviso' | 'informativo' | 'tecnico';

const CATALOGO: Record<number, { categoria: CategoriaIa; nivel: NivelIa }> = {
  // Conductor (DSM, cámara de cabina)
  20: { categoria: 'conductor', nivel: 'urgente' }, // Sobrecupo (trae foto)
  21: { categoria: 'conductor', nivel: 'aviso' },
  22: { categoria: 'conductor', nivel: 'aviso' },
  23: { categoria: 'conductor', nivel: 'aviso' },
  24: { categoria: 'conductor', nivel: 'aviso' },
  25: { categoria: 'conductor', nivel: 'aviso' },
  26: { categoria: 'conductor', nivel: 'aviso' },
  27: { categoria: 'tecnico', nivel: 'tecnico' }, // Cámara del conductor obstruida
  28: { categoria: 'conductor', nivel: 'informativo' },
  58: { categoria: 'conductor', nivel: 'informativo' },
  59: { categoria: 'conductor', nivel: 'informativo' },
  60: { categoria: 'conductor', nivel: 'aviso' },
  // Entorno (ADAS, cámara frontal)
  12: { categoria: 'entorno', nivel: 'aviso' },
  13: { categoria: 'entorno', nivel: 'aviso' },
  14: { categoria: 'entorno', nivel: 'aviso' },
  15: { categoria: 'entorno', nivel: 'aviso' },
  16: { categoria: 'entorno', nivel: 'aviso' },
  17: { categoria: 'entorno', nivel: 'aviso' },
  18: { categoria: 'tecnico', nivel: 'tecnico' }, // Falla del sistema ADAS
  19: { categoria: 'entorno', nivel: 'informativo' },
  // Conducción (acelerómetro y datos del vehículo)
  29: { categoria: 'conduccion', nivel: 'aviso' },
  30: { categoria: 'conduccion', nivel: 'aviso' },
  51: { categoria: 'conduccion', nivel: 'aviso' },
  52: { categoria: 'conduccion', nivel: 'aviso' },
  53: { categoria: 'conduccion', nivel: 'aviso' },
  54: { categoria: 'conduccion', nivel: 'informativo' },
  55: { categoria: 'conduccion', nivel: 'aviso' },
  56: { categoria: 'conduccion', nivel: 'informativo' },
  57: { categoria: 'conduccion', nivel: 'aviso' },
  // Técnicos de la cámara
  31: { categoria: 'tecnico', nivel: 'tecnico' }, // Señal de video enmascarada
  45: { categoria: 'tecnico', nivel: 'tecnico' },
  47: { categoria: 'tecnico', nivel: 'tecnico' },
  48: { categoria: 'tecnico', nivel: 'tecnico' },
  49: { categoria: 'tecnico', nivel: 'tecnico' },
  50: { categoria: 'tecnico', nivel: 'tecnico' },
};

export const IDS_EVENTOS_IA: readonly number[] = Object.keys(CATALOGO).map(Number);

export function clasificarEventoIa(idEvento: number | null | undefined): { categoria: CategoriaIa; nivel: NivelIa } | null {
  return idEvento != null ? (CATALOGO[idEvento] ?? null) : null;
}
