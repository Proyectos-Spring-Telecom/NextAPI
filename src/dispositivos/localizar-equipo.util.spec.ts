import { detalleUbicacionEquipo } from './localizar-equipo.util';

const base = { cliente: null, idInstalacion: null, unidad: null };

describe('detalleUbicacionEquipo', () => {
  it('instalado: dice con quién, en qué unidad y qué hacer', () => {
    const t = detalleUbicacionEquipo({ estatus: 2, cliente: 'Cliente A', idInstalacion: 7, unidad: 'ABC123' });
    expect(t).toContain('con Cliente A, ABC123 (instalación 7)');
    expect(t).toContain('primero da de baja');
  });

  it('por revisar: explica el paso que falta', () => {
    expect(detalleUbicacionEquipo({ ...base, estatus: 3 })).toContain('cámbialo a disponible');
  });

  it('disponible: distingue almacén de reservado', () => {
    expect(detalleUbicacionEquipo({ ...base, estatus: 1 })).toContain('almacén');
    expect(detalleUbicacionEquipo({ ...base, estatus: 1, cliente: 'Cliente A' })).toContain('reservado a Cliente A');
  });

  it('instalado sin instalación activa: lo señala', () => {
    expect(detalleUbicacionEquipo({ ...base, estatus: 2 })).toContain('sin una instalación activa');
  });
});
