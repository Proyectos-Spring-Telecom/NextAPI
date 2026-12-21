import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Coordenada → dirección. */
export interface DireccionResultado {
  /** Dirección corta para la UI: vía y número, colonia y ciudad. */
  address: string;
  /** Dirección completa de Nominatim (`display_name`). */
  full: string;
}

/** Texto → coordenada. */
export interface BusquedaResultado extends DireccionResultado {
  lat: number;
  lng: number;
}

type LugarNominatim = {
  display_name?: string;
  address?: Record<string, string>;
  lat?: string;
  lon?: string;
};
/** null = Nominatim respondió sin dirección. */
type EntradaReversa = { lugar: LugarNominatim | null; expira: number };

/** Máximo de resultados de `buscar`. */
export const MAX_RESULTADOS_BUSQUEDA = 5;
/**
 * Consultas de usuario en espera. La política de Nominatim es 1 por segundo,
 * así que una fila más larga ya no llega antes de que el front se rinda (6 s):
 * mejor un 503 inmediato para que use su respaldo.
 */
export const MAX_EN_COLA = 10;
const CACHE_MAX = 20_000;
const TTL_MS = 7 * 24 * 3600_000;
const TTL_FALLO_MS = 10 * 60_000;
const TIMEOUT_MS = 5000;

/**
 * Única geocodificación de NextAPI (Nominatim / OpenStreetMap): la usan
 * `GET /geocodificacion/*` (front de Next y NextApp) y el reporte de flota.
 * Una sola fila para todo el proceso con `GEOCODIFICACION_INTERVALO_MS` entre
 * llamadas (política: máximo 1 por segundo) y caché por coordenada (~11 m,
 * 7 días; sin dirección, 10 min). `GEOCODIFICACION_ENABLED=false` la apaga.
 */
@Injectable()
export class GeocodificacionService {
  private readonly logger = new Logger(GeocodificacionService.name);
  private readonly habilitada: boolean;
  private readonly base: string;
  private readonly userAgent: string;
  private readonly intervaloMs: number;
  private readonly cacheReversa = new Map<string, EntradaReversa>();
  private readonly cacheBusqueda = new Map<string, BusquedaResultado[]>();
  private readonly enCurso = new Map<string, Promise<LugarNominatim | null>>();
  private fila: Promise<unknown> = Promise.resolve();
  private ultimaLlamada = 0;

  constructor(config: ConfigService) {
    this.habilitada =
      String(config.get('GEOCODIFICACION_ENABLED') ?? 'true').toLowerCase() !== 'false';
    // Compatibilidad: GEOCODIFICACION_URL podía traer la ruta /reverse.
    this.base = String(
      config.get('GEOCODIFICACION_URL') || 'https://nominatim.openstreetmap.org',
    )
      .replace(/\/(reverse|search)\/?$/, '')
      .replace(/\/$/, '');
    this.userAgent = String(
      config.get('GEOCODIFICACION_USER_AGENT') || 'NextAPI/1.0 (springtelecom.mx)',
    );
    const ms = Number(config.get('GEOCODIFICACION_INTERVALO_MS'));
    this.intervaloMs = Number.isFinite(ms) && ms >= 0 ? ms : 1100;
  }

  get activa(): boolean {
    return this.habilitada;
  }

  /** Consultas a Nominatim esperando turno. */
  get enCola(): number {
    return this.enCurso.size;
  }

  // ── Reporte de flota (texto largo, nunca lanza) ─────────────────────────

  /** Solo lo que ya está en caché; `undefined` = no se ha consultado. */
  enCache(lat: number, lng: number): string | null | undefined {
    const e = this.leerCache(lat, lng);
    return e === undefined ? undefined : direccionDeNominatim(e.lugar?.address);
  }

  /** Dirección con calle, colonia, ciudad, estado y CP; null si no hay o falló. */
  async direccion(lat: number, lng: number): Promise<string | null> {
    if (!this.habilitada || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    try {
      return direccionDeNominatim((await this.lugar(lat, lng))?.address);
    } catch {
      return null;
    }
  }

  // ── Endpoints (formato corto + completo; 503 si falla) ──────────────────

  /** `{ address: '', full: '' }` si Nominatim no tiene dirección para el punto. */
  async reversa(lat: number, lng: number): Promise<DireccionResultado> {
    if (!this.habilitada)
      throw new ServiceUnavailableException('Geocodificación apagada');
    const cache = this.leerCache(lat, lng);
    if (cache === undefined && this.enCola >= MAX_EN_COLA) {
      throw new ServiceUnavailableException(
        'Geocodificación ocupada; intenta en unos segundos',
      );
    }
    const lugar = cache !== undefined ? cache.lugar : await this.lugar(lat, lng);
    const full = lugar?.display_name ?? '';
    return { address: direccionCorta(lugar?.address, full), full };
  }

  /** Hasta `limite` resultados (1..5); [] si no hay. */
  async buscar(texto: string, limite = 1): Promise<BusquedaResultado[]> {
    if (!this.habilitada)
      throw new ServiceUnavailableException('Geocodificación apagada');
    const n = Math.min(MAX_RESULTADOS_BUSQUEDA, Math.max(1, Math.trunc(limite) || 1));
    const clave = `${n}|${texto.trim().toLowerCase()}`;
    const guardado = this.cacheBusqueda.get(clave);
    if (guardado) return guardado;
    if (this.enCola >= MAX_EN_COLA) {
      throw new ServiceUnavailableException(
        'Geocodificación ocupada; intenta en unos segundos',
      );
    }
    const p = this.enFila(() =>
      this.pedir<LugarNominatim[]>('/search', { q: texto, limit: String(n) }),
    );
    this.enCurso.set(`b|${clave}`, p as never);
    try {
      const arr = Array.isArray(await p) ? await p : [];
      const r = arr
        .map((x) => ({
          lat: Number(x.lat),
          lng: Number(x.lon),
          full: x.display_name ?? '',
          a: x.address,
        }))
        .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng))
        .map((x) => ({
          lat: x.lat,
          lng: x.lng,
          address: direccionCorta(x.a, x.full),
          full: x.full,
        }));
      guardar(this.cacheBusqueda, clave, r);
      return r;
    } catch (e) {
      throw this.no503(e);
    } finally {
      this.enCurso.delete(`b|${clave}`);
    }
  }

  // ── Internos ────────────────────────────────────────────────────────────

  private leerCache(lat: number, lng: number): EntradaReversa | undefined {
    const clave = claveCoordenada(lat, lng);
    const e = this.cacheReversa.get(clave);
    if (!e) return undefined;
    if (e.expira < Date.now()) {
      this.cacheReversa.delete(clave);
      return undefined;
    }
    return e;
  }

  /** Lugar de Nominatim para la coordenada (caché, una petición por coordenada). */
  private async lugar(lat: number, lng: number): Promise<LugarNominatim | null> {
    const e = this.leerCache(lat, lng);
    if (e !== undefined) return e.lugar;
    const clave = claveCoordenada(lat, lng);
    const pendiente = this.enCurso.get(clave);
    if (pendiente) return pendiente;
    const p = this.enFila(async () => {
      const previa = this.leerCache(lat, lng); // otra la resolvió mientras esperaba
      if (previa !== undefined) return previa.lugar;
      const data = await this.pedir<LugarNominatim>('/reverse', {
        lat: String(lat),
        lon: String(lng),
        zoom: '18',
      });
      return data?.address ? data : null;
    });
    this.enCurso.set(clave, p);
    try {
      const lugar = await p;
      guardar(this.cacheReversa, clave, {
        lugar,
        expira: Date.now() + (lugar ? TTL_MS : TTL_FALLO_MS),
      });
      return lugar;
    } catch (e) {
      throw this.no503(e);
    } finally {
      this.enCurso.delete(clave);
    }
  }

  private async pedir<T>(ruta: string, params: Record<string, string>): Promise<T> {
    const qs = new URLSearchParams({
      ...params,
      format: 'jsonv2',
      addressdetails: '1',
      'accept-language': 'es',
    });
    const res = await fetch(`${this.base}${ruta}?${qs}`, {
      headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Nominatim ${res.status}`);
    return (await res.json()) as T;
  }

  /** Una sola fila para todo el proceso, con el intervalo mínimo entre llamadas. */
  private enFila<T>(fn: () => Promise<T>): Promise<T> {
    const turno = this.fila.then(async () => {
      const espera = Math.max(0, this.intervaloMs - (Date.now() - this.ultimaLlamada));
      if (espera > 0) await new Promise((r) => setTimeout(r, espera));
      this.ultimaLlamada = Date.now();
      return fn();
    });
    this.fila = turno.then(
      () => undefined,
      () => undefined,
    );
    return turno;
  }

  private no503(e: unknown): ServiceUnavailableException {
    if (e instanceof ServiceUnavailableException) return e;
    this.logger.warn(`Nominatim falló: ${(e as Error)?.message ?? e}`);
    return new ServiceUnavailableException('No se pudo consultar la dirección');
  }
}

/** Dirección compacta: vía y número, colonia y municipio/ciudad (formato de sionAPI). */
export function direccionCorta(
  a: Record<string, string> | undefined,
  full: string,
): string {
  if (!a) return full;
  const via = a.road ?? a.pedestrian ?? a.footway ?? a.residential ?? '';
  const linea1 = [via, a.house_number].filter(Boolean).join(' ');
  const colonia = a.neighbourhood ?? a.suburb ?? a.quarter ?? a.village ?? '';
  const ciudad = a.city ?? a.town ?? a.municipality ?? a.county ?? '';
  const partes = [linea1, colonia, ciudad].filter((p) => p && p.trim());
  return partes.length ? partes.join(', ') : full;
}

/** Dirección larga del reporte de flota: calle, colonia, ciudad, estado, CP, México. */
export function direccionDeNominatim(
  address: Record<string, string> | undefined | null,
): string | null {
  if (!address) return null;
  const a = address;
  const partes = [
    a.road || a.pedestrian || a.path || '',
    a.suburb || a.neighbourhood || a.quarter || '',
    a.city || a.town || a.village || a.municipality || '',
    a.state || '',
    a.postcode || '',
  ].filter(Boolean);
  return partes.length ? `${partes.join(', ')}, México` : null;
}

/** Llave de caché: ~11 m (4 decimales). */
export function claveCoordenada(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

function guardar<V>(cache: Map<string, V>, clave: string, valor: V): void {
  if (cache.size >= CACHE_MAX) {
    const vieja = cache.keys().next().value;
    if (vieja !== undefined) cache.delete(vieja);
  }
  cache.set(clave, valor);
}
