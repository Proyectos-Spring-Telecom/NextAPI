/**
 * Gracia de rotación del refresh token.
 *
 * Con rotación, dos pestañas de la misma app que renuevan casi a la vez chocan: la
 * primera revoca el token y la segunda recibiría 401 justo cuando la sesión seguía
 * viva. Durante `REFRESH_GRACIA_SEG` (30 s por omisión) un token **rotado** (tiene
 * `replacedById`) se sigue aceptando y emite su propio par nuevo. Un token revocado
 * por logout o por cambio de contraseña (sin `replacedById`) no tiene gracia.
 */
export function refreshGraciaMs(): number {
  const seg = Number(process.env.REFRESH_GRACIA_SEG ?? 30);
  return Number.isFinite(seg) && seg >= 0 ? seg * 1000 : 30_000;
}

export function refreshEnGracia(
  session: { revokedAt: Date | null; replacedById: number | null } | null | undefined,
  now: Date,
  graciaMs = refreshGraciaMs(),
): boolean {
  if (!session?.revokedAt || session.replacedById == null) return false;
  const edad = now.getTime() - new Date(session.revokedAt).getTime();
  return edad >= 0 && edad <= graciaMs;
}
