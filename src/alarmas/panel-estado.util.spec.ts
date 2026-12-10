import { avisaPushPanel, estadoPanel, nombreZona } from './panel-estado.util';
import { etiquetaTipoEvento } from './sia/sia-codes.map';
import { avisaAMonitoreo } from 'src/notificaciones-app/notificaciones-app.util';

const S = '\x1f';
const ahora = new Date('2026-12-06T12:00:00Z');

describe('estado del panel', () => {
  it('armado total con usuario y hora', () => {
    const e = estadoPanel(`CL${S}2026-12-06 08:15:00${S}3`, null, ahora);
    expect(e.armado).toBe('total');
    expect(e.armadoDesde).toBe('2026-12-06T08:15:00.000Z');
    expect(e.armadoPor).toBe(3);
    expect(e.enAlarma).toBe(false);
  });

  it('en casa y desarmado; sin eventos de armado: null', () => {
    expect(estadoPanel(`NL${S}2026-12-06 08:15:00${S}`, null, ahora).armado).toBe('casa');
    expect(estadoPanel(`OP${S}2026-12-06 08:15:00${S}1`, null, ahora).armado).toBe('desarmado');
    expect(estadoPanel(null, null, ahora)).toMatchObject({ armado: null, armadoDesde: null, armadoPor: null, enAlarma: false });
  });

  it('intrusión vigente: en alarma con zona y nombre de detector', () => {
    const e = estadoPanel(null, `BA${S}2026-12-06 11:50:00${S}3${S}Puerta principal${S}intrusion`, ahora);
    expect(e).toMatchObject({ enAlarma: true, alarmaTipo: 'intrusion', alarmaTipoEtiqueta: 'Intrusión', alarmaZona: 3, alarmaNombreZona: 'Puerta principal' });
  });

  it('el desarmado, la restauración de pánico o una alarma de más de 24 h terminan la alarma', () => {
    expect(estadoPanel(null, `OP${S}2026-12-06 11:55:00${S}${S}${S}desarmado`, ahora).enAlarma).toBe(false);
    expect(estadoPanel(null, `PR${S}2026-12-06 11:55:00${S}1${S}${S}restauracion_panico`, ahora).enAlarma).toBe(false);
    expect(estadoPanel(null, `PA${S}2026-12-05 10:00:00${S}1${S}${S}panico`, ahora).enAlarma).toBe(false);
  });

  it('el cierre del incidente en la Consola termina la alarma; sin cerrar sigue', () => {
    const base = `PH${S}2026-12-06 11:50:00${S}1${S}Boton_B${S}panico_asalto`;
    expect(estadoPanel(null, `${base}${S}1`, ahora).enAlarma).toBe(false);
    expect(estadoPanel(null, `${base}${S}0`, ahora)).toMatchObject({ enAlarma: true, alarmaTipoEtiqueta: 'Pánico por asalto', alarmaNombreZona: 'Boton_B' });
  });

  it('nombre de zona: el del panel o «Zona N»', () => {
    expect(nombreZona(4, ' Bodega ')).toBe('Bodega');
    expect(nombreZona(4, '')).toBe('Zona 4');
    expect(nombreZona(null, null)).toBeNull();
  });
});

describe('push de paneles', () => {
  it('intrusión, pánico, energía y sabotaje sí; armado, pruebas y restauraciones no', () => {
    for (const c of ['BA', 'PA', 'PH', 'AT', 'TA', 'XT']) expect(avisaPushPanel(c, 0)).toBe(true);
    for (const c of ['OP', 'CL', 'NL', 'RP', 'TX', 'LB', 'YT']) expect(avisaPushPanel(c, 0)).toBe(false);
    expect(avisaPushPanel('AR', 1)).toBe(false);
  });

  it('monitoreo solo recibe el pánico del panel', () => {
    expect(avisaAMonitoreo({ type: 'alarma.panel', data: { tipoEvento: 'panico' } })).toBe(true);
    expect(avisaAMonitoreo({ type: 'alarma.panel', data: { tipoEvento: 'panico_asalto' } })).toBe(true);
    expect(avisaAMonitoreo({ type: 'alarma.panel', data: { tipoEvento: 'intrusion' } })).toBe(false);
    expect(avisaAMonitoreo({ type: 'alarma.panel', data: { tipoEvento: 'fallo_corriente' } })).toBe(false);
  });

  it('etiquetas en español para todos los códigos del AX PRO', () => {
    for (const t of ['fallo_corriente', 'tamper_dispositivo', 'prueba_periodica', 'restauracion_bypass_usuario', 'verificacion_av']) {
      expect(etiquetaTipoEvento(t)).not.toContain('_');
    }
    expect(etiquetaTipoEvento('fallo_corriente')).toBe('Corte de energía');
  });

  it('nombres de Next: usuario que armó y zona en alarma', () => {
    const e = estadoPanel(`OP${S}2026-12-06 08:15:00${S}622${S}Juan Pérez`, `PA${S}2026-12-06 11:50:00${S}2${S}Boton_A${S}panico${S}0${S}Recepción`, ahora);
    expect(e).toMatchObject({ armadoPor: 622, armadoPorNombre: 'Juan Pérez', alarmaNombreZona: 'Recepción' });
    expect(estadoPanel(`OP${S}2026-12-06 08:15:00${S}622${S}`, null, ahora).armadoPorNombre).toBeNull();
  });

  it('sinArmadoReciente: el último armado o desarmado tiene más de 7 días', () => {
    expect(estadoPanel(`NL${S}2026-08-29 00:57:39${S}502`, null, ahora).sinArmadoReciente).toBe(true);
    expect(estadoPanel(`NL${S}2026-12-01 08:00:00${S}502`, null, ahora).sinArmadoReciente).toBe(false);
    expect(estadoPanel(null, null, ahora).sinArmadoReciente).toBe(false);
  });
});
