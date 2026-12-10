import { ETIQUETAS_ESTADO_POSICION } from 'src/incidentes/incidentes-alerta.util';
import { nombreCatEvento } from 'src/common/cat-eventos.enum';

/** Estados de alerta que monitoreo debe atender (mismas reglas que AlertasAtendidasService). */
export const ESTADOS_SUPERVISADOS = [2, 3, 8, 9, 10, 11];

/**
 * Primera acción humana de un incidente: la nota «Alerta automática» que el
 * sistema agrega al abrirlo no tiene usuario y no cuenta como respuesta.
 */
export const SQL_PRIMERA_ACCION = `SELECT MIN(s2.Id) FROM SeguimientoIncidentes s2
   WHERE s2.IdIncidente = i.Id AND s2.IdUsuario IS NOT NULL AND COALESCE(s2.Medio, '') <> 'Alerta automática'`;

export const TIPO_SERVICIO: Record<string, string> = {
  instalacion: 'Instalación',
  desinstalacion: 'Desinstalación',
  c_equipo: 'Cambio de equipo',
  c_sim: 'Cambio de SIM',
  revision: 'Revisión',
};

/** Mismo nombre que la app y las notificaciones: económico, placa, persona, eco del equipo. */
export const SQL_ETIQUETA = `COALESCE(NULLIF(v.NumeroEconomico, ''), NULLIF(v.Placa, ''), NULLIF(per.Nombre, ''), NULLIF(d.Eco, ''), NULLIF(a.Nombre, ''), p.Nombre)`;
export const JOINS_ETIQUETA = `
  LEFT JOIN Vehiculos v ON v.IdProducto = i.IdProducto AND v.IdCliente = i.IdCliente
  LEFT JOIN Personas per ON per.IdProducto = i.IdProducto AND per.IdCliente = i.IdCliente
  LEFT JOIN Activos a ON a.IdProducto = i.IdProducto AND a.IdCliente = i.IdCliente`;

export function nombreAlerta(estado: number, idEvento: number | null): string {
  const base = ETIQUETAS_ESTADO_POSICION[estado] ?? `Estado ${estado}`;
  const ev = idEvento != null ? nombreCatEvento(idEvento) : null;
  return ev && ev !== base ? `${base} (${ev})` : base;
}
