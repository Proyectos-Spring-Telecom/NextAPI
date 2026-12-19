import { TIPOS_DISPOSITIVO_GEOCERCA } from 'src/common/estatus.enum';
import type { DataSource, EntityManager } from 'typeorm';

/**
 * Funciones de un equipo instalado (5/12/2026, Israel). Dos llaves:
 * - el MODELO las soporta (CatModelos.Camara/CamaraEnVivo/ParoMotor; la cámara
 *   de accesorio de un equipo, Dispositivos.Camara, cuenta como soporte de fotos);
 * - la INSTALACIÓN las tiene encendidas (Instalaciones.Fotos/CamaraEnVivo/ParoMotor),
 *   porque el cliente puede no quererlas o el vehículo no permitirlas.
 * Solo se usa lo que tiene las dos. Todo arranca apagado en la instalación.
 */
export interface FuncionesEquipo {
  fotos: boolean;
  camaraEnVivo: boolean;
  paroMotor: boolean;
  /**
   * Permisos del cliente (6), no funciones del equipo: operación (1–5) siempre
   * configura; el cliente solo con estas encendidas (Israel, 10/12/2026).
   * No dependen del modelo.
   */
  configCamaraApp: boolean;
  configPanelApp: boolean;
  /** El cliente crea y asocia geocercas de esta unidad desde la App (`Instalaciones.GeocercasApp`). */
  geocercasApp: boolean;
}

export interface FilaFunciones {
  instFotos?: unknown;
  instCamaraEnVivo?: unknown;
  instParoMotor?: unknown;
  instConfigCamaraApp?: unknown;
  instConfigPanelApp?: unknown;
  instGeocercasApp?: unknown;
  idTipoDispositivo?: unknown;
  modeloCamara?: unknown;
  modeloCamaraEnVivo?: unknown;
  modeloParoMotor?: unknown;
  camara?: unknown;
}

const si = (v: unknown) => Number(v) === 1;

/** Lo que el modelo (y la cámara de accesorio del equipo) permite. */
export function soporteEquipo(r: FilaFunciones): FuncionesEquipo {
  const camaraEnVivo = si(r.modeloCamaraEnVivo);
  return {
    fotos: camaraEnVivo || si(r.modeloCamara) || si(r.camara),
    camaraEnVivo,
    paroMotor: si(r.modeloParoMotor),
    configCamaraApp: true,
    configPanelApp: true,
    // Solo equipos con posición que se evalúan en geocercas.
    geocercasApp: TIPOS_DISPOSITIVO_GEOCERCA.includes(Number(r.idTipoDispositivo)),
  };
}

/** Lo que operación encendió en la instalación. */
export function habilitadoInstalacion(r: FilaFunciones): FuncionesEquipo {
  return {
    fotos: si(r.instFotos),
    camaraEnVivo: si(r.instCamaraEnVivo),
    paroMotor: si(r.instParoMotor),
    configCamaraApp: si(r.instConfigCamaraApp),
    configPanelApp: si(r.instConfigPanelApp),
    geocercasApp: si(r.instGeocercasApp),
  };
}

/** Soportado por el modelo Y encendido en la instalación. */
export function funcionesEquipo(r: FilaFunciones): FuncionesEquipo {
  const s = soporteEquipo(r);
  const h = habilitadoInstalacion(r);
  return {
    fotos: s.fotos && h.fotos,
    camaraEnVivo: s.camaraEnVivo && h.camaraEnVivo,
    paroMotor: s.paroMotor && h.paroMotor,
    configCamaraApp: h.configCamaraApp,
    configPanelApp: h.configPanelApp,
    geocercasApp: s.geocercasApp && h.geocercasApp,
  };
}

/** Fila de funciones de una instalación activa; null si no existe. */
export async function filaFunciones(db: DataSource | EntityManager, idInstalacion: number): Promise<FilaFunciones | null> {
  const [r] = (await db.query(
    `SELECT i.Fotos AS instFotos, i.CamaraEnVivo AS instCamaraEnVivo, i.ParoMotor AS instParoMotor,
            i.ConfigCamaraApp AS instConfigCamaraApp, i.ConfigPanelApp AS instConfigPanelApp,
            i.GeocercasApp AS instGeocercasApp, d.IdTipoDispositivo AS idTipoDispositivo,
            mo.Camara AS modeloCamara, mo.CamaraEnVivo AS modeloCamaraEnVivo, mo.ParoMotor AS modeloParoMotor,
            d.Camara AS camara
       FROM Instalaciones i
       LEFT JOIN Dispositivos d ON d.Id = i.IdDispositivo
       LEFT JOIN CatModelos mo ON mo.Id = d.IdModelo
      WHERE i.Id = ? AND i.Estatus = 1`,
    [idInstalacion],
  )) as FilaFunciones[];
  return r ?? null;
}

/** Funciones de cámara a petición: la foto exige `fotos`; clip y en vivo exigen `camaraEnVivo`. */
export type FuncionCamara = 'fotos' | 'camaraEnVivo';

/** Cuerpo del 409 cuando la función de cámara no está habilitada (mismo `codigo` que el gateway). */
export function errorFuncionCamara(funcion: FuncionCamara): { message: string; codigo: 'CAMARA_NO_HABILITADA' } {
  return {
    message:
      funcion === 'fotos'
        ? 'La foto a petición no está habilitada en esta instalación. Operación la enciende en Funciones.'
        : 'La cámara a petición no está habilitada en esta instalación. Operación la enciende en Funciones.',
    codigo: 'CAMARA_NO_HABILITADA',
  };
}

/** Operación (1–5) siempre configura; el cliente (6) solo con el permiso encendido; nadie más. */
export function puedeConfigurar(rol: unknown, permisoCliente: boolean): boolean {
  const r = Number(rol);
  if (r >= 1 && r <= 5) return true;
  return r === 6 && permisoCliente;
}

export const CONFIG_NO_HABILITADA = 'CONFIG_NO_HABILITADA';
