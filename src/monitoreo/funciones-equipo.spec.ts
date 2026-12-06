import { funcionesEquipo } from './monitoreo.mapper';

describe('funcionesEquipo', () => {
  it('modelo sin funciones y equipo sin cámara: nada', () => {
    expect(funcionesEquipo({ modeloCamara: 0, modeloCamaraEnVivo: 0, modeloParoMotor: 0, camara: 0 })).toEqual({
      fotos: false,
      camaraEnVivo: false,
      paroMotor: false,
    });
  });

  it('TrackCam (video en vivo en el modelo): fotos y en vivo', () => {
    expect(funcionesEquipo({ modeloCamara: 1, modeloCamaraEnVivo: 1, modeloParoMotor: 0, camara: 0 })).toEqual({
      fotos: true,
      camaraEnVivo: true,
      paroMotor: false,
    });
  });

  it('cámara de accesorio en el equipo: fotos sin en vivo', () => {
    expect(funcionesEquipo({ modeloCamara: 0, modeloCamaraEnVivo: 0, modeloParoMotor: 1, camara: 1 })).toEqual({
      fotos: true,
      camaraEnVivo: false,
      paroMotor: true,
    });
  });

  it('sin modelo (columnas null): nada', () => {
    expect(funcionesEquipo({})).toEqual({ fotos: false, camaraEnVivo: false, paroMotor: false });
  });
});
