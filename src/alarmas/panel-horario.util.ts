/**
 * Horario esperado de un panel (PanelHorarios; docs/paneles-gestion.md §6).
 * Funciones puras sobre fechas «de pared como UTC» (nowMexicoCityAsUtcDate):
 * los getUTC* de esas fechas son la hora de CDMX.
 *
 * Cada fila es una ventana que empieza el día `dia` a `horaArmado` y termina a
 * `horaDesarmado` (al día siguiente si es igual o menor) o, sin horaDesarmado,
 * a la medianoche. Dentro de la ventana el panel debe estar armado:
 * - desarmado dentro de la ventana con horaDesarmado → `desarmado_temprano`;
 * - sigue desarmado pasada horaArmado + tolerancia → `no_armado`.
 */

const MIN = 60_000;
const DIA = 24 * 60 * MIN;

export interface DiaHorario {
  dia: number; // 1 = lunes … 7 = domingo
  armado: number | null; // minutos desde medianoche
  desarmado: number | null;
  toleranciaMin: number;
}

export interface FueraDeHorario {
  tipo: 'no_armado' | 'desarmado_temprano';
  desde: Date;
  horaArmado: string;
  horaDesarmado: string | null;
  toleranciaMin: number;
}

/** Subconsulta: horario del panel como «dia,HH:mm,HH:mm,tol;…» (vacío = sin horario). */
export function sqlHorarioPanel(colIdPanel: string): string {
  return `(SELECT GROUP_CONCAT(CONCAT_WS(',', ph.DiaSemana, IFNULL(TIME_FORMAT(ph.HoraArmado, '%H:%i'), ''),
                                          IFNULL(TIME_FORMAT(ph.HoraDesarmado, '%H:%i'), ''), ph.ToleranciaMin) SEPARATOR ';')
             FROM PanelHorarios ph WHERE ph.IdPanel = ${colIdPanel})`;
}

const minutos = (hhmm: string | undefined): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const hhmm = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

export function parsearHorario(txt: unknown): DiaHorario[] {
  if (typeof txt !== 'string' || !txt.trim()) return [];
  return txt
    .split(';')
    .map((f) => {
      const [dia, a, d, tol] = f.split(',');
      return { dia: Number(dia), armado: minutos(a), desarmado: minutos(d), toleranciaMin: Number(tol) || 0 };
    })
    .filter((x) => x.dia >= 1 && x.dia <= 7);
}

/** 1 = lunes … 7 = domingo de una fecha de pared. */
export function diaSemana(fecha: Date): number {
  const d = fecha.getUTCDay();
  return d === 0 ? 7 : d;
}

/**
 * ¿Está el panel fuera de su horario ahora? `armado` y `dArm` son el modo y la
 * hora del último armado o desarmado. Con `sinArmadoReciente` no se avisa
 * «no armado» (no se sabe si nadie arma o si el panel dejó de reportar).
 */
export function evaluarHorario(
  dias: DiaHorario[],
  armado: 'total' | 'casa' | 'desarmado' | null,
  dArm: Date | null,
  ahora: Date,
  sinArmadoReciente: boolean,
): FueraDeHorario | null {
  if (!dias.length || armado !== 'desarmado' || !dArm) return null;
  const hoy = Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate());
  for (const base of [hoy - DIA, hoy]) {
    const fila = dias.find((d) => d.dia === diaSemana(new Date(base)));
    if (!fila || fila.armado == null) continue;
    const inicio = base + fila.armado * MIN;
    const fin =
      fila.desarmado == null ? base + DIA : base + fila.desarmado * MIN + (fila.desarmado <= fila.armado ? DIA : 0);
    const t = ahora.getTime();
    if (t < inicio || t >= fin) continue;
    const ventana = {
      horaArmado: hhmm(fila.armado),
      horaDesarmado: fila.desarmado == null ? null : hhmm(fila.desarmado),
      toleranciaMin: fila.toleranciaMin,
    };
    const tArm = dArm.getTime();
    if (fila.desarmado != null && tArm >= inicio && tArm < fin) {
      return { tipo: 'desarmado_temprano', desde: dArm, ...ventana };
    }
    const limite = inicio + fila.toleranciaMin * MIN;
    if (t >= limite && !sinArmadoReciente) {
      return { tipo: 'no_armado', desde: new Date(Math.max(limite, tArm)), ...ventana };
    }
  }
  return null;
}
