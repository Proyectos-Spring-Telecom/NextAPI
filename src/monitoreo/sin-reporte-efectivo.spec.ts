import { sinReporteEfectivo } from './monitoreo.mapper';

const ahora = new Date('2026-12-06T01:00:00Z');

describe('sinReporteEfectivo', () => {
  it('episodio abierto: manda el episodio', () => {
    expect(sinReporteEfectivo({ sinReporteDesde: '2026-12-05T20:00:00Z', upFechaHora: new Date('2026-12-05T20:00:00Z'), upVelocidad: 0 }, ahora)).toBe('2026-12-05T20:00:00Z');
  });
  it('se calló en movimiento a baja velocidad hace horas: sin reportar desde esa hora', () => {
    const f = new Date('2026-12-05T16:20:00Z');
    expect(sinReporteEfectivo({ upFechaHora: f, upVelocidad: 6, upIgnicion: 1 }, ahora)).toBe(f);
  });
  it('movimiento reciente: sigue en movimiento', () => {
    expect(sinReporteEfectivo({ upFechaHora: new Date('2026-12-06T00:55:00Z'), upVelocidad: 40 }, ahora)).toBeNull();
  });
  it('estacionada con reporte viejo (equipo dormido): no es sin reporte', () => {
    expect(sinReporteEfectivo({ upFechaHora: new Date('2026-12-05T23:30:00Z'), upVelocidad: 0, upIgnicion: 0 }, ahora)).toBeNull();
  });
  it('sin posición: null', () => {
    expect(sinReporteEfectivo({}, ahora)).toBeNull();
  });
});
