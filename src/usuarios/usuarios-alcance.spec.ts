import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  assertEdicionPropia,
  assertJerarquiaUsuarioDestino,
  assertPuedeAsignarInstalaciones,
  assertPuedeAdministrarUsuarios,
  assertSubconjunto,
  difiereConjunto,
  resolveEstatusUsuario,
  resolveIdRolAsignable,
} from './usuarios-alcance';

describe('usuarios-alcance (C1, escalada de rol)', () => {
  describe('assertPuedeAdministrarUsuarios', () => {
    it.each([1, 2, 3, 4, 5, 6])('rol %i administra usuarios', (rol) => {
      expect(() => assertPuedeAdministrarUsuarios(rol)).not.toThrow();
    });
    it.each([7, 8, 9])('rol %i recibe 403', (rol) => {
      expect(() => assertPuedeAdministrarUsuarios(rol)).toThrow(ForbiddenException);
    });
  });

  describe('resolveIdRolAsignable', () => {
    it('SA asigna cualquier rol', () => {
      expect(resolveIdRolAsignable(1, 1, true)).toBe(1);
      expect(resolveIdRolAsignable(1, 9, true)).toBe(9);
    });
    it('Dev asigna 2..9, no 1', () => {
      expect(resolveIdRolAsignable(2, 2, true)).toBe(2);
      expect(() => resolveIdRolAsignable(2, 1, true)).toThrow(ForbiddenException);
    });
    it('Admin asigna 3..9, no 1 ni 2', () => {
      expect(resolveIdRolAsignable(3, 3, false)).toBe(3);
      expect(resolveIdRolAsignable(3, 8, false)).toBe(8);
      expect(() => resolveIdRolAsignable(3, 2, false)).toThrow(ForbiddenException);
      expect(() => resolveIdRolAsignable(3, 1, false)).toThrow(ForbiddenException);
    });
    it('Cliente (6) siempre deja rol 9, aunque pida 1', () => {
      expect(resolveIdRolAsignable(6, 1, true)).toBe(9);
      expect(resolveIdRolAsignable(6, undefined, true)).toBe(9);
      expect(resolveIdRolAsignable(6, 3, false)).toBe(9);
      expect(resolveIdRolAsignable(6, undefined, false)).toBeUndefined();
    });
    it('alta sin idRol → 400; edición sin idRol → no cambia', () => {
      expect(() => resolveIdRolAsignable(1, undefined, true)).toThrow(BadRequestException);
      expect(resolveIdRolAsignable(3, undefined, false)).toBeUndefined();
    });
    it('idRol inválido → 400', () => {
      expect(() => resolveIdRolAsignable(1, 0, true)).toThrow(BadRequestException);
    });
  });

  describe('assertJerarquiaUsuarioDestino', () => {
    it('Admin no administra a SA ni Dev', () => {
      expect(() => assertJerarquiaUsuarioDestino(3, 1)).toThrow(ForbiddenException);
      expect(() => assertJerarquiaUsuarioDestino(3, 2)).toThrow(ForbiddenException);
      expect(() => assertJerarquiaUsuarioDestino(3, 3)).not.toThrow();
      expect(() => assertJerarquiaUsuarioDestino(3, 9)).not.toThrow();
    });
    it('SA administra a todos', () => {
      expect(() => assertJerarquiaUsuarioDestino(1, 1)).not.toThrow();
    });
    it('Cliente (6) no administra roles 1–5', () => {
      expect(() => assertJerarquiaUsuarioDestino(6, 5)).toThrow(ForbiddenException);
      expect(() => assertJerarquiaUsuarioDestino(6, 9)).not.toThrow();
    });
  });

  describe('assertEdicionPropia', () => {
    const base = { rolActor: 9, idRolActual: 9, idClienteActual: 10, cambiaPermisosOSoluciones: false };
    it('puede editar sus datos sin tocar rol ni cliente', () => {
      expect(() => assertEdicionPropia(base)).not.toThrow();
      expect(() => assertEdicionPropia({ ...base, idRolBody: 9, idClienteBody: 10 })).not.toThrow();
    });
    it('no puede cambiar su rol', () => {
      expect(() => assertEdicionPropia({ ...base, idRolBody: 1 })).toThrow(ForbiddenException);
    });
    it('no puede cambiar su cliente', () => {
      expect(() => assertEdicionPropia({ ...base, idClienteBody: 1 })).toThrow(ForbiddenException);
    });
    it('permisos propios: solo 1–3', () => {
      expect(() => assertEdicionPropia({ ...base, cambiaPermisosOSoluciones: true })).toThrow(ForbiddenException);
      expect(() =>
        assertEdicionPropia({ ...base, rolActor: 3, idRolActual: 3, cambiaPermisosOSoluciones: true }),
      ).not.toThrow();
    });
  });

  it('difiereConjunto ignora orden y duplicados', () => {
    expect(difiereConjunto([2, 1, 1], [1, 2])).toBe(false);
    expect(difiereConjunto([1], [1, 2])).toBe(true);
    expect(difiereConjunto([], [])).toBe(false);
  });
});

describe('decisiones del 30/10/2026', () => {
  it('decisión del 22/12/2026: el jefe de monitoreo (4) administra roles 5–9, no a otro jefe ni a administración', () => {
    expect(() => assertPuedeAdministrarUsuarios(4)).not.toThrow();
    for (const destino of [5, 6, 7, 8, 9]) {
      expect(resolveIdRolAsignable(4, destino, true)).toBe(destino);
      expect(() => assertJerarquiaUsuarioDestino(4, destino)).not.toThrow();
      expect(() => assertPuedeAsignarInstalaciones(4, destino)).not.toThrow();
    }
    for (const destino of [1, 2, 3, 4]) {
      expect(() => resolveIdRolAsignable(4, destino, true)).toThrow(ForbiddenException);
      expect(() => assertJerarquiaUsuarioDestino(4, destino)).toThrow(ForbiddenException);
      expect(() => assertPuedeAsignarInstalaciones(4, destino)).toThrow(ForbiddenException);
    }
  });

  it('el estatus pedido se respeta; sin él, alterna', () => {
    expect(resolveEstatusUsuario(1, 0)).toBe(0);
    expect(resolveEstatusUsuario(0, 0)).toBe(0);
    expect(resolveEstatusUsuario(1, '1')).toBe(1);
    expect(resolveEstatusUsuario(0, true)).toBe(1);
    expect(resolveEstatusUsuario(1, undefined)).toBe(0);
    expect(resolveEstatusUsuario(0, undefined)).toBe(1);
    expect(() => resolveEstatusUsuario(1, 5)).toThrow(BadRequestException);
  });

  it('el cliente (6) asigna instalaciones a sus usuarios (9), no a monitoreo', () => {
    expect(() => assertPuedeAsignarInstalaciones(6, 9)).not.toThrow();
    expect(() => assertPuedeAsignarInstalaciones(6, 5)).toThrow(ForbiddenException);
  });

  it('decisión del 10/11/2026: monitoreo (5) administra roles 5–9 y no a los de mayor jerarquía', () => {
    expect(() => assertPuedeAdministrarUsuarios(5)).not.toThrow();
    for (const destino of [5, 6, 7, 8, 9]) {
      expect(() => assertJerarquiaUsuarioDestino(5, destino)).not.toThrow();
      expect(resolveIdRolAsignable(5, destino, true)).toBe(destino);
      expect(() => assertPuedeAsignarInstalaciones(5, destino)).not.toThrow();
    }
    for (const destino of [1, 2, 3, 4]) {
      expect(() => assertJerarquiaUsuarioDestino(5, destino)).toThrow(ForbiddenException);
      expect(() => resolveIdRolAsignable(5, destino, true)).toThrow(ForbiddenException);
    }
  });

  it('solo se otorgan permisos que quien administra tiene', () => {
    expect(() => assertSubconjunto([1, 2], [1, 2, 3], 'permisos')).not.toThrow();
    expect(() => assertSubconjunto([1, 9], [1, 2, 3], 'permisos')).toThrow('no tienes: 9');
  });
});

