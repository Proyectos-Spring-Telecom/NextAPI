import { GeocercasAvisosService } from './geocercas-avisos.service';
import { TIPOS_DISPOSITIVO_GEOCERCA } from 'src/common/estatus.enum';

const anillo = [[-99.20, 19.40], [-99.19, 19.40], [-99.19, 19.41], [-99.20, 19.41], [-99.20, 19.40]];
const geocerca = { type: 'Polygon', coordinates: [anillo] };

function montar(insertNuevo: boolean) {
  const sqls: string[] = [];
  const query = jest.fn(async (sql: string) => {
    sqls.push(sql);
    if (sql.includes('FROM Instalaciones i\n') || sql.includes('JOIN ProductosGeocerca pg')) {
      return [{ id: '21', geocerca, idProducto: '100' }];
    }
    if (sql.startsWith('INSERT IGNORE INTO EstadoGeocerca')) return { affectedRows: insertNuevo ? 1 : 0 };
    if (sql.startsWith('UPDATE EstadoGeocerca')) return { affectedRows: 0 };
    if (sql.includes('INSERT INTO EventosGeocerca')) return { insertId: 1 };
    if (sql.includes('FROM Instalaciones i, Geocercas g')) return [{ idCliente: 47, nombre: 'G' }];
    return [];
  });
  const webhooks = { encolar: jest.fn() };
  const notificaciones = { publicar: jest.fn() };
  const svc = new GeocercasAvisosService({ query } as never, webhooks as never, notificaciones as never);
  return { svc, sqls, webhooks, notificaciones };
}

const pos = (lng: number, lat: number) => ({
  idTipoDispositivo: TIPOS_DISPOSITIVO_GEOCERCA[0], idInstalacion: 5, idPosicion: 9,
  lat, lng, fechaHora: new Date('2026-12-18T23:13:25Z'),
}) as never;

describe('Geocercas: primera evaluación', () => {
  it('fuera en la primera evaluación genera salida marcada', async () => {
    const { svc, sqls, webhooks, notificaciones } = montar(true);
    await svc.evaluar(pos(-99.5, 19.5));
    expect(sqls.some((s) => s.includes('INSERT INTO EventosGeocerca'))).toBe(true);
    expect(webhooks.encolar).toHaveBeenCalledWith('geocerca.salida', 47, expect.objectContaining({ primeraEvaluacion: true }));
    expect(notificaciones.publicar).toHaveBeenCalledWith(expect.objectContaining({ type: 'geocerca.salida', data: expect.objectContaining({ primeraEvaluacion: true }) }));
  });
  it('dentro en la primera evaluación solo fija el estado', async () => {
    const { svc, sqls, webhooks } = montar(true);
    await svc.evaluar(pos(-99.195, 19.405));
    expect(sqls.some((s) => s.includes('INSERT INTO EventosGeocerca'))).toBe(false);
    expect(webhooks.encolar).not.toHaveBeenCalled();
  });
  it('fuera sin cambio de estado no repite la salida', async () => {
    const { svc, sqls } = montar(false);
    await svc.evaluar(pos(-99.5, 19.5));
    expect(sqls.some((s) => s.includes('INSERT INTO EventosGeocerca'))).toBe(false);
  });
});
