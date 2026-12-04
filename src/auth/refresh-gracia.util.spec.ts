import { refreshEnGracia } from './refresh-gracia.util';
import { refreshExpiresInPara } from './auth-tokens.service';

describe('refreshEnGracia', () => {
  const now = new Date('2026-12-04T20:00:30.000Z');

  it('token rotado hace menos de 30 s → en gracia (dos pestañas renovando a la vez)', () => {
    expect(refreshEnGracia({ revokedAt: new Date('2026-12-04T20:00:10.000Z'), replacedById: 9 }, now, 30_000)).toBe(true);
  });

  it('rotado hace más de 30 s → sin gracia', () => {
    expect(refreshEnGracia({ revokedAt: new Date('2026-12-04T19:59:50.000Z'), replacedById: 9 }, now, 30_000)).toBe(false);
  });

  it('revocado por logout o cambio de contraseña (sin ReplacedById) → nunca hay gracia', () => {
    expect(refreshEnGracia({ revokedAt: new Date('2026-12-04T20:00:29.000Z'), replacedById: null }, now, 30_000)).toBe(false);
  });

  it('sesión vigente o inexistente → no aplica', () => {
    expect(refreshEnGracia({ revokedAt: null, replacedById: null }, now)).toBe(false);
    expect(refreshEnGracia(null, now)).toBe(false);
  });

  it('revocado "en el futuro" (reloj desfasado) → sin gracia', () => {
    expect(refreshEnGracia({ revokedAt: new Date('2026-12-04T20:05:00.000Z'), replacedById: 9 }, now, 30_000)).toBe(false);
  });
});

describe('refreshExpiresInPara', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('web sin cliente: JWT_REFRESH_EXPIRES_IN (8h por omisión)', () => {
    delete process.env.JWT_REFRESH_EXPIRES_IN;
    expect(refreshExpiresInPara()).toBe('8h');
    process.env.JWT_REFRESH_EXPIRES_IN = '12h';
    expect(refreshExpiresInPara(null)).toBe('12h');
  });

  it('nextapp: 7 días por omisión, configurable aparte del web', () => {
    delete process.env.JWT_REFRESH_EXPIRES_IN_NEXTAPP;
    process.env.JWT_REFRESH_EXPIRES_IN = '8h';
    expect(refreshExpiresInPara('nextapp')).toBe('7d');
    process.env.JWT_REFRESH_EXPIRES_IN_NEXTAPP = '3d';
    expect(refreshExpiresInPara('nextapp')).toBe('3d');
  });
});
