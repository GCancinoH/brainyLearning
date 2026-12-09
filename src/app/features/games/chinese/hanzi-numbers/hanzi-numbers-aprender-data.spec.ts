import { describe, it, expect } from 'vitest';
import {
  HANZIS_APRENDER,
  LOTES_APRENDER,
  barajar,
  hanziDe,
  opcionesTest,
} from './hanzi-numbers-aprender-data';

describe('hanzi-numbers-aprender-data — la lección de 4 años', () => {
  it('los diez dígitos tienen su hanzi, incluido el 0 (零)', () => {
    expect(HANZIS_APRENDER).toHaveLength(10);
    expect(HANZIS_APRENDER.map(h => h.numero)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(hanziDe(0)).toBe('零');
    expect(hanziDe(1)).toBe('一');
    expect(hanziDe(9)).toBe('九');
  });

  it('los grupos cubren 0–9 una sola vez, en tandas de 3–4', () => {
    const todos = LOTES_APRENDER.flat();
    expect(todos.slice().sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(new Set(todos).size).toBe(todos.length);
    for (const lote of LOTES_APRENDER.slice(0, -1)) {
      expect(lote.length).toBeGreaterThanOrEqual(3);
      expect(lote.length).toBeLessThanOrEqual(4);
    }
    expect(LOTES_APRENDER.at(-1), 'el cero se aprende al final, solo').toEqual([0]);
  });

  it('el mini-test ofrece la respuesta y dos distractores del pool permitido', () => {
    for (let objetivo = 0; objetivo <= 9; objetivo++) {
      const opciones = opcionesTest(objetivo, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(opciones, `objetivo ${objetivo}`).toHaveLength(3);
      expect(opciones).toContain(objetivo);
      expect(new Set(opciones).size, 'sin repetidas').toBe(3);
      for (const o of opciones) expect(o).toBeGreaterThanOrEqual(0);
      for (const o of opciones) expect(o).toBeLessThanOrEqual(9);
    }
  });

  it('con un pool pequeño no inventa números que la niña no ha visto', () => {
    // Primer grupo: solo 1, 2 y 3. El test no puede ofrecer 7.
    const opciones = opcionesTest(2, [1, 2, 3]);
    expect(opciones.slice().sort()).toEqual([1, 2, 3]);
  });

  it('barajar devuelve una permutación y no toca el original', () => {
    const original = [1, 2, 3, 4, 5];
    const mezcla = barajar(original);
    expect(mezcla.slice().sort()).toEqual(original);
    expect(original).toEqual([1, 2, 3, 4, 5]);
  });
});
