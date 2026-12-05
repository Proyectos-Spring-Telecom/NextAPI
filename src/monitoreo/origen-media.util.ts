/**
 * Origen de una foto o clip: el `trigger` del gateway TrackCam cuando viene
 * (`manual` → solicitud de un usuario, `alarm`/`panic` → alarma, `scheduled` → política);
 * sin trigger (Syrus u otros), `alarma` si la posición está en estado de alerta y si no `otra`.
 */
export function origenMedia(
  estado: number | null,
  trigger?: string | null,
): 'alarma' | 'solicitud' | 'politica' | 'otra' {
  const t = String(trigger ?? '').toLowerCase();
  if (t === 'manual') return 'solicitud';
  if (t === 'alarm' || t === 'panic') return 'alarma';
  if (t === 'scheduled') return 'politica';
  return estado != null && [2, 3, 8, 10, 11].includes(estado) ? 'alarma' : 'otra';
}

