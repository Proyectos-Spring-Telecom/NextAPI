/**
 * Comandos a los rastreadores Suntech (springSuntech, `src/commands/paro.ts`
 * del socket). Next manda la intención; el socket la traduce al comando de la
 * salida 1 según el protocolo del equipo (universal, ST300 o ST210) y la
 * confirma con su respuesta.
 */

export const TIPO_PARO = 'PARO';

export interface ComandoSuntech {
  tipo: typeof TIPO_PARO;
  contenido: string;
}

/** Paro de motor: `PARO,1` activa la salida 1 (corta el motor), `PARO,0` la libera. */
export function comandoParo(activar: boolean): ComandoSuntech {
  return { tipo: TIPO_PARO, contenido: activar ? 'PARO,1' : 'PARO,0' };
}
