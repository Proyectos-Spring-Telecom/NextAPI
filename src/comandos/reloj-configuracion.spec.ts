import { configuracionVigente } from './reloj-comandos.service';

describe('configuracionVigente', () => {
  it('convierte la fila de RelojConfig a booleanos y números', () => {
    const fecha = new Date('2026-12-05T18:00:00Z');
    expect(
      configuracionVigente({
        intervaloReporteSegundos: '600' as unknown as number,
        deteccionCaida: 1,
        llamadaPorCaida: 0,
        sensibilidadCaida: '4' as unknown as number,
        fechaActualizacion: fecha,
      }),
    ).toEqual({ intervaloReporteSegundos: 600, deteccionCaida: true, llamadaPorCaida: false, sensibilidadCaida: 4, fechaActualizacion: fecha });
  });

  it('intervalo sin dato queda en null', () => {
    const r = configuracionVigente({
      intervaloReporteSegundos: null,
      deteccionCaida: 0,
      llamadaPorCaida: 0,
      sensibilidadCaida: 6,
      fechaActualizacion: null as unknown as Date,
    });
    expect(r.intervaloReporteSegundos).toBeNull();
    expect(r.deteccionCaida).toBe(false);
    expect(r.fechaActualizacion).toBeNull();
  });
});
