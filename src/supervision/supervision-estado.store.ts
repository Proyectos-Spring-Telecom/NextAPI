import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { dirname } from 'path';

/**
 * Estado mínimo de la supervisión en un archivo JSON (sin tabla nueva): qué ya
 * se avisó, el último resumen de turno y diario y el offset de getUpdates. Así
 * un reinicio no repite avisos ni resúmenes.
 */
interface Estado {
  avisados: Record<string, number>;
  ultimoFinTurno: string | null;
  ultimoDiario: string | null;
  offset: number;
}

const VIDA_AVISO_MS = 7 * 86_400_000;

export class SupervisionEstadoStore {
  private estado: Estado = { avisados: {}, ultimoFinTurno: null, ultimoDiario: null, offset: 0 };

  constructor(private readonly ruta: string) {
    try {
      const e = JSON.parse(readFileSync(ruta, 'utf8')) as Partial<Estado>;
      this.estado = {
        avisados: e.avisados && typeof e.avisados === 'object' ? e.avisados : {},
        ultimoFinTurno: e.ultimoFinTurno ?? null,
        ultimoDiario: e.ultimoDiario ?? null,
        offset: Number(e.offset) || 0,
      };
    } catch {
      /* primera vez o archivo dañado: empieza vacío */
    }
  }

  yaAvisado(clave: string): boolean {
    return clave in this.estado.avisados;
  }

  marcar(clave: string, ahora = Date.now()): void {
    this.estado.avisados[clave] = ahora;
    this.guardar();
  }

  get ultimoFinTurno(): Date | null {
    return this.estado.ultimoFinTurno ? new Date(this.estado.ultimoFinTurno) : null;
  }

  set ultimoFinTurno(d: Date | null) {
    this.estado.ultimoFinTurno = d ? d.toISOString() : null;
    this.guardar();
  }

  get ultimoDiario(): string | null {
    return this.estado.ultimoDiario;
  }

  set ultimoDiario(d: string | null) {
    this.estado.ultimoDiario = d;
    this.guardar();
  }

  get offset(): number {
    return this.estado.offset;
  }

  set offset(n: number) {
    this.estado.offset = n;
    this.guardar();
  }

  /** Olvida avisos de más de 7 días (el archivo no crece sin fin). */
  purgar(ahora = Date.now()): void {
    for (const [k, t] of Object.entries(this.estado.avisados)) if (ahora - t > VIDA_AVISO_MS) delete this.estado.avisados[k];
    this.guardar();
  }

  private guardar(): void {
    try {
      mkdirSync(dirname(this.ruta), { recursive: true });
      const tmp = `${this.ruta}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.estado));
      renameSync(tmp, this.ruta);
    } catch {
      /* sin disco no se cae nada: a lo más se repite un aviso */
    }
  }
}
