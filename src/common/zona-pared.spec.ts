import { of, lastValueFrom } from 'rxjs';
import { aZonaPared } from './zona-pared.util';
import { ZonaParedInterceptor } from './zona-pared.interceptor';

describe('aZonaPared', () => {
  it('ISO con Z y Date (hora de pared de México) → mismo valor con -06:00', () => {
    const r = aZonaPared({
      fechaHora: '2026-12-04T15:26:02.000Z',
      ultimoLogin: new Date('2026-12-04T15:14:35.000Z'),
      posiciones: [{ fecha: '2026-12-04T15:25:58', fechaHora: '2026-12-04T15:25:58.000Z' }],
      nombre: 'Z', velocidad: 0, nada: null,
    });
    expect(r).toEqual({
      fechaHora: '2026-12-04T15:26:02.000-06:00',
      ultimoLogin: '2026-12-04T15:14:35.000-06:00',
      posiciones: [{ fecha: '2026-12-04T15:25:58', fechaHora: '2026-12-04T15:25:58.000-06:00' }],
      nombre: 'Z', velocidad: 0, nada: null,
    });
  });
});

describe('ZonaParedInterceptor', () => {
  const ctx = (user?: object) =>
    ({ getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;
  const body = { fechaHora: '2026-12-04T15:26:02.000Z' };

  it('sesión nextapp → con zona', async () => {
    const r = await lastValueFrom(new ZonaParedInterceptor().intercept(ctx({ cli: 'nextapp' }), { handle: () => of(body) }));
    expect(r).toEqual({ fechaHora: '2026-12-04T15:26:02.000-06:00' });
  });

  it('web (sin cli) → sin cambios', async () => {
    const r = await lastValueFrom(new ZonaParedInterceptor().intercept(ctx({}), { handle: () => of(body) }));
    expect(r).toBe(body);
  });
});
