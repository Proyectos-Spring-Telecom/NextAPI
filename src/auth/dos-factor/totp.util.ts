import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';

/**
 * TOTP (RFC 6238 sobre HOTP RFC 4226): HMAC-SHA1, 6 dígitos, pasos de 30 s.
 * Compatible con Google Authenticator, Microsoft Authenticator, Authy y 1Password.
 */
export const TOTP_PASO_S = 30;
export const TOTP_DIGITOS = 6;
/** Pasos aceptados antes y después del actual (reloj del teléfono desfasado ±30 s). */
export const TOTP_VENTANA = 1;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let valor = 0;
  let out = '';
  for (const byte of buf) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(valor << (5 - bits)) & 31];
  return out;
}

export function base32Decode(texto: string): Buffer {
  const limpio = texto.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let valor = 0;
  const out: number[] = [];
  for (const c of limpio) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error('Base32 inválido');
    valor = (valor << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Secreto nuevo de 20 bytes (160 bits, lo que recomienda RFC 4226), en Base32. */
export function nuevoSecreto(): string {
  return base32Encode(randomBytes(20));
}

export function hotp(secreto: Buffer, contador: number): string {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(contador));
  const h = createHmac('sha1', secreto).update(c).digest();
  const o = h[h.length - 1] & 0x0f;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** TOTP_DIGITOS).padStart(TOTP_DIGITOS, '0');
}

export function pasoActual(ahoraMs = Date.now()): number {
  return Math.floor(ahoraMs / 1000 / TOTP_PASO_S);
}

/**
 * Paso en el que coincide el código (para no aceptar dos veces el mismo), o null.
 * `ultimoPaso`: el último paso ya usado por el usuario; ese y los anteriores se rechazan.
 */
export function verificarTotp(
  secretoBase32: string,
  codigo: string,
  ultimoPaso: number | null,
  ahoraMs = Date.now(),
): number | null {
  const limpio = String(codigo ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(limpio)) return null;
  const secreto = base32Decode(secretoBase32);
  const actual = pasoActual(ahoraMs);
  for (let d = -TOTP_VENTANA; d <= TOTP_VENTANA; d++) {
    const paso = actual + d;
    if (ultimoPaso != null && paso <= ultimoPaso) continue;
    const esperado = Buffer.from(hotp(secreto, paso));
    if (timingSafeEqual(esperado, Buffer.from(limpio))) return paso;
  }
  return null;
}

/** URI que los autenticadores leen del QR. */
export function otpauthUrl(secretoBase32: string, cuenta: string, emisor = 'Spring Telecom'): string {
  const etiqueta = encodeURIComponent(`${emisor}:${cuenta}`);
  const q = new URLSearchParams({
    secret: secretoBase32,
    issuer: emisor,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITOS),
    period: String(TOTP_PASO_S),
  });
  return `otpauth://totp/${etiqueta}?${q.toString()}`;
}

/** Códigos de respaldo de un solo uso: 10 de la forma `xxxx-xxxx` (sin 0/O/1/I/L). */
const RESPALDO_ALFABETO = 'abcdefghjkmnpqrstuvwxyz23456789';
export function nuevosCodigosRespaldo(cantidad = 10): string[] {
  return Array.from({ length: cantidad }, () => {
    const s = Array.from({ length: 8 }, () => RESPALDO_ALFABETO[randomInt(RESPALDO_ALFABETO.length)]).join('');
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

export function normalizarRespaldo(codigo: string): string | null {
  const limpio = String(codigo ?? '').toLowerCase().replace(/[\s-]/g, '');
  return /^[a-z0-9]{8}$/.test(limpio) ? `${limpio.slice(0, 4)}-${limpio.slice(4)}` : null;
}
