import { ForbiddenException } from '@nestjs/common';
import { EnumRoles } from 'src/common/estatus.enum';

/** Cambiar el correo cambia el acceso de la persona: solo SA, Dev y Admin. */
export const ROLES_CAMBIO_CORREO: number[] = [EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN];

export function assertPuedeCambiarCorreo(rol: number): void {
  if (!ROLES_CAMBIO_CORREO.includes(Number(rol))) {
    throw new ForbiddenException('Solo SA, Dev y Admin pueden cambiar el correo de un usuario');
  }
}

export function htmlAvisoCambioCorreo(nombre: string, anterior: string, nuevo: string, paraAnterior: boolean): string {
  const e = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const cuerpo = paraAnterior
    ? `El correo con el que entras a Next cambió de <b>${e(anterior)}</b> a <b>${e(nuevo)}</b>. Este correo ya no sirve para entrar.`
    : `Desde ahora entras a Next con <b>${e(nuevo)}</b> (antes <b>${e(anterior)}</b>). Tu contraseña es la misma.`;
  return `<p>Hola ${e(nombre)}:</p><p>${cuerpo}</p><p>Si no pediste este cambio, avisa a Spring Telecom.</p>`;
}
