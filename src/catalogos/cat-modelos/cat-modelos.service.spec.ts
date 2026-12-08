import { ConflictException } from '@nestjs/common';
import { CatModelosService } from './cat-modelos.service';

/** El driver devuelve los bigint como texto ("38"); el front manda números. */
describe('CatModelosService.update (duplicado por marca)', () => {
  const entidad = { id: '38', nombre: 'Syrus', idCatMarcas: '7' };
  function crear(existente: unknown) {
    const repository = {
      findOne: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        'nombre' in where ? existente : entidad),
      update: jest.fn(async () => undefined),
    };
    const marcas = { findOne: jest.fn(async () => ({ id: '7' })) };
    const bitacora = { logToBitacora: jest.fn(async () => undefined) };
    const svc = Object.create(CatModelosService.prototype) as CatModelosService;
    Object.assign(svc, { repository, catMarcasRepo: marcas, bitacoraLogger: bitacora });
    return { svc, repository };
  }

  it('guarda sin cambiar nombre ni marca aunque el id venga como texto', async () => {
    const { svc, repository } = crear(entidad);
    await expect(svc.update(38, { nombre: 'Syrus', idCatMarcas: 7 } as never, 1)).resolves.toMatchObject({ status: 'success' });
    expect(repository.update).toHaveBeenCalled();
  });

  it('sigue rechazando un nombre que ya existe en la misma marca', async () => {
    const { svc } = crear({ id: '40', nombre: 'Otro', idCatMarcas: '7' });
    await expect(svc.update(38, { nombre: 'Otro', idCatMarcas: 7 } as never, 1)).rejects.toBeInstanceOf(ConflictException);
  });
});
