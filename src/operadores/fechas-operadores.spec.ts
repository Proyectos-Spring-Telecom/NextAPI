import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { getMetadataArgsStorage } from 'typeorm';
import { DateUtils } from 'typeorm/util/DateUtils';
import { Licencias } from 'src/entities/Licencias';
import { Operadores } from 'src/entities/Operadores';
import { CreateLicenciaDto } from './dto/create-licencia.dto';
import { mapLicenciaPlana, mapOperadorPlano } from './map-operadores.util';

const opciones = (entidad: unknown, propiedad: string) =>
  getMetadataArgsStorage().columns.find((c) => c.target === entidad && c.propertyName === propiedad)!.options;

/** Lo que hace TypeORM al guardar y al leer una columna `date`. */
const convertir = (valor: unknown, entidad: unknown, propiedad: string) =>
  DateUtils.mixedDateToDateString(valor as Date, { utc: opciones(entidad, propiedad).utc });

describe('fechas de operadores y licencias', () => {
  const columnas: Array<[unknown, string]> = [
    [Operadores, 'fechaNacimiento'],
    [Licencias, 'fechaExpedicion'],
    [Licencias, 'fechaVencimiento'],
  ];

  it.each(columnas)('guardar y leer no recorre el día (%p.%s)', (entidad, propiedad) => {
    const guardada = convertir('2026-01-01', entidad, propiedad);
    expect(guardada).toBe('2026-01-01');
    // La conexión (DB_TZ en UTC) entrega la fecha como medianoche UTC.
    expect(convertir(new Date(`${guardada}T00:00:00Z`), entidad, propiedad)).toBe('2026-01-01');
  });

  it('el mapeo devuelve el mismo día desde la entidad y desde la consulta directa', () => {
    const lic = mapLicenciaPlana({ fechaExpedicion: '2026-01-01', fechaVencimiento: '2030-01-01' });
    expect([lic.fechaExpedicion, lic.fechaVencimiento]).toEqual(['2026-01-01', '2030-01-01']);
    const op = mapOperadorPlano({ operador: { fechaNacimiento: new Date('1990-01-01T00:00:00Z') } });
    expect(op.fechaNacimiento).toBe('1990-01-01');
  });

  it('rechaza fechas que no existen o con otro formato', () => {
    const errores = (fechaExpedicion: string) =>
      validateSync(plainToInstance(CreateLicenciaDto, { fechaExpedicion })).some((e) => e.property === 'fechaExpedicion');
    expect(errores('2026-01-01')).toBe(false);
    expect(errores('2026-02-30')).toBe(true);
    expect(errores('01/01/2026')).toBe(true);
  });
});
