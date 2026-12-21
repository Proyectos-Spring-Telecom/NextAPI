import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';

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

/** Máximo de resultados de `buscar`. */
export const MAX_RESULTADOS_BUSQUEDA = 5;
const CACHE_MAX = 20_000;
/** 4 decimales ≈ 11 m: junta el vaivén del GPS de una unidad detenida. */
const PRECISION = 4;
/**
 * Consultas a Nominatim en espera. La política de Nominatim es 1 por segundo,
 * así que una fila más larga ya no llega antes de que el front se rinda (6 s);
 * mejor un 503 inmediato para que use su respaldo.
 */
export const MAX_EN_COLA = 10;

/**
 * Geocodificación con Nominatim (OpenStreetMap), traída de sionAPI para que el
 * front de Next no dependa de Sion (21/12/2026). Mismo formato de respuesta.
 * - Caché en memoria por coordenada redondeada y por texto: una dirección no cambia.
 * - Una sola fila para todos los usuarios, con al menos `NOMINATIM_MIN_INTERVAL_MS`
 *   entre llamadas (política de uso: 1 por segundo y User-Agent identificable).
 */
@Injectable()
export class GeocodificacionService {
  private readonly logger = new Logger(GeocodificacionService.name);
  private readonly http: AxiosInstance;
  private readonly intervaloMs: number;
  private readonly cacheReversa = new Map<string, DireccionResultado>();
  private readonly cacheBusqueda = new Map<string, BusquedaResultado[]>();
  private fila: Promise<unknown> = Promise.resolve();
  private ultimaLlamada = 0;
  private enCola = 0;

  constructor(config: ConfigService) {
    this.intervaloMs = Number(config.get('NOMINATIM_MIN_INTERVAL_MS') ?? 1100);
    this.http = axios.create({
      baseURL: String(
        config.get('NOMINATIM_BASE_URL') ?? 'https://nominatim.openstreetmap.org',
      ),
      timeout: 10_000,
      headers: {
        'User-Agent': String(
          config.get('NOMINATIM_USER_AGENT') ?? 'NextAPI/1.0 (springtelecom.mx)',
        ),
      },
    });
  }

  async reversa(lat: number, lng: number): Promise<DireccionResultado> {
    const clave = `${lat.toFixed(PRECISION)},${lng.toFixed(PRECISION)}`;
    const guardado = this.cacheReversa.get(clave);
    if (guardado) return guardado;
    const r = await this.enFila(async () => {
      const res = await this.http.get('/reverse', {
        params: {
          format: 'jsonv2',
          lat,
          lon: lng,
          zoom: 18,
          addressdetails: 1,
          'accept-language': 'es',
        },
      });
      const data = (res.data ?? {}) as {
        display_name?: string;
        address?: Record<string, string>;
      };
      const full = data.display_name ?? '';
      return { address: direccionCorta(data.address, full), full };
    });
    guardar(this.cacheReversa, clave, r);
    return r;
  }

  /** Hasta `limite` resultados (1..5); [] si no hay. */
  async buscar(texto: string, limite = 1): Promise<BusquedaResultado[]> {
    const n = Math.min(MAX_RESULTADOS_BUSQUEDA, Math.max(1, Math.trunc(limite) || 1));
    const clave = `${n}|${texto.trim().toLowerCase()}`;
    const guardado = this.cacheBusqueda.get(clave);
    if (guardado) return guardado;
    const r = await this.enFila(async () => {
      const res = await this.http.get('/search', {
        params: {
          format: 'jsonv2',
          q: texto,
          limit: n,
          addressdetails: 1,
          'accept-language': 'es',
        },
      });
      const arr = (Array.isArray(res.data) ? res.data : []) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
        address?: Record<string, string>;
      }>;
      return arr
        .map((x) => ({
          lat: Number(x.lat),
          lng: Number(x.lon),
          full: x.display_name ?? '',
          address: x.address,
        }))
        .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng))
        .map((x) => ({
          lat: x.lat,
          lng: x.lng,
          address: direccionCorta(x.address, x.full),
          full: x.full,
        }));
    });
    guardar(this.cacheBusqueda, clave, r);
    return r;
  }

  /** Encola una llamada a Nominatim respetando el intervalo mínimo. */
  private enFila<T>(fn: () => Promise<T>): Promise<T> {
    if (this.enCola >= MAX_EN_COLA) {
      throw new ServiceUnavailableException(
        'Geocodificación ocupada; intenta en unos segundos',
      );
    }
    this.enCola++;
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
    return turno
      .catch((error: unknown) => {
        this.logger.warn(`Nominatim falló: ${(error as Error)?.message ?? error}`);
        throw new ServiceUnavailableException('No se pudo consultar la dirección');
      })
      .finally(() => {
        this.enCola--;
      });
  }
}

/** Dirección compacta: vía y número, colonia y municipio/ciudad (igual que sionAPI). */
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

function guardar<V>(cache: Map<string, V>, clave: string, valor: V): void {
  if (cache.size >= CACHE_MAX) {
    const vieja = cache.keys().next().value;
    if (vieja !== undefined) cache.delete(vieja);
  }
  cache.set(clave, valor);
}
