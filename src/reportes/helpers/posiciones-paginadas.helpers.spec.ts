import { BadRequestException } from '@nestjs/common';
import {
  agruparConteos,
  codificarCursorPosiciones,
  decodificarCursorPosiciones,
  indiceParaTotal,
  lineaCsv,
  lineaCsvPosicion,
  UMBRAL_INDICE_FECHA,
  type PosicionLigera,
} from './posiciones-paginadas.helpers';

const etiqueta = { idInstalacion: 7, placas: 'ABC-123', economico: 'E1', descripcion: 'Unidad' };

describe('posiciones por páginas', () => {
  it('el cursor va y regresa', () => {
    const c = { f: '2026-12-19 10:00:00', id: 55, i: 'fecha' as const };
    expect(decodificarCursorPosiciones(codificarCursorPosiciones(c))).toEqual(c);
  });

  it('un cursor alterado es 400', () => {
    expect(() => decodificarCursorPosiciones('basura')).toThrow(BadRequestException);
    const malo = Buffer.from(JSON.stringify({ f: "2026-12-19' OR 1=1", id: 1, i: 'fecha' })).toString('base64url');
    expect(() => decodificarCursorPosiciones(malo)).toThrow(BadRequestException);
    const sinIndice = Buffer.from(JSON.stringify({ f: '2026-12-19 10:00:00', id: 1, i: 'otro' })).toString('base64url');
    expect(() => decodificarCursorPosiciones(sinIndice)).toThrow(BadRequestException);
  });

  it('índice por volumen', () => {
    expect(indiceParaTotal(UMBRAL_INDICE_FECHA)).toBe('imei');
    expect(indiceParaTotal(UMBRAL_INDICE_FECHA + 1)).toBe('fecha');
  });

  it('agrupa conteos de tramos del mismo equipo y unidad', () => {
    const r = agruparConteos([
      { ...etiqueta, imei: '1', estado: 1, total: 3 },
      { ...etiqueta, imei: '1', estado: 0, total: 2 },
      { ...etiqueta, imei: '1', estado: 1, total: 4 },
      { ...etiqueta, idInstalacion: 3, imei: '2', estado: null, total: 1 },
    ]);
    expect(r.map((c) => [c.idInstalacion, c.imei, c.estado, c.total])).toEqual([
      [3, '2', null, 1],
      [7, '1', 0, 2],
      [7, '1', 1, 7],
    ]);
  });

  it('CSV escapa comas y comillas, y nombra estado e ignición', () => {
    expect(lineaCsv(['a,b', 'di "x"', null, 3])).toBe('"a,b","di ""x""",,3\r\n');
    const p: PosicionLigera = {
      ...etiqueta,
      descripcion: 'Torton, azul',
      id: 1,
      imei: '86',
      lat: 19.4,
      lng: -99.1,
      velocidad: 40,
      estado: 1,
      ignicion: 1,
      fechaHora: '2026-12-19T10:00:00',
    };
    expect(lineaCsvPosicion(p)).toBe(
      '2026-12-19 10:00:00,ABC-123,E1,"Torton, azul",86,19.4,-99.1,40,Movimiento,Encendida\r\n',
    );
    expect(lineaCsvPosicion({ ...p, lat: null, lng: null, estado: 99, ignicion: null })).toContain(',86,,,40,99,\r\n');
  });
});
