import {
  claveEpisodio,
  duracion,
  escaparHtml,
  fechaCorta,
  leerComando,
  paginar,
  periodoDeComando,
  periodoDeConsulta,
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

describe('periodo de los comandos de detalle', () => {
  it('turno en curso por defecto y el anterior con «anterior»', () => {
    const ahora = d('2026-12-10T09:00:00');
    expect(periodoDeComando('', ahora)).toEqual({ desde: d('2026-12-10T07:30:00'), hasta: ahora, nombre: 'turno de día en curso', texto: '' });
    expect(periodoDeComando('anterior', ahora)).toEqual({ desde: d('2026-12-09T19:30:00'), hasta: d('2026-12-10T07:30:00'), nombre: 'turno de noche anterior', texto: '' });
    expect(periodoDeComando('LORD 247 Anterior', ahora).texto).toBe('LORD 247');
    expect(periodoDeComando('Juan Belmontes', ahora)).toMatchObject({ texto: 'Juan Belmontes', nombre: 'turno de día en curso' });
  });
});

describe('periodo y paginado de la API', () => {
  const ahora = d('2026-12-10T09:00:00');
  it('turno por omisión, anterior y días completos', () => {
    expect(periodoDeConsulta({}, ahora).nombre).toBe('turno de día en curso');
    expect(periodoDeConsulta({ turno: 'anterior' }, ahora).desde).toEqual(d('2026-12-09T19:30:00'));
    expect(periodoDeConsulta({ fechaInicio: '2026-12-01', fechaFin: '2026-12-07' }, ahora)).toEqual({
      desde: d('2026-12-01T00:00:00'),
      hasta: d('2026-12-08T00:00:00'),
      nombre: 'del 2026-12-01 al 2026-12-07',
    });
    expect(periodoDeConsulta({ fechaInicio: '2026-12-10' }, ahora).hasta).toEqual(ahora);
  });
  it('rechaza formato, turno y rango de más de 31 días', () => {
    expect(() => periodoDeConsulta({ fechaInicio: '10/12/2026' }, ahora)).toThrow('YYYY-MM-DD');
    expect(() => periodoDeConsulta({ turno: 'ayer' }, ahora)).toThrow('turno');
    expect(() => periodoDeConsulta({ fechaInicio: '2026-10-01', fechaFin: '2026-12-01' }, ahora)).toThrow('31 días');
  });
  it('paginado', () => {
    const xs = Array.from({ length: 120 }, (_, i) => i);
    expect(paginar(xs).paginated).toEqual({ total: 120, page: 1, lastPage: 3, limit: 50 });
    expect(paginar(xs, 3, 50).data).toEqual(xs.slice(100));
    expect(paginar(xs, 9, 1000).paginated).toEqual({ total: 120, page: 1, lastPage: 1, limit: 200 });
  });
});
