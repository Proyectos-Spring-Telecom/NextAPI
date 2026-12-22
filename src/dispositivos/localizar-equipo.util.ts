import { EstatusRecurso } from 'src/motor-activos/estatus-recurso';

/** Texto para el operador: dónde está el equipo y qué falta para poder instalarlo. */
export function detalleUbicacionEquipo(e: {
  estatus: number;
  cliente: string | null;
  idInstalacion: number | null;
  unidad: string | null;
}): string {
  switch (e.estatus) {
    case EstatusRecurso.DISPONIBLE:
      return e.cliente
        ? `Disponible, reservado a ${e.cliente}: solo se puede instalar con ese cliente.`
        : 'Disponible en almacén: ya se puede instalar.';
    case EstatusRecurso.INSTALADO: {
      const donde = [e.cliente, e.unidad].filter(Boolean).join(', ');
      return e.idInstalacion != null
        ? `Instalado${donde ? ` con ${donde}` : ''} (instalación ${e.idInstalacion}). Para usarlo en otra, primero da de baja esa instalación o cámbiale el equipo.`
        : 'Marcado como instalado, pero sin una instalación activa: pide a administración que lo revise.';
    }
    case EstatusRecurso.POR_REVISAR:
      return 'Por revisar: salió de una instalación. Cuando esté revisado, cámbialo a disponible para poder instalarlo.';
    case EstatusRecurso.LABORATORIO:
      return 'En laboratorio: cámbialo a disponible cuando esté reparado.';
    case EstatusRecurso.INSERVIBLE:
      return 'Inservible: no se puede instalar.';
    default:
      return 'Inactivo: cámbialo a disponible para poder instalarlo.';
  }
}
