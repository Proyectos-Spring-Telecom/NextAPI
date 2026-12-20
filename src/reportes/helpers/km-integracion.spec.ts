import { jornadasDelPeriodo, type PuntoOperacion } from './jornada.helpers';
import { calcularDistanciaHistoricoMonitoreo } from 'src/monitoreo/helpers/monitoreo-distancia.helpers';

const KM_LAT = 180 / (Math.PI * 6378.137);
const hora = (min: number) =>
  `2026-12-17T${String(8 + Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00`;

function punto(id: number, min: number, kmNorte: number, extra: Partial<PuntoOperacion> = {}): PuntoOperacion {
  return {
    id,
    fechaHora: hora(min),
    lat: 19 + kmNorte * KM_LAT,
    lng: -99,
    velocidad: 40,
    ignicion: 1,
    idEvento: null,
    estado: 1,
    ...extra,
  };
}

/** Recorrido de 3 km con una ubicación WiFi en Cancún a la mitad. */
const puntos: PuntoOperacion[] = [
  punto(1, 0, 0, { fuentePosicion: 0 }),
  punto(2, 2, 1, { fuentePosicion: 0 }),
  punto(3, 3, 1286, { fuentePosicion: 1, radioM: 30 }),
  punto(4, 4, 2, { fuentePosicion: 0 }),
  punto(5, 6, 3, { fuentePosicion: 0 }),
];

describe('km de la jornada', () => {
  it('nuevo: la ubicación WiFi lejana no suma', () => {
    const [j] = jornadasDelPeriodo(puntos, ['2026-12-17'], undefined, 'nuevo');
    expect(j.km).toBeCloseTo(3, 1);
  });

  it('legado: igual que antes (suma el salto)', () => {
    const [j] = jornadasDelPeriodo(puntos, ['2026-12-17'], undefined, 'legado');
    expect(j.km).toBeGreaterThan(2000);
  });
});

describe('distancia del histórico / reporte de distancia', () => {
  const desc = [...puntos].reverse().map((p) => ({
    id: p.id,
    lat: p.lat as number,
    lng: p.lng as number,
    fechaHora: p.fechaHora,
    fuentePosicion: p.fuentePosicion,
    radioM: p.radioM,
  }));

  it('nuevo: total sin el salto y la posición descartada conserva el acumulado anterior', () => {
    const r = calcularDistanciaHistoricoMonitoreo(desc, { yaOrdenadoDesc: true, calculo: 'nuevo' });
    expect(r.totalDistanciaKm).toBeCloseTo(3, 1);
    expect(r.acumuladoKmPorId.get(3)).toBe(r.acumuladoKmPorId.get(2));
    expect(r.calidad).toEqual({ fuente: 'gps', descartes: { impreciso: 1, salto: 0 } });
  });

  it('legado: sin calidad y con el salto', () => {
    const r = calcularDistanciaHistoricoMonitoreo(desc, { yaOrdenadoDesc: true, calculo: 'legado' });
    expect(r.totalDistanciaKm).toBeGreaterThan(2000);
    expect(r.calidad).toBeUndefined();
  });
});
