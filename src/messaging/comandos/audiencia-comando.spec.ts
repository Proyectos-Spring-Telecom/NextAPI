import { audienciaComando } from './comandos-acks.consumer';

describe('audienciaComando', () => {
  it('reloj y paro llegan también al cliente; TrackCam solo a operación', () => {
    expect(audienciaComando({ protocolo: 'fa100s', tipo: 'SOS' })).toBe('operacion_y_cliente');
    expect(audienciaComando({ protocolo: 'suntech', tipo: 'PARO' })).toBe('operacion_y_cliente');
    expect(audienciaComando({ protocolo: 'jt808', tipo: 'UBICAR' })).toBe('operacion_y_cliente');
    expect(audienciaComando({ protocolo: 'jt808', tipo: 'PARAMS' })).toBe('operacion');
  });
});
