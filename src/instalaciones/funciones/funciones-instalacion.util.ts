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
}

export interface FilaFunciones {
  instFotos?: unknown;
  instCamaraEnVivo?: unknown;
  instParoMotor?: unknown;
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
  };
}

/** Lo que operación encendió en la instalación. */
export function habilitadoInstalacion(r: FilaFunciones): FuncionesEquipo {
  return { fotos: si(r.instFotos), camaraEnVivo: si(r.instCamaraEnVivo), paroMotor: si(r.instParoMotor) };
}

/** Soportado por el modelo Y encendido en la instalación. */
export function funcionesEquipo(r: FilaFunciones): FuncionesEquipo {
  const s = soporteEquipo(r);
  const h = habilitadoInstalacion(r);
  return { fotos: s.fotos && h.fotos, camaraEnVivo: s.camaraEnVivo && h.camaraEnVivo, paroMotor: s.paroMotor && h.paroMotor };
}

/** Fila de funciones de una instalación activa; null si no existe. */
export async function filaFunciones(db: DataSource | EntityManager, idInstalacion: number): Promise<FilaFunciones | null> {
  const [r] = (await db.query(
    `SELECT i.Fotos AS instFotos, i.CamaraEnVivo AS instCamaraEnVivo, i.ParoMotor AS instParoMotor,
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
