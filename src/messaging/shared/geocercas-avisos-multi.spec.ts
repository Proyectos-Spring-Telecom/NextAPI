import { estaFueraDeAlgunaGeocerca, extractOuterRings } from './estado-geocerca.util';
import { dentroDeAlgunPoligono } from './geocercas-avisos.util';

const a = [[-99.20, 19.40], [-99.19, 19.40], [-99.19, 19.41], [-99.20, 19.41], [-99.20, 19.40]];
const b = [[-99.10, 19.40], [-99.09, 19.40], [-99.09, 19.41], [-99.10, 19.41], [-99.10, 19.40]];
const multi = { type: 'MultiPolygon', coordinates: [[a], [b]] };

describe('MultiPolygon: todos los polígonos', () => {
  it('extrae un anillo por polígono', () => {
    expect(extractOuterRings(multi)).toHaveLength(2);
  });
  it('dentro del segundo polígono no es salida', () => {
    expect(estaFueraDeAlgunaGeocerca(19.405, -99.095, [multi])).toBe(false);
    expect(dentroDeAlgunPoligono(-99.095, 19.405, extractOuterRings(multi))).toBe(true);
  });
  it('lejos de los dos es salida', () => {
    expect(estaFueraDeAlgunaGeocerca(19.5, -99.5, [multi])).toBe(true);
    expect(dentroDeAlgunPoligono(-99.5, 19.5, extractOuterRings(multi))).toBe(false);
  });
});
