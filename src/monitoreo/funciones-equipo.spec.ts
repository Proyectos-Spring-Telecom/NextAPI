import { errorFuncionCamara, funcionesEquipo, habilitadoInstalacion, soporteEquipo, puedeConfigurar } from 'src/instalaciones/funciones/funciones-instalacion.util';

const trackcam = { modeloCamara: 1, modeloCamaraEnVivo: 1, modeloParoMotor: 0, camara: 0 };
const suntech = { modeloCamara: 0, modeloCamaraEnVivo: 0, modeloParoMotor: 1, camara: 0 };

describe('funciones del equipo (modelo + instalación)', () => {
  it('todo apagado si la instalación no lo encendió, aunque el modelo lo soporte', () => {
    expect(funcionesEquipo({ ...trackcam, instFotos: 0, instCamaraEnVivo: 0, instParoMotor: 0 })).toMatchObject({
      fotos: false,
      camaraEnVivo: false,
      paroMotor: false,
    });
    expect(soporteEquipo(trackcam)).toMatchObject({ fotos: true, camaraEnVivo: true, paroMotor: false });
  });

  it('TrackCam encendida en la instalación: fotos y en vivo', () => {
    expect(funcionesEquipo({ ...trackcam, instFotos: 1, instCamaraEnVivo: 1, instParoMotor: 1 })).toMatchObject({
      fotos: true,
      camaraEnVivo: true,
      paroMotor: false,
    });
  });

  it('Suntech: paro solo si la instalación lo encendió', () => {
    expect(funcionesEquipo({ ...suntech, instParoMotor: 0 }).paroMotor).toBe(false);
    expect(funcionesEquipo({ ...suntech, instParoMotor: 1 }).paroMotor).toBe(true);
  });

  it('cámara de accesorio del equipo cuenta como soporte de fotos', () => {
    expect(funcionesEquipo({ ...suntech, camara: 1, instFotos: 1 }).fotos).toBe(true);
  });

  it('sin datos: nada', () => {
    expect(funcionesEquipo({})).toEqual({ fotos: false, camaraEnVivo: false, paroMotor: false, configCamaraApp: false, configPanelApp: false, geocercasApp: false });
    expect(habilitadoInstalacion({})).toEqual({ fotos: false, camaraEnVivo: false, paroMotor: false, configCamaraApp: false, configPanelApp: false, geocercasApp: false });
  });

  it('la foto a petición depende de Fotos, no de Cámara en vivo', () => {
    const soloFotos = funcionesEquipo({ ...trackcam, instFotos: 1, instCamaraEnVivo: 0 });
    expect(soloFotos.fotos).toBe(true);
    expect(soloFotos.camaraEnVivo).toBe(false);
    expect(errorFuncionCamara('fotos')).toEqual({
      codigo: 'CAMARA_NO_HABILITADA',
      message: expect.stringContaining('foto a petición'),
    });
    expect(errorFuncionCamara('camaraEnVivo').message).toContain('cámara a petición');
  });

  it('permisos del cliente: no dependen del modelo; operación siempre configura', () => {
    const f = funcionesEquipo({ instConfigCamaraApp: 1, instConfigPanelApp: 0 });
    expect(f.configCamaraApp).toBe(true);
    expect(f.configPanelApp).toBe(false);
    expect(puedeConfigurar(5, false)).toBe(true);
    expect(puedeConfigurar(6, false)).toBe(false);
    expect(puedeConfigurar(6, true)).toBe(true);
    expect(puedeConfigurar(9, true)).toBe(false);
  });
});

describe('geocercasApp por instalación', () => {
  const { TIPOS_DISPOSITIVO_GEOCERCA } = require('src/common/estatus.enum');
  it('solo aplica a equipos con posición y con el permiso encendido', () => {
    const tipo = TIPOS_DISPOSITIVO_GEOCERCA[0];
    expect(funcionesEquipo({ idTipoDispositivo: tipo, instGeocercasApp: 1 }).geocercasApp).toBe(true);
    expect(funcionesEquipo({ idTipoDispositivo: tipo, instGeocercasApp: 0 }).geocercasApp).toBe(false);
    expect(funcionesEquipo({ idTipoDispositivo: 999, instGeocercasApp: 1 }).geocercasApp).toBe(false);
  });
});
