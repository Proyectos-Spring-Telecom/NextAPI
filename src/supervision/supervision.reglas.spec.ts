import {
  claveEpisodio,
  diarioPorEnviar,
  duracion,
  escaparHtml,
  fechaCorta,
  leerComando,
  porOperador,
  turnoAnterior,
  turnoDe,
  turnoPorResumir,
  venceSinAtender,
} from './supervision.reglas';

const d = (s: string) => new Date(`${s}Z`);

describe('turnos 07:30 / 19:30', () => {
  it('día, noche de la tarde y noche de la madrugada', () => {
    expect(turnoDe(d('2026-12-06T10:00:00'))).toEqual({ inicio: d('2026-12-06T07:30:00'), fin: d('2026-12-06T19:30:00'), nombre: 'Día' });
    expect(turnoDe(d('2026-12-06T21:00:00'))).toEqual({ inicio: d('2026-12-06T19:30:00'), fin: d('2026-12-07T07:30:00'), nombre: 'Noche' });
    expect(turnoDe(d('2026-12-07T03:00:00'))).toEqual({ inicio: d('2026-12-06T19:30:00'), fin: d('2026-12-07T07:30:00'), nombre: 'Noche' });
  });

  it('bordes exactos', () => {
    expect(turnoDe(d('2026-12-06T07:30:00')).nombre).toBe('Día');
    expect(turnoDe(d('2026-12-06T19:30:00')).nombre).toBe('Noche');
    expect(turnoAnterior(d('2026-12-06T07:31:00')).fin).toEqual(d('2026-12-06T07:30:00'));
  });

  it('resumen de turno: una vez por cambio y no si pasaron más de 2 h', () => {
    const ahora = d('2026-12-06T07:31:00');
    const t = turnoPorResumir(ahora, null);
    expect(t?.fin).toEqual(d('2026-12-06T07:30:00'));
    expect(turnoPorResumir(ahora, t!.fin)).toBeNull();
    expect(turnoPorResumir(d('2026-12-06T10:00:00'), d('2026-12-05T19:30:00'))).toBeNull();
  });

  it('diario a las 08:00, una vez por día', () => {
    expect(diarioPorEnviar(d('2026-12-06T07:59:00'), null)).toBeNull();
    expect(diarioPorEnviar(d('2026-12-06T08:01:00'), null)).toBe('2026-12-06');
    expect(diarioPorEnviar(d('2026-12-06T08:30:00'), '2026-12-06')).toBeNull();
    expect(diarioPorEnviar(d('2026-12-06T11:00:00'), null)).toBeNull();
  });
});

describe('episodios y tiempos', () => {
  it('clave por instalación, estado e inicio; plazo sin atender', () => {
    expect(claveEpisodio(1000036, 2, 9001)).toBe('alerta:1000036:2:9001');
    expect(venceSinAtender(d('2026-12-06T01:00:00'), d('2026-12-06T01:04:59'), 5)).toBe(false);
    expect(venceSinAtender(d('2026-12-06T01:00:00'), d('2026-12-06T01:05:00'), 5)).toBe(true);
  });

  it('promedio por operador, ignora negativos y agrupa sin usuario', () => {
    const r = porOperador([
      { operador: 'Ana López', minutos: 2 },
      { operador: 'Ana López', minutos: 4 },
      { operador: null, minutos: 10 },
      { operador: 'Beto', minutos: -1 },
    ]);
    expect(r).toEqual([
      { operador: 'Ana López', atendidas: 2, promedioMin: 3 },
      { operador: 'Sin usuario', atendidas: 1, promedioMin: 10 },
    ]);
  });

  it('duración legible y fecha corta', () => {
    expect(duracion(4)).toBe('4 min');
    expect(duracion(80)).toBe('1 h 20 min');
    expect(duracion(60 * 51)).toBe('2 d 3 h');
    expect(fechaCorta(d('2026-12-06T01:05:00'))).toBe('06/12 01:05');
  });
});

describe('texto y comandos', () => {
  it('escapa HTML de Telegram', () => {
    expect(escaparHtml('<b>Eco & 1</b>')).toBe('&lt;b&gt;Eco &amp; 1&lt;/b&gt;');
  });

  it('lee comandos con o sin @bot', () => {
    expect(leerComando('/pendientes')).toEqual({ cmd: 'pendientes', arg: '' });
    expect(leerComando('/operador@operacion_monitor_bot Juan Pérez')).toEqual({ cmd: 'operador', arg: 'Juan Pérez' });
    expect(leerComando('hola')).toBeNull();
  });
});
