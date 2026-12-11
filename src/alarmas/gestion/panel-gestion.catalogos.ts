/**
 * Catálogos y permisos de la gestión de paneles, nivel 1 (docs/paneles-gestion.md).
 * Todo vive en Next: no se le manda nada al panel.
 */
import { EnumRoles } from 'src/common/estatus.enum';

export const TIPOS_ZONA = [
  { clave: 'panico', etiqueta: 'Botón de pánico' },
  { clave: 'intrusion', etiqueta: 'Intrusión' },
  { clave: 'incendio', etiqueta: 'Incendio' },
  { clave: 'sirena', etiqueta: 'Sirena' },
  { clave: 'repetidor', etiqueta: 'Repetidor' },
  { clave: 'otro', etiqueta: 'Otro' },
] as const;

export const TIPOS_PROCEDIMIENTO = [
  { clave: 'general', etiqueta: 'General' },
  { clave: 'panico', etiqueta: 'Pánico' },
  { clave: 'intrusion', etiqueta: 'Intrusión' },
  { clave: 'energia', etiqueta: 'Corte de energía' },
  { clave: 'sabotaje', etiqueta: 'Sabotaje' },
  { clave: 'sin_armar', etiqueta: 'No se armó a tiempo' },
] as const;

export const DIAS = [
  { dia: 1, etiqueta: 'Lunes' },
  { dia: 2, etiqueta: 'Martes' },
  { dia: 3, etiqueta: 'Miércoles' },
  { dia: 4, etiqueta: 'Jueves' },
  { dia: 5, etiqueta: 'Viernes' },
  { dia: 6, etiqueta: 'Sábado' },
  { dia: 7, etiqueta: 'Domingo' },
] as const;

export const CLAVES_TIPO_ZONA = TIPOS_ZONA.map((t) => t.clave) as string[];
export const CLAVES_TIPO_PROCEDIMIENTO = TIPOS_PROCEDIMIENTO.map((t) => t.clave) as string[];

export function etiquetaProcedimiento(tipo: string): string {
  return TIPOS_PROCEDIMIENTO.find((t) => t.clave === tipo)?.etiqueta ?? tipo;
}

export function etiquetaDia(dia: number): string {
  return DIAS.find((d) => d.dia === dia)?.etiqueta ?? String(dia);
}

/** Procedimiento que corresponde a un código SIA de alarma (si no hay, se usa `general`). */
export function tipoProcedimientoDeCodigo(codigoSia: unknown): string {
  switch (String(codigoSia ?? '').toUpperCase()) {
    case 'PA':
    case 'PH':
      return 'panico';
    case 'BA':
      return 'intrusion';
    case 'AT':
      return 'energia';
    case 'TA':
    case 'XT':
      return 'sabotaje';
    default:
      return 'general';
  }
}

export type SeccionPanel = 'zonas' | 'usuarios' | 'contactos' | 'procedimientos' | 'horario';

const OPERACION = [EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN, EnumRoles.JEFE_MONITOREO];
const MONITOREO = [...OPERACION, EnumRoles.MONITOREO];

/**
 * Quién lee cada sección (decisión de Israel, 10/12/2026). Zonas y usuarios los
 * lee todo el que ve el panel; contactos y horario, operación y el cliente;
 * procedimientos, solo operación y monitoreo.
 */
export function puedeLeer(seccion: SeccionPanel, rol: number): boolean {
  const r = Number(rol);
  switch (seccion) {
    case 'zonas':
    case 'usuarios':
      return true;
    case 'contactos':
    case 'horario':
      return MONITOREO.includes(r) || r === EnumRoles.CLIENTE;
    case 'procedimientos':
      return MONITOREO.includes(r);
  }
}

/**
 * Editan los roles 1–5 todo (monitoreo incluido, 10/12/2026). El cliente (6),
 * en su propio panel y solo si operación le encendió `ConfigPanelApp` en la
 * instalación, todo salvo procedimientos (Israel, 10/12/2026). Nadie más.
 */
export function puedeEditar(seccion: SeccionPanel, rol: number, configPanelApp = false): boolean {
  const r = Number(rol);
  if (MONITOREO.includes(r)) return true;
  return r === EnumRoles.CLIENTE && configPanelApp && seccion !== 'procedimientos';
}

export const SECCIONES_PANEL: SeccionPanel[] = ['zonas', 'usuarios', 'contactos', 'procedimientos', 'horario'];
