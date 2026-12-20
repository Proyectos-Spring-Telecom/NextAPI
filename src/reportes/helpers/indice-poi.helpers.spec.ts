import { IndicePoi, distanciaPoiMetros } from './indice-poi.helpers';

describe('IndicePoi', () => {
  const zocalo = { id: 1, lat: 19.4326, lng: -99.1332, radioMetros: 200 };
  const grande = { id: 2, lat: 19.4326, lng: -99.1332, radioMetros: 5000 };
  const mty = { id: 3, lat: 25.6866, lng: -100.3161, radioMetros: 100 };
  const indice = new IndicePoi([zocalo, grande, mty]);
  const ids = (lat: number, lng: number) => indice.dentro(lat, lng).map((p) => p.id).sort();

  it('encuentra los puntos que contienen la coordenada, aunque se encimen', () => {
    expect(ids(19.4327, -99.1333)).toEqual([1, 2]);
    expect(ids(19.45, -99.14)).toEqual([2]);
    expect(ids(25.6866, -100.3161)).toEqual([3]);
    expect(ids(20.6, -103.3)).toEqual([]);
  });

  it('respeta el borde del radio como la consulta SQL', () => {
    const dLat = 199.9 / 111_195; // ~199.9 m al norte (radio esférico 6371 km)
    expect(distanciaPoiMetros(zocalo.lat, zocalo.lng, zocalo.lat + dLat, zocalo.lng)).toBeLessThan(200);
    expect(ids(zocalo.lat + dLat, zocalo.lng)).toContain(1);
    expect(ids(zocalo.lat + 210 / 111_195, zocalo.lng)).not.toContain(1);
  });

  it('un radio que cruza la orilla de una celda se encuentra desde ambos lados', () => {
    const borde = { id: 9, lat: 19.99999, lng: -99.00001, radioMetros: 50 };
    const i = new IndicePoi([borde]);
    expect(i.dentro(20.0002, -98.9998).map((p) => p.id)).toEqual([9]);
    expect(i.dentro(19.9998, -99.0002).map((p) => p.id)).toEqual([9]);
  });

  it('ignora coordenadas inválidas', () => {
    expect(indice.dentro(NaN, -99)).toEqual([]);
  });
});
