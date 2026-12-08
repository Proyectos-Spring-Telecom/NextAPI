import { EnumCatEventos } from 'src/common/cat-eventos.enum';
import { excedeVelocidad, limiteVelocidad, marchaConVelocidadMaxima } from './velocidad-maxima.util';

const SPEED = EnumCatEventos.SPEED;
const TX = EnumCatEventos.TRANSMISION;

describe('velocidad máxima por instalación', () => {
  it('sin límite no cambia nada', () => {
    expect(marchaConVelocidadMaxima({ estado: 7, idEvento: SPEED, velocidad: 95, limite: null })).toEqual({ estado: 7, idEvento: SPEED });
    expect(marchaConVelocidadMaxima({ estado: 1, idEvento: TX, velocidad: 130, limite: undefined })).toEqual({ estado: 1, idEvento: TX });
  });

  it('arriba del límite marca exceso', () => {
    expect(marchaConVelocidadMaxima({ estado: 1, idEvento: TX, velocidad: 81, limite: 80 })).toEqual({ estado: 7, idEvento: SPEED });
    expect(marchaConVelocidadMaxima({ estado: null, idEvento: null, velocidad: 81, limite: '80' })).toEqual({ estado: 7, idEvento: SPEED });
    // Encendido arriba del límite: exceso, pero el evento sigue siendo encendido.
    expect(marchaConVelocidadMaxima({ estado: 1, idEvento: EnumCatEventos.IGNICION_ON, velocidad: 90, limite: 80 })).toEqual({
      estado: 7,
      idEvento: EnumCatEventos.IGNICION_ON,
    });
  });

  it('en el límite o abajo, quita el exceso que marcó el equipo con su umbral', () => {
    expect(marchaConVelocidadMaxima({ estado: 7, idEvento: SPEED, velocidad: 95, limite: 110 })).toEqual({ estado: 1, idEvento: TX });
    expect(marchaConVelocidadMaxima({ estado: 7, idEvento: SPEED, velocidad: 110, limite: 110 })).toEqual({ estado: 1, idEvento: TX });
    expect(marchaConVelocidadMaxima({ estado: 7, idEvento: SPEED, velocidad: 2, limite: 110 })).toEqual({ estado: 0, idEvento: TX });
    expect(marchaConVelocidadMaxima({ estado: 1, idEvento: TX, velocidad: 60, limite: 110 })).toEqual({ estado: 1, idEvento: TX });
  });

  it('no pisa alertas', () => {
    expect(marchaConVelocidadMaxima({ estado: 2, idEvento: EnumCatEventos.HELP_ME, velocidad: 130, limite: 80 })).toEqual({
      estado: 2,
      idEvento: EnumCatEventos.HELP_ME,
    });
    expect(marchaConVelocidadMaxima({ estado: 8, idEvento: TX, velocidad: 130, limite: 80 })).toEqual({ estado: 8, idEvento: TX });
    // Estado vacío con pánico: el trigger lo vuelve 2; no se toca.
    expect(marchaConVelocidadMaxima({ estado: null, idEvento: EnumCatEventos.HELP_ME, velocidad: 130, limite: 80 })).toEqual({
      estado: null,
      idEvento: EnumCatEventos.HELP_ME,
    });
  });

  it('límite fuera de rango se ignora', () => {
    expect(limiteVelocidad(5)).toBeNull();
    expect(limiteVelocidad(500)).toBeNull();
    expect(limiteVelocidad('100')).toBe(100);
  });

  it('tablero: con límite propio o 90', () => {
    expect(excedeVelocidad(95, null)).toBe(true);
    expect(excedeVelocidad(95, 110)).toBe(false);
    expect(excedeVelocidad(85, 80)).toBe(true);
  });
});
