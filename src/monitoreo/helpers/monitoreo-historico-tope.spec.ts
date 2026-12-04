import { errorTopeHistorico } from './monitoreo-historico.helpers';

describe('errorTopeHistorico (31 días para roles de cliente)', () => {
  it('cliente (6) dentro de 31 días → válido', () => {
    expect(errorTopeHistorico(6, '2026-11-03 00:00:00', '2026-12-03 23:59:59')).toBeNull();
  });

  it('cliente (6) o usuario (9) con más de 31 días → 400', () => {
    expect(errorTopeHistorico(6, '2026-11-01 00:00:00', '2026-12-04 00:00:00')).toMatch(/31 días/);
    expect(errorTopeHistorico(9, '2026-01-01 00:00:00', '2026-12-04 00:00:00')).toMatch(/31 días/);
  });

  it('operación (1–5, 8) sin tope', () => {
    for (const rol of [1, 2, 3, 4, 5, 8]) {
      expect(errorTopeHistorico(rol, '2025-01-01 00:00:00', '2026-12-04 00:00:00')).toBeNull();
    }
  });
});
