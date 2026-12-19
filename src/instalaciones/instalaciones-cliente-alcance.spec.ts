import { InstalacionesService } from './instalaciones.service';

/** QueryBuilder falso: encadena cualquier método y guarda los andWhere. */
function qbFalso() {
  const wheres: Array<[string, unknown]> = [];
  const qb: any = new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === 'then') return undefined;
        if (prop === 'getRawMany') return async () => [];
        if (prop === 'getRawOne') return async () => ({ cnt: 0 });
        if (prop === 'andWhere' || prop === 'where') {
          return (sql: string, params?: unknown) => {
            wheres.push([sql, params]);
            return qb;
          };
        }
        return () => qb;
      },
    },
  );
  return { qb, wheres };
}

function servicio(rol: number, asignadas: 'all' | number[]) {
  const { qb, wheres } = qbFalso();
  const repo = { createQueryBuilder: jest.fn(() => qb) };
  const tenantFilter = {
    idsClientePermitidos: jest.fn(async () => [47]),
    clienteVisibleEnScope: jest.fn(() => true),
    getClienteHijosIds: jest.fn(async () => [47]),
    idsInstalacionAsignadas: jest.fn(async () => asignadas),
  };
  const s = new (InstalacionesService as any)(
    repo, null, null, null, null, null, null, null, tenantFilter, null, null,
  ) as InstalacionesService;
  return { s, wheres, repo, tenantFilter, rol };
}

describe('GET /instalaciones/cliente/:id — alcance por asignación', () => {
  it('rol 9 solo ve sus instalaciones asignadas', async () => {
    const { s, wheres, tenantFilter } = servicio(9, [101, 102]);
    await s.findAllByIdCliente(47, 47, 9, 500);
    expect(tenantFilter.idsInstalacionAsignadas).toHaveBeenCalledWith({ userId: 500, idCliente: 47, rol: 9 });
    expect(wheres).toContainEqual(['i.id IN (:...asignadas)', { asignadas: [101, 102] }]);
  });

  it('rol 7 sin asignaciones → lista vacía sin consultar', async () => {
    const { s, repo } = servicio(7, []);
    const r = await s.findAllByIdCliente(47, 47, 7, 500);
    expect(r).toEqual({ data: [] });
    expect(repo.createQueryBuilder).toHaveBeenCalledTimes(1);
  });

  it('rol 6 no se recorta por asignación', async () => {
    const { s, wheres } = servicio(6, 'all');
    await s.findAllByIdCliente(47, 47, 6, 500);
    expect(wheres.some(([sql]) => sql.includes('asignadas'))).toBe(false);
  });
});

describe('Instalaciones — demás consultas para roles 7/9', () => {
  function conTenant(asignadas: 'all' | number[]) {
    const r = servicio(7, asignadas);
    (r.tenantFilter as any).forTypeOrmIdCliente = jest.fn(async () => ({ idCliente: 47 }));
    return r;
  }

  it('detalle de una instalación no asignada → 404', async () => {
    const { s } = conTenant([101]);
    await expect(s.findOne(999, 47, 7, 500)).rejects.toMatchObject({ status: 404 });
  });

  it('histórico de una instalación no asignada → 404', async () => {
    const { s } = conTenant([101]);
    await expect(s.findHistorico(999, 47, 9, 500)).rejects.toMatchObject({ status: 404 });
  });

  it('paginado se recorta a las asignadas', async () => {
    const { s, wheres } = conTenant([101, 102]);
    await s.findAllPaginado(47, 7, { page: 1, limit: 20 } as any, 500);
    expect(wheres).toContainEqual(['i.id IN (:...asignadas)', { asignadas: [101, 102] }]);
  });

  it('paginado sin asignaciones → vacío', async () => {
    const { s } = conTenant([]);
    const r = await s.findAllPaginado(47, 9, { page: 1, limit: 20 } as any, 500);
    expect(r).toEqual({ data: [], paginated: { total: 0, page: 1, limit: 20, totalPages: 0 } });
  });
});

describe('Instalaciones — alta, edición y estatus solo para la operación', () => {
  const { Reflector } = require('@nestjs/core');
  const { InstalacionesController } = require('./instalaciones.controller');
  const { ROLES_KEY } = require('src/common/decorators/roles.decorator');
  const r = new Reflector();
  it.each(['create', 'baja', 'update'])('%s exige roles 1–5 y 8', (m) => {
    const roles = r.get(ROLES_KEY, InstalacionesController.prototype[m]);
    expect([...roles].sort()).toEqual([1, 2, 3, 4, 5, 8]);
  });
});
