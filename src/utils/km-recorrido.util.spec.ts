import {
  calcularKmRecorrido,
  contarDescartes,
  modoCalculoKm,
  resumenComparacionKm,
  type PuntoKm,
} from './km-recorrido.util';

/** Grados de latitud por km con el radio que usa `haversine-distance` (6,378,137 m). */
const KM_LAT = 180 / (Math.PI * 6378.137);
let id = 0;
function p(minuto: number, kmNorte: number, extra: Partial<PuntoKm> = {}): PuntoKm {
  id++;
  return { id, ms: minuto * 60_000, lat: 19 + kmNorte * KM_LAT, lng: -99, ...extra };
}
const total = (pts: PuntoKm[]) => calcularKmRecorrido(pts).totalKm;

describe('calcularKmRecorrido', () => {
  beforeEach(() => {
    id = 0;
  });

  it('suma tramos consecutivos de GPS', () => {
    expect(total([p(0, 0), p(1, 1), p(2, 2)])).toBeCloseTo(2, 2);
  });

  it('serie vacía o de un punto → 0', () => {
    expect(total([])).toBe(0);
    expect(total([p(0, 0)])).toBe(0);
  });

  it('ignora coordenadas nulas o (0,0) sin contarlas como descarte', () => {
    const r = calcularKmRecorrido([
      p(0, 0),
      { id: 99, ms: 60_000, lat: 0, lng: 0 },
      { id: 98, ms: 90_000, lat: null, lng: null },
      p(2, 1),
    ]);
    expect(r.totalKm).toBeCloseTo(1, 2);
    expect(r.descartados.size).toBe(0);
  });

  it('WiFi, antena y última válida no suman; GPS, teléfono (4) y NULL sí', () => {
    const r = calcularKmRecorrido([
      p(0, 0, { fuentePosicion: 0 }),
      p(1, 300, { fuentePosicion: 1, radioM: 30 }),
      p(2, 1, { fuentePosicion: 4, radioM: 15 }),
      p(3, 400, { fuentePosicion: 2 }),
      p(4, 2, { fuentePosicion: null }),
      p(5, 500, { fuentePosicion: 3 }),
    ]);
    expect(r.totalKm).toBeCloseTo(2, 2);
    expect(contarDescartes(r.descartados)).toEqual({ impreciso: 3, salto: 0 });
  });

  it('una posición con radio mayor a 100 m no suma', () => {
    const r = calcularKmRecorrido([
      p(0, 0, { fuentePosicion: 4, radioM: 20 }),
      p(1, 50, { fuentePosicion: 4, radioM: 700 }),
      p(2, 1, { fuentePosicion: 4, radioM: 20 }),
    ]);
    expect(r.totalKm).toBeCloseTo(1, 2);
    expect(r.descartados.get(2)).toBe('impreciso');
  });

  it('quita una espiga que se va y regresa', () => {
    const r = calcularKmRecorrido([p(0, 0), p(1, 0.5), p(2, 1285), p(3, 1), p(4, 1.5)]);
    expect(r.totalKm).toBeCloseTo(1.5, 1);
    expect(contarDescartes(r.descartados).salto).toBe(1);
  });

  it('quita una excursión imposible de varias posiciones', () => {
    const r = calcularKmRecorrido([p(0, 0), p(1, 800), p(2, 801), p(3, 802), p(4, 1)]);
    expect(r.totalKm).toBeCloseTo(1, 1);
    expect(contarDescartes(r.descartados).salto).toBe(3);
  });

  it('conserva un traslado real sin regreso (no recorta por velocidad)', () => {
    // 574 km en 93 min (Querétaro → Monterrey) y se queda allá.
    const r = calcularKmRecorrido([p(0, 0), p(93, 574), p(96, 574.2), p(99, 574.4)]);
    expect(r.totalKm).toBeCloseTo(574.4, 0);
    expect(r.descartados.size).toBe(0);
  });

  it('conserva un vaivén real a velocidad posible', () => {
    // Va 3 km y regresa en 6 min (60 km/h): no es salto.
    expect(total([p(0, 0), p(3, 3), p(6, 0.1)])).toBeCloseTo(5.9, 1);
  });

  it('fechas repetidas con ruido corto no cuentan como salto', () => {
    const r = calcularKmRecorrido([p(0, 0), p(0, 0.2), p(0, 0)]);
    expect(r.descartados.size).toBe(0);
  });

  describe('odómetro', () => {
    const conOdo = (km0: number, pasos: Array<[number, number, number]>) =>
      pasos.map(([min, kmNorte, odo]) => p(min, kmNorte, { odometro: km0 + odo }));

    it('usa el odómetro cuando cuadra con el GPS (cuenta curvas)', () => {
      const r = calcularKmRecorrido(
        conOdo(1000, [
          [0, 0, 0],
          [10, 5, 6],
          [20, 10, 12],
        ]),
      );
      expect(r.fuente).toBe('odometro');
      expect(r.totalKm).toBeCloseTo(12, 5);
    });

    it('no lo usa si no cuadra (atorado o en otras unidades)', () => {
      const atorado = calcularKmRecorrido(
        conOdo(1000, [
          [0, 0, 0],
          [10, 5, 0],
          [20, 10, 0],
        ]),
      );
      expect(atorado.fuente).toBe('gps');
      expect(atorado.totalKm).toBeCloseTo(10, 1);
      const metros = calcularKmRecorrido(
        conOdo(1000, [
          [0, 0, 0],
          [10, 5, 5000],
          [20, 10, 10000],
        ]),
      );
      expect(metros.fuente).toBe('gps');
    });

    it('no lo usa si se reinicia', () => {
      const r = calcularKmRecorrido([
        p(0, 0, { odometro: 5000 }),
        p(10, 5, { odometro: 5005 }),
        p(20, 10, { odometro: 3 }),
        p(30, 15, { odometro: 8 }),
      ]);
      expect(r.fuente).toBe('gps');
    });

    it('no lo usa si menos del 90 % de las posiciones lo traen', () => {
      const r = calcularKmRecorrido([
        p(0, 0, { odometro: 100 }),
        p(10, 5),
        p(20, 10, { odometro: 111 }),
      ]);
      expect(r.fuente).toBe('gps');
    });

    it('con poco GPS (estacionado) acepta un odómetro que no avanza', () => {
      // Ruido de 0.3 km en el GPS; el odómetro no se movió.
      const r = calcularKmRecorrido(
        conOdo(800, [
          [0, 0, 0],
          [60, 0.15, 0],
          [120, 0, 0],
        ]),
      );
      expect(r.fuente).toBe('odometro');
      expect(r.totalKm).toBe(0);
    });

    it('una lectura imposible del odómetro en un tramo se queda con el GPS', () => {
      // 40 tramos de 5 km en 10 min; en el 20 el odómetro brinca 10 km en 1 min.
      const pasos: Array<[number, number, number]> = [[0, 0, 0]];
      for (let i = 1; i <= 40; i++) {
        const [min, km, odo] = pasos[i - 1];
        pasos.push(i === 20 ? [min + 1, km + 1, odo + 11] : [min + 10, km + 5, odo + 5]);
      }
      const r = calcularKmRecorrido(conOdo(0, pasos));
      expect(r.fuente).toBe('odometro');
      // id 21 = posición 20: el GPS (1 km) en lugar de los 11 km del odómetro.
      expect(r.kmPorPunto.get(21)).toBeCloseTo(1, 1);
      expect(r.kmPorPunto.get(22)).toBe(5);
    });
  });
});

describe('modoCalculoKm', () => {
  it('por defecto paralelo; acepta legado y nuevo', () => {
    expect(modoCalculoKm(undefined)).toBe('paralelo');
    expect(modoCalculoKm('cualquiera')).toBe('paralelo');
    expect(modoCalculoKm(' NUEVO ')).toBe('nuevo');
    expect(modoCalculoKm('legado')).toBe('legado');
  });
});

describe('calcularKmRecorrido: traslados sin regreso', () => {
  beforeEach(() => {
    id = 0;
  });

  it('un vuelo (~690 km/h) sí suma: un activo, reloj o teléfono puede ir en avión', () => {
    // 11.5 km por minuto durante 40 minutos, sin regreso.
    const vuelo = Array.from({ length: 41 }, (_, i) => p(i, i * 11.5));
    const r = calcularKmRecorrido(vuelo);
    expect(r.totalKm).toBeCloseTo(460, 0);
    expect(r.descartados.size).toBe(0);
  });

  it('un tramo sin regreso a más de 1,000 km/h no suma; la posición se queda', () => {
    // 500 km en 10 minutos (3,000 km/h) y luego sigue desde ahí.
    const r = calcularKmRecorrido([p(0, 0), p(1, 1), p(11, 501), p(12, 502)]);
    expect(r.totalKm).toBeCloseTo(2, 1);
    expect(contarDescartes(r.descartados)).toEqual({ impreciso: 0, salto: 1 });
  });
});

describe('resumenComparacionKm', () => {
  it('resume totales, odómetro, descartes y mayores diferencias', () => {
    const linea = resumenComparacionKm('distancia', [
      { clave: 'inst 1', legado: 4315, nuevo: 1564, fuente: 'gps', descartes: { impreciso: 633, salto: 0 } },
      { clave: 'inst 2', legado: 610.6, nuevo: 655.2, fuente: 'odometro', descartes: { impreciso: 0, salto: 0 } },
    ]);
    expect(linea).toContain('2 series');
    expect(linea).toContain('odómetro en 1');
    expect(linea).toContain('633 imprecisas');
    expect(linea).toContain('inst 1 4315→1564 (gps)');
  });
});
