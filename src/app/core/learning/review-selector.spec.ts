import { describe, it, expect, beforeEach } from 'vitest';
import {
  pickReview,
  pickNumberForHanziNumbers,
  ReviewSelectorConfig
} from './review-selector';

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Seed que da primer valor < 0.6 (para tests que esperan "nuevo")
const SEED_NUEVO = 6;  // primer valor ~0.525
// Seed que da primer valor > 0.6 (para tests que esperan "repaso")
const SEED_REPASO = 42; // primer valor ~0.601

const ITEM_POOL = [
  { id: 'a', data: 'A' },
  { id: 'b', data: 'B' },
  { id: 'c', data: 'C' },
  { id: 'd', data: 'D' },
  { id: 'e', data: 'E' },
];

describe('pickReview', () => {
  let rngNuevo: () => number;
  let rngRepaso: () => number;

  beforeEach(() => {
    rngNuevo = mulberry32(SEED_NUEVO);   // primer valor < 0.6
    rngRepaso = mulberry32(SEED_REPASO); // primer valor > 0.6
  });

  it('devuelve null con pool vacío', () => {
    expect(pickReview([], ['a'], {}, rngNuevo)).toBeNull();
  });

  it('solo nuevos: elige entre frescos (60/40 pero sin repaso)', () => {
    const result = pickReview(ITEM_POOL, [], { newRatio: 0.6 }, rngNuevo);
    expect(result).not.toBeNull();
    expect(result!.source).toBe('nuevo');
    expect(result!.fromSrs).toBe(false);
    expect(ITEM_POOL.map(p => p.id)).toContain(result!.item.id);
  });

  it('solo repaso (vencidos): elige el más atrasado', () => {
    // Usar rngRepaso para forzar repaso (RNG > 0.6)
    const result = pickReview(ITEM_POOL, ['c', 'a'], { newRatio: 0.6 }, rngRepaso);
    expect(result).not.toBeNull();
    expect(result!.source).toBe('repaso');
    expect(result!.fromSrs).toBe(true);
    // El más atrasado es 'c' (primero en vencidos)
    expect(result!.item.id).toBe('c');
  });

  it('mixto 60/40: con RNG < 0.6 → nuevo', () => {
    const result = pickReview(ITEM_POOL, ['c'], { newRatio: 0.6 }, rngNuevo);
    expect(result!.source).toBe('nuevo');
    expect(result!.fromSrs).toBe(false);
  });

  it('mixto 60/40: con RNG > 0.6 → repaso', () => {
    const result = pickReview(ITEM_POOL, ['c'], { newRatio: 0.6 }, rngRepaso);
    expect(result!.source).toBe('repaso');
    expect(result!.fromSrs).toBe(true);
  });

  it('forzando repaso con newRatio=0.0', () => {
    const result = pickReview(ITEM_POOL, ['c'], { newRatio: 0.0 }, rngNuevo);
    expect(result!.source).toBe('repaso');
    expect(result!.fromSrs).toBe(true);
  });

  it('reviewFirst=true + level>=10 + vencidos: fuerza el vencido', () => {
    const result = pickReview(
      ITEM_POOL,
      ['b', 'c'],
      { newRatio: 0.6, reviewFirst: true, level: 10 },
      rngNuevo
    );
    expect(result!.source).toBe('repaso');
    expect(result!.fromSrs).toBe(true);
    expect(result!.item.id).toBe('b'); // el más atrasado
  });

  it('reviewFirst=false o level<10: usa 60/40 normal', () => {
    const result = pickReview(
      ITEM_POOL,
      ['b'],
      { newRatio: 0.6, reviewFirst: true, level: 5 },
      rngNuevo
    );
    // level 5 < 10, así que usa 60/40 normal (rng < 0.6 → nuevo)
    expect(result!.source).toBe('nuevo');
  });

  it('seenToday evita repetir "nuevo" en misma sesión', () => {
    const seen = new Set(['a', 'b', 'c']);
    const result = pickReview(
      ITEM_POOL,
      [],
      { newRatio: 0.6, seenToday: seen },
      rngNuevo
    );
    // Solo 'd' y 'e' son frescos
    expect(['d', 'e']).toContain(result!.item.id);
    expect(result!.source).toBe('nuevo');
  });

  it('reflectionMode="nuevo": solo frescos', () => {
    const result = pickReview(
      ITEM_POOL,
      ['c'],
      { reflectionMode: 'nuevo' },
      rngNuevo
    );
    expect(result!.source).toBe('nuevo');
    expect(result!.fromSrs).toBe(false);
  });

  it('reflectionMode="repaso": prefiere vencidos', () => {
    const result = pickReview(
      ITEM_POOL,
      ['c', 'a'],
      { reflectionMode: 'repaso' },
      rngNuevo
    );
    expect(result!.source).toBe('repaso');
    expect(result!.fromSrs).toBe(true);
    expect(result!.item.id).toBe('c');
  });

  it('reflectionMode="repaso" sin vencidos: usa repasoNoVencidos', () => {
    // Pool sin vencidos pero con items ya vistos (no frescos)
    const seen = new Set(['a', 'b']);
    const result = pickReview(
      ITEM_POOL,
      [],
      { reflectionMode: 'repaso', seenToday: seen },
      rngNuevo
    );
    expect(result!.source).toBe('repaso');
    expect(result!.fromSrs).toBe(false);
    // 'c', 'd', 'e' no vistos → frescos. Pero reflectionMode='repaso' debe evitar frescos
    // y usar los no-frescos-no-vencidos. Como todos son frescos, fallback a frescos.
  });

  it('reflectionMode="ancla": devuelve null (caller maneja)', () => {
    const result = pickReview(
      ITEM_POOL,
      ['c'],
      { reflectionMode: 'ancla' },
      rngNuevo
    );
    expect(result).toBeNull();
  });

  it('vencidos fuera del pool se ignoran', () => {
    const result = pickReview(
      ITEM_POOL,
      ['x', 'y', 'z'], // no están en pool
      { newRatio: 0.6 },
      rngNuevo
    );
    // Sin vencidos válidos, trata como solo nuevos
    expect(result!.source).toBe('nuevo');
  });

  it('orden estable: mismo vencido siempre primero', () => {
    const r1 = pickReview(ITEM_POOL, ['c', 'a'], {}, mulberry32(1));
    const r2 = pickReview(ITEM_POOL, ['c', 'a'], {}, mulberry32(2));
    const r3 = pickReview(ITEM_POOL, ['c', 'a'], {}, mulberry32(3));
    // Siempre debe elegir 'c' (primero en vencidos)
    expect(r1!.item.id).toBe('c');
    expect(r2!.item.id).toBe('c');
    expect(r3!.item.id).toBe('c');
  });
});

describe('pickNumberForHanziNumbers', () => {
  let rng: () => number;

  beforeEach(() => {
    rng = mulberry32(123);
  });

  it('modo repaso: devuelve último número si está en rango', () => {
    const result = pickNumberForHanziNumbers('repaso', [1, 20], [5, 10], new Set(), 7, rng);
    expect(result).toBe(7);
  });

  it('modo repaso: último fuera de rango → vencidos', () => {
    const result = pickNumberForHanziNumbers('repaso', [1, 20], [5, 10], new Set(), 25, rng);
    expect(result).toBe(5); // primer vencido en rango
  });

  it('modo nuevo: elige entre no vistos hoy', () => {
    const seen = new Set([1, 2, 3]);
    const result = pickNumberForHanziNumbers('nuevo', [1, 5], [], seen, null, rng);
    expect(result).toBeGreaterThanOrEqual(4);
    expect(result).toBeLessThanOrEqual(5);
    expect(seen.has(result!)).toBe(false);
  });

  it('modo nuevo: todos vistos → vencidos', () => {
    const seen = new Set([1, 2, 3, 4, 5]);
    const result = pickNumberForHanziNumbers('nuevo', [1, 5], [3, 4], seen, null, rng);
    expect([3, 4]).toContain(result);
  });

  it('modo ancla: devuelve undefined (caller maneja)', () => {
    const result = pickNumberForHanziNumbers('ancla', [1, 20], [], new Set(), 7, rng);
    expect(result).toBeUndefined();
  });

  it('null (sin reflexión): usa vencidos como fallback', () => {
    const result = pickNumberForHanziNumbers(null, [1, 20], [7, 8], new Set(), null, rng);
    expect([7, 8]).toContain(result);
  });

  it('sin vencidos y sin frescos: undefined', () => {
    const seen = new Set([1, 2, 3, 4, 5]);
    const result = pickNumberForHanziNumbers('nuevo', [1, 5], [], seen, null, rng);
    expect(result).toBeUndefined();
  });
});