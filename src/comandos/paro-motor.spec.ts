import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { comandoParo } from './comandos-suntech';
import { ParoMotorService } from './paro-motor.service';
import { nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';

function armar(opts: { marca?: string; tipo?: number; velocidad?: number; minutosUltima?: number; paroModelo?: number; paroInstalacion?: number; aceptado?: boolean } = {}) {
  const inserts: unknown[][] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM CatModelos')) return [{ nombre: opts.marca ?? 'Suntech' }];
    if (sql.includes('FROM ParoMotorAceptaciones')) return opts.aceptado ? [{ ok: 1 }] : [];
    if (sql.includes('FROM Instalaciones i')) {
      return [{ modeloParoMotor: opts.paroModelo ?? 1, instParoMotor: opts.paroInstalacion ?? 1 }];
    }
    if (sql.includes('FROM UltimaPosicion')) {
      const fecha = new Date(nowMexicoCityAsUtcDate().getTime() - (opts.minutosUltima ?? 1) * 60_000);
      return [{ velocidad: opts.velocidad ?? 0, fechaHora: fecha }];
    }
    if (sql.startsWith('INSERT INTO ParoMotorSolicitudes')) {
      inserts.push(params);
      return {};
    }
    throw new Error(`SQL inesperado: ${sql}`);
  });
  const findOne = jest.fn(async (entity: { name: string }) =>
    entity.name === 'Instalaciones'
      ? { id: 10, idDispositivo: 1000425 }
      : { id: 1000425, idTipoDispositivo: opts.tipo ?? 3, idModelo: 22, imei: '2300007790' },
  );
  const manager = { findOne, query };
  const dataSource = {
    manager,
    query,
    transaction: jest.fn(async (fn: (m: unknown) => unknown) => fn(manager)),
  };
  const comandos = { encolar: jest.fn().mockResolvedValue([55]), publicar: jest.fn().mockResolvedValue(undefined) };
  const tenant = { assertInstalacionVisible: jest.fn().mockResolvedValue({}) };
  const bitacora = { logToBitacora: jest.fn().mockResolvedValue(undefined) };
  const service = new ParoMotorService(
    dataSource as unknown as DataSource,
    { get: () => undefined } as unknown as ConfigService,
    tenant as never,
    comandos as never,
    undefined,
    bitacora as never,
  );
  return { service, comandos, inserts, tenant, bitacora };
}

const alcance = { userId: 7 } as never;

describe('comandoParo', () => {
  it('activar y quitar', () => {
    expect(comandoParo(true)).toEqual({ tipo: 'PARO', contenido: 'PARO,1' });
    expect(comandoParo(false)).toEqual({ tipo: 'PARO', contenido: 'PARO,0' });
  });
});

describe('ParoMotorService.enviar', () => {
  it('encola PARO,1 con vigencia de 10 min, guarda motivo y usuario, y publica', async () => {
    const t = armar();
    const r = await t.service.enviar(alcance, 10, { accion: 'activar', motivo: 'Robo reportado' });
    expect(t.tenant.assertInstalacionVisible).toHaveBeenCalledWith(alcance, 10);
    expect(t.comandos.encolar).toHaveBeenCalledWith(
      expect.objectContaining({
        idDispositivo: 1000425,
        protocolo: 'suntech',
        comandos: [{ tipo: 'PARO', contenido: 'PARO,1' }],
        idUsuario: 7,
        vigenciaMs: 600_000,
      }),
      expect.anything(),
    );
    expect(t.inserts[0].slice(0, 7)).toEqual([55, 10, 1000425, 'activar', 'Robo reportado', 7, 0]);
    expect(t.comandos.publicar).toHaveBeenCalledWith([55]);
    expect(r.data).toEqual({ comando: 55, venceEnMinutos: 10, idIncidente: null });
  });

  it('quitar no revisa la velocidad', async () => {
    const t = armar({ velocidad: 90 });
    await t.service.enviar(alcance, 10, { accion: 'quitar', motivo: 'Cliente recuperó la unidad' });
    expect(t.comandos.encolar).toHaveBeenCalledWith(
      expect.objectContaining({ comandos: [{ tipo: 'PARO', contenido: 'PARO,0' }] }),
      expect.anything(),
    );
  });

  it('en movimiento: 409 salvo confirmación, y queda marcado', async () => {
    const t = armar({ velocidad: 60 });
    await expect(t.service.enviar(alcance, 10, { accion: 'activar', motivo: 'Robo en curso' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(t.comandos.encolar).not.toHaveBeenCalled();
    await t.service.enviar(alcance, 10, { accion: 'activar', motivo: 'Robo en curso', confirmarEnMovimiento: true });
    expect(t.inserts[0][6]).toBe(1);
  });

  it('una velocidad de una posición vieja no cuenta como movimiento', async () => {
    const t = armar({ velocidad: 60, minutosUltima: 120 });
    await t.service.enviar(alcance, 10, { accion: 'activar', motivo: 'Robo reportado' });
    expect(t.inserts[0][6]).toBe(0);
  });

  it('sin paro habilitado en el modelo o en la instalación: 409 PARO_NO_HABILITADO y no encola', async () => {
    for (const o of [{ paroInstalacion: 0 }, { paroModelo: 0 }]) {
      const { service, comandos } = armar(o);
      await expect(service.enviar(alcance, 10, { accion: 'activar', motivo: 'robo reportado' } as never)).rejects.toMatchObject({
        response: { codigo: 'PARO_NO_HABILITADO' },
      });
      expect(comandos.encolar).not.toHaveBeenCalled();
    }
  });

  it('rol Cliente: sin aceptar el texto, 409 ACEPTACION_REQUERIDA; aceptado, encola', async () => {
    const cliente = { userId: 9, idCliente: 3, rol: 6 } as never;
    const sin = armar({ aceptado: false });
    await expect(sin.service.enviar(cliente, 10, { accion: 'activar', motivo: 'Robo del vehículo' } as never)).rejects.toMatchObject({
      response: { codigo: 'ACEPTACION_REQUERIDA' },
    });
    expect(sin.comandos.encolar).not.toHaveBeenCalled();
    const con = armar({ aceptado: true });
    const r = await con.service.enviar(cliente, 10, { accion: 'activar', motivo: 'Robo del vehículo' } as never);
    expect(con.comandos.encolar).toHaveBeenCalled();
    expect(r.data.idIncidente).toBeNull();
  });

  it('cada paro queda en la bitácora con el usuario, la acción y el motivo', async () => {
    const t = armar();
    await t.service.enviar({ userId: 7, rol: 5 } as never, 10, { accion: 'quitar', motivo: 'Unidad recuperada' } as never);
    expect(t.bitacora.logToBitacora).toHaveBeenCalledWith(
      'Paro de motor',
      expect.stringContaining('Motivo: Unidad recuperada'),
      'PARO_QUITAR',
      expect.objectContaining({ idInstalacion: 10, accion: 'quitar', idComando: 55 }),
      7,
      17,
      'success',
    );
  });

  it('solo Suntech AVL; motivo obligatorio', async () => {
    await expect(armar({ marca: 'DCT' }).service.enviar(alcance, 10, { accion: 'activar', motivo: 'Robo' + ' x' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(armar({ tipo: 7 }).service.enviar(alcance, 10, { accion: 'activar', motivo: 'Robo reportado' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(armar().service.enviar(alcance, 10, { accion: 'activar', motivo: '  ' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
