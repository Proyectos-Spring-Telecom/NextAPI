import { diaSemana, evaluarHorario, parsearHorario } from './panel-horario.util';

// Fechas «de pared como UTC»: 2026-12-10 es jueves (4).
const f = (s: string) => new Date(`${s}Z`);
const noche = parsearHorario('1,21:00,07:00,15;2,21:00,07:00,15;3,21:00,07:00,15;4,21:00,07:00,15;5,21:00,07:00,15');

describe('horario esperado de un panel', () => {
  it('parsea y calcula el día', () => {
    expect(parsearHorario('4,21:00,,10')).toEqual([{ dia: 4, armado: 1260, desarmado: null, toleranciaMin: 10 }]);
    expect(parsearHorario(null)).toEqual([]);
    expect(diaSemana(f('2026-12-10T12:00:00'))).toBe(4);
    expect(diaSemana(f('2026-12-13T12:00:00'))).toBe(7);
  });

  it('no armado pasada la tolerancia', () => {
    const dArm = f('2026-12-10T08:00:00');
    expect(evaluarHorario(noche, 'desarmado', dArm, f('2026-12-10T21:10:00'), false)).toBeNull();
    const r = evaluarHorario(noche, 'desarmado', dArm, f('2026-12-10T21:20:00'), false);
    expect(r).toMatchObject({ tipo: 'no_armado', horaArmado: '21:00', horaDesarmado: '07:00', toleranciaMin: 15 });
    expect(r?.desde.toISOString()).toBe('2026-12-10T21:15:00.000Z');
    // después de medianoche sigue contando la ventana del día anterior
    expect(evaluarHorario(noche, 'desarmado', dArm, f('2026-12-11T03:00:00'), false)?.tipo).toBe('no_armado');
    // ya terminó la ventana
    expect(evaluarHorario(noche, 'desarmado', dArm, f('2026-12-11T07:30:00'), false)).toBeNull();
  });

  it('armado (total o en casa) no avisa', () => {
    expect(evaluarHorario(noche, 'casa', f('2026-12-10T20:50:00'), f('2026-12-10T23:00:00'), false)).toBeNull();
    expect(evaluarHorario(noche, 'total', f('2026-12-10T20:50:00'), f('2026-12-10T23:00:00'), false)).toBeNull();
  });

  it('desarmado dentro de la ventana', () => {
    const r = evaluarHorario(noche, 'desarmado', f('2026-12-11T03:12:00'), f('2026-12-11T03:13:00'), false);
    expect(r?.tipo).toBe('desarmado_temprano');
    expect(r?.desde.toISOString()).toBe('2026-12-11T03:12:00.000Z');
  });

  it('sin reporte de armado reciente no avisa «no armado»', () => {
    expect(evaluarHorario(noche, 'desarmado', f('2026-11-23T08:49:00'), f('2026-12-10T22:00:00'), true)).toBeNull();
  });

  it('día sin horario y ventana sin hora de desarmado', () => {
    // sábado 12/12 no tiene fila
    expect(evaluarHorario(noche, 'desarmado', f('2026-12-12T08:00:00'), f('2026-12-12T22:00:00'), false)).toBeNull();
    const sinFin = parsearHorario('4,20:00,,0');
    expect(evaluarHorario(sinFin, 'desarmado', f('2026-12-10T08:00:00'), f('2026-12-10T23:00:00'), false)?.tipo).toBe('no_armado');
    expect(evaluarHorario(sinFin, 'desarmado', f('2026-12-10T08:00:00'), f('2026-12-11T00:30:00'), false)).toBeNull();
    // sin horaDesarmado no hay «desarmado temprano»: cuenta como no armado
    expect(evaluarHorario(sinFin, 'desarmado', f('2026-12-10T22:00:00'), f('2026-12-10T22:01:00'), false)?.tipo).toBe('no_armado');
  });
});
