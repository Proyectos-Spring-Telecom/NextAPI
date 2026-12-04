jest.mock('src/s3/s3.service', () => ({ S3Service: class {} }));

import { VehiculosService } from './vehiculos.service';

function armar(rolAsignado: 'all' | number[], productos: number[] = []) {
  const find = jest.fn().mockResolvedValue([]);
  const query = jest.fn().mockResolvedValue(productos.map((idProducto) => ({ idProducto })));
  const tenantFilter = {
    forTypeOrmIdCliente: jest.fn().mockResolvedValue({ idCliente: 22 }),
    idsInstalacionAsignadas: jest.fn().mockResolvedValue(rolAsignado),
  };
  const svc = new (VehiculosService as unknown as new (...a: unknown[]) => VehiculosService)(
    { find }, null, null, null, null, { query }, null, tenantFilter, null, null, null,
  );
  return { svc, find, query };
}

describe('VehiculosService.findAllList: roles 7 y 9 solo lo asignado', () => {
  it('usuario (9) con 2 instalaciones asignadas → solo esos productos', async () => {
    const t = armar([100, 101], [812, 813]);
    await t.svc.findAllList(22, 9, 55);
    const where = t.find.mock.calls[0][0].where;
    expect(where.idCliente).toBe(22);
    expect(where.idProducto._value).toEqual([812, 813]);
  });

  it('usuario (9) sin asignaciones → lista vacía, sin consultar vehículos', async () => {
    const t = armar([]);
    expect(await t.svc.findAllList(22, 9, 55)).toEqual({ data: [] });
    expect(t.find).not.toHaveBeenCalled();
  });

  it('cliente (6) u operación → sin filtro por asignación (como antes)', async () => {
    const t = armar('all');
    await t.svc.findAllList(22, 6, 55);
    expect(t.find.mock.calls[0][0].where.idProducto).toBeUndefined();
    expect(t.query).not.toHaveBeenCalled();
  });
});
