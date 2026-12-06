import { calcularOnline } from './alarmas-mapper';

describe('calcularOnline (hora de pared de México)', () => {
  // 17:30 de pared = 23:30 UTC real.
  const ahoraPared = Date.parse('2026-12-06T17:30:00Z');
  const umbral = 60_000;

  it('heartbeat de hace 20 s leído de MySQL (pared con Z falsa) = en línea', () => {
    expect(calcularOnline(new Date('2026-12-06T17:29:40Z'), umbral, ahoraPared)).toBe(true);
    expect(calcularOnline('2026-12-06T17:29:40.000Z', umbral, ahoraPared)).toBe(true);
    expect(calcularOnline('2026-12-06 17:29:40', umbral, ahoraPared)).toBe(true);
  });

  it('heartbeat de hace 2 min = sin comunicación', () => {
    expect(calcularOnline(new Date('2026-12-06T17:28:00Z'), umbral, ahoraPared)).toBe(false);
  });

  it('sin heartbeat o inválido = sin comunicación', () => {
    expect(calcularOnline(null, umbral, ahoraPared)).toBe(false);
    expect(calcularOnline('basura', umbral, ahoraPared)).toBe(false);
  });

  it('texto con desfase explícito es instante real (contra Date.now)', () => {
    const reciente = new Date(Date.now() - 10_000).toISOString().replace('Z', '+00:00');
    expect(calcularOnline(reciente, umbral, ahoraPared)).toBe(true);
  });
});
