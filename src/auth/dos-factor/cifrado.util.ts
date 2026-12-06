import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * Cifra el secreto TOTP en la base (AES-256-GCM). La llave sale de
 * `DOS_FACTOR_KEY` (texto largo y aleatorio en el .env; se deriva con SHA-256).
 * Sin la variable no se puede activar ni verificar el doble factor.
 */
function llave(): Buffer {
  const k = process.env.DOS_FACTOR_KEY?.trim();
  if (!k || k.length < 32) throw new Error('DOS_FACTOR_KEY no configurada (mínimo 32 caracteres)');
  return createHash('sha256').update(k).digest();
}

export function dosFactorConfigurado(): boolean {
  const k = process.env.DOS_FACTOR_KEY?.trim();
  return !!k && k.length >= 32;
}

/** `v1.<iv>.<tag>.<cifrado>` en base64url. */
export function cifrar(texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', llave(), iv);
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), datos.toString('base64url')].join('.');
}

export function descifrar(guardado: string): string {
  const [v, iv, tag, datos] = guardado.split('.');
  if (v !== 'v1' || !iv || !tag || !datos) throw new Error('Formato de secreto desconocido');
  const d = createDecipheriv('aes-256-gcm', llave(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(datos, 'base64url')), d.final()]).toString('utf8');
}

/** Llave aparte para el token de desafío (no vale como token de acceso). */
export function secretoDesafio(): string {
  return createHash('sha256').update(`desafio-2fa:${llave().toString('hex')}`).digest('hex');
}
