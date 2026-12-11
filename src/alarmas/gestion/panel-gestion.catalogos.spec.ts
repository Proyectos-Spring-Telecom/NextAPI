import { puedeEditar, puedeLeer, tipoProcedimientoDeCodigo } from './panel-gestion.catalogos';

describe('gestión de paneles: permisos', () => {
  it('zonas y usuarios los lee cualquiera que vea el panel', () => {
    for (const rol of [1, 5, 6, 7, 8, 9]) expect(puedeLeer('zonas', rol)).toBe(true);
  });
  it('procedimientos solo operación y monitoreo', () => {
    expect(puedeLeer('procedimientos', 5)).toBe(true);
    expect(puedeLeer('procedimientos', 6)).toBe(false);
    expect(puedeEditar('procedimientos', 6, true)).toBe(false);
    expect(puedeEditar('procedimientos', 4)).toBe(true);
    expect(puedeEditar('procedimientos', 5)).toBe(true);
    expect(puedeEditar('procedimientos', 7)).toBe(false);
  });
  it('el cliente y monitoreo editan contactos, zonas, usuarios y horario', () => {
    for (const s of ['zonas', 'usuarios', 'contactos', 'horario'] as const) {
      expect(puedeEditar(s, 6, true)).toBe(true);
      expect(puedeEditar(s, 6)).toBe(false);
      expect(puedeEditar(s, 9, true)).toBe(false);
      expect(puedeEditar(s, 5)).toBe(true);
      expect(puedeEditar(s, 7)).toBe(false);
      expect(puedeEditar(s, 9)).toBe(false);
    }
  });
  it('roles 7 y 9 no leen contactos ni horario', () => {
    expect(puedeLeer('contactos', 7)).toBe(false);
    expect(puedeLeer('horario', 9)).toBe(false);
  });
  it('procedimiento según el código SIA', () => {
    expect(tipoProcedimientoDeCodigo('PA')).toBe('panico');
    expect(tipoProcedimientoDeCodigo('ba')).toBe('intrusion');
    expect(tipoProcedimientoDeCodigo('AT')).toBe('energia');
    expect(tipoProcedimientoDeCodigo('XT')).toBe('sabotaje');
    expect(tipoProcedimientoDeCodigo('YT')).toBe('general');
  });
});
