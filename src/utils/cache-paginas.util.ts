/**
 * Caché corta del cálculo completo de un reporte paginado: la página 1 calcula
 * y guarda; las siguientes del mismo usuario y la misma consulta reusan el
 * cálculo en vez de repetirlo. Acotada por vigencia, número de consultas y
 * renglones en total, para no crecer en memoria.
 */
export type OpcionesCachePaginas = {
  vigenciaMs: number;
  maxEntradas: number;
  /** Renglones sumados de todas las entradas; una consulta más grande no se guarda. */
  maxRenglones: number;
};

type Entrada<T> = { valor: T; renglones: number; venceMs: number };

export class CachePaginas<T> {
  private readonly entradas = new Map<string, Entrada<T>>();

  constructor(
    private readonly opciones: OpcionesCachePaginas,
    private readonly ahora: () => number = Date.now,
  ) {}

  obtener(clave: string): T | undefined {
    this.purgar();
    return this.entradas.get(clave)?.valor;
  }

  guardar(clave: string, valor: T, renglones: number): void {
    this.entradas.delete(clave);
    this.purgar();
    if (renglones > this.opciones.maxRenglones) return;
    // Sale primero la más vieja (orden de inserción del Map).
    while (
      this.entradas.size >= this.opciones.maxEntradas ||
      this.renglones() + renglones > this.opciones.maxRenglones
    ) {
      const masVieja = this.entradas.keys().next().value;
      if (masVieja === undefined) break;
      this.entradas.delete(masVieja);
    }
    this.entradas.set(clave, { valor, renglones, venceMs: this.ahora() + this.opciones.vigenciaMs });
  }

  get tamano(): number {
    this.purgar();
    return this.entradas.size;
  }

  private renglones(): number {
    let n = 0;
    for (const e of this.entradas.values()) n += e.renglones;
    return n;
  }

  private purgar(): void {
    const ahora = this.ahora();
    for (const [k, e] of this.entradas) if (e.venceMs <= ahora) this.entradas.delete(k);
  }
}

/** Clave estable de una consulta: mismas propiedades en cualquier orden dan la misma clave. */
export function claveConsulta(valor: unknown): string {
  return JSON.stringify(valor, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}
