import { EnumRoles } from 'src/common/estatus.enum';

/** Roles que pueden quitar el doble factor (DELETE /auth/dos-factor/usuario/:id) y por eso lo ven en Usuarios. */
export const ROLES_VEN_DOS_FACTOR: readonly number[] = [EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN];

export type EstadoDosFactor = { activo: boolean; fechaActivacion: Date | string | null };

export const DOS_FACTOR_INACTIVO: EstadoDosFactor = { activo: false, fechaActivacion: null };

export function puedeVerDosFactor(rol: unknown): boolean {
  return ROLES_VEN_DOS_FACTOR.includes(Number(rol));
}

/** Fila de UsuariosDosFactor → lo que ve el front. Nunca el secreto, los códigos de respaldo ni los fallos. */
export function estadoDosFactor(fila: { activo?: unknown; fechaActivacion?: unknown } | undefined | null): EstadoDosFactor {
  if (!fila || Number(fila.activo) !== 1) return DOS_FACTOR_INACTIVO;
  const fecha = fila.fechaActivacion;
  return { activo: true, fechaActivacion: fecha instanceof Date || typeof fecha === 'string' ? fecha : null };
}
