import { base32Decode, base32Encode, hotp, normalizarRespaldo, nuevosCodigosRespaldo, otpauthUrl, verificarTotp } from './totp.util';
import { cifrar, descifrar } from './cifrado.util';

// Vectores de RFC 4226 (apéndice D) y RFC 6238 (apéndice B, SHA1, 8 dígitos → últimos 6).
const SECRETO_RFC = Buffer.from('12345678901234567890');

describe('totp', () => {
  it('HOTP coincide con RFC 4226', () => {
    expect([0, 1, 2, 9].map((c) => hotp(SECRETO_RFC, c))).toEqual(['755224', '287082', '359152', '520489']);
  });

  it('TOTP coincide con RFC 6238 (59 s y 1111111109 s)', () => {
    const b32 = base32Encode(SECRETO_RFC);
    expect(verificarTotp(b32, '287082', null, 59_000)).toBe(1);
    expect(verificarTotp(b32, '081804', null, 1111111109_000)).toBe(37037036);
  });

  it('Base32 ida y vuelta', () => {
    expect(base32Decode(base32Encode(SECRETO_RFC)).equals(SECRETO_RFC)).toBe(true);
  });

  it('acepta ±1 paso y rechaza pasos ya usados y formatos raros', () => {
    const b32 = base32Encode(SECRETO_RFC);
    const t = 1111111109_000;
    expect(verificarTotp(b32, '081804', null, t + 30_000)).toBe(37037036);
    expect(verificarTotp(b32, '081804', 37037036, t)).toBeNull();
    expect(verificarTotp(b32, '81804', null, t)).toBeNull();
    expect(verificarTotp(b32, 'abcdef', null, t)).toBeNull();
    expect(verificarTotp(b32, '081804', null, t + 120_000)).toBeNull();
  });

  it('otpauth con emisor y cuenta', () => {
    expect(otpauthUrl('ABC', 'juan@x.mx')).toBe(
      'otpauth://totp/Spring%20Telecom%3Ajuan%40x.mx?secret=ABC&issuer=Spring+Telecom&algorithm=SHA1&digits=6&period=30',
    );
  });

  it('códigos de respaldo: 10 únicos xxxx-xxxx y normalización', () => {
    const c = nuevosCodigosRespaldo();
    expect(c).toHaveLength(10);
    expect(new Set(c).size).toBe(10);
    c.forEach((x) => expect(x).toMatch(/^[a-z0-9]{4}-[a-z0-9]{4}$/));
    expect(normalizarRespaldo(' ABCD EFGH ')).toBe('abcd-efgh');
    expect(normalizarRespaldo('123456')).toBeNull();
  });
});

describe('cifrado del secreto', () => {
  const antes = process.env.DOS_FACTOR_KEY;
  afterAll(() => {
    process.env.DOS_FACTOR_KEY = antes;
  });

  it('ida y vuelta, y falla con otra llave', () => {
    process.env.DOS_FACTOR_KEY = 'k'.repeat(40);
    const c = cifrar('JBSWY3DPEHPK3PXP');
    expect(c.startsWith('v1.')).toBe(true);
    expect(descifrar(c)).toBe('JBSWY3DPEHPK3PXP');
    process.env.DOS_FACTOR_KEY = 'z'.repeat(40);
    expect(() => descifrar(c)).toThrow();
  });

  it('sin llave no cifra', () => {
    delete process.env.DOS_FACTOR_KEY;
    expect(() => cifrar('x')).toThrow(/DOS_FACTOR_KEY/);
  });
});
