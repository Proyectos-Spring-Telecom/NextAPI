import { audienciaComando } from './comandos-acks.consumer';

describe('audienciaComando', () => {
  it('reloj, paro y parámetros de la TrackCam llegan también al cliente', () => {
    expect(audienciaComando({ protocolo: 'fa100s', tipo: 'SOS' })).toBe('operacion_y_cliente');
    expect(audienciaComando({ protocolo: 'suntech', tipo: 'PARO' })).toBe('operacion_y_cliente');
    expect(audienciaComando({ protocolo: 'jt808', tipo: 'UBICAR' })).toBe('operacion_y_cliente');
    expect(audienciaComando({ protocolo: 'jt808', tipo: 'PARAMS' })).toBe('operacion_y_cliente');
    expect(audienciaComando({ protocolo: 'suntech', tipo: 'PRG' })).toBe('operacion');
  });
});
