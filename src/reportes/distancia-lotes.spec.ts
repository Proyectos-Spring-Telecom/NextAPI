import { lotesPorInstalacion } from "./reportes.service";

describe("lotesPorInstalacion (Distancia soloResumen)", () => {
  it("corta cada N instalaciones y deja juntos los equipos de una instalación", () => {
    const c = [1, 1, 2, 3, 3, 3, 4, 5].map((idInstalacion, i) => ({ idInstalacion, i }));
    const lotes = lotesPorInstalacion(c, 2);
    expect(lotes.map((l) => l.map((x) => x.idInstalacion))).toEqual([[1, 1, 2], [3, 3, 3, 4], [5]]);
    expect(lotes.flat()).toHaveLength(c.length);
  });

  it("sin candidatos, sin lotes", () => {
    expect(lotesPorInstalacion([], 25)).toEqual([]);
  });
});
