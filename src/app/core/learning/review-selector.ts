/**
 * ReviewSelector — Selección unificada de ítems para repaso y nuevo.
 *
 * Unifica las 4 lógicas previas:
 * 1. kanji-compose: pickComposition (60/40, SRS vencidos mandan en repaso)
 * 2. hanzi-numbers: numeroPara (reflexión-driven, SRS como fallback)
 * 3. hanzi-sentences: reviewFirst en N10 (forced desde vencidos)
 * 4. hanzi-vocab: reviewFirst en N10 (forced desde vencidos)
 *
 * API pura, sin Angular, testeable con RNG inyectable.
 */

import { Rng } from '../games/problem-picker';

export interface ReviewSelectorConfig {
  /** Ratio de nuevo vs repaso (0..1). 0.6 = 60% nuevo, 40% repaso. Default 0.6 */
  newRatio?: number;
  /** Si true, fuerza repaso cuando hay vencidos (modo reviewFirst). Default false */
  reviewFirst?: boolean;
  /** Modo de reflexión para hanzi-numbers: 'nuevo' | 'repaso' | 'ancla' | null */
  reflectionMode?: 'nuevo' | 'repaso' | 'ancla' | null;
  /** Items ya vistos en la sesión actual (para evitar repetir "nuevo") */
  seenToday?: ReadonlySet<string>;
  /** Nivel actual (para lógica de reviewFirst en niveles altos) */
  level?: number;
  /** Nivel a partir del cual activar reviewFirst. Default 10 */
  reviewFirstFromLevel?: number;
}

/** Resultado de la selección */
export interface ReviewSelection<T> {
  /** El item elegido */
  item: T;
  /** Origen: 'nuevo' | 'repaso' | 'ancla' */
  source: 'nuevo' | 'repaso' | 'ancla';
  /** Si venía de SRS vencidos (para logging/métricas) */
  fromSrs: boolean;
}

/**
 * Selector unificado.
 *
 * @param pool - Todos los items disponibles en este nivel/mazo
 * @param vencidos - Items vencidos del SRS (ordenados: más atrasado primero)
 * @param config - Configuración de selección
 * @param rng - Generador de aleatorios inyectable (para tests)
 */
export function pickReview<T extends { id: string }>(
  pool: readonly T[],
  vencidos: readonly string[],
  config: ReviewSelectorConfig = {},
  rng: Rng = Math.random
): ReviewSelection<T> | null {
  if (pool.length === 0) return null;

  const {
    newRatio = 0.6,
    reviewFirst = false,
    reflectionMode = null,
    seenToday = new Set<string>(),
    level = 1,
    reviewFirstFromLevel = 10,
  } = config;

  // Filtrar vencidos que estén en el pool actual
  const vencidosEnPool = vencidos.filter(id => pool.some(p => p.id === id));
  const vencidosSet = new Set(vencidosEnPool);

  // Items "frescos": en pool, no vistos hoy, no vencidos
  const frescos = pool.filter(p =>
    !seenToday.has(p.id) && !vencidosSet.has(p.id)
  );
  const frescosSet = new Set(frescos.map(p => p.id));

  // Items de repaso SRS: en pool y vencidos (orden SRS)
  const repaso = vencidosEnPool
    .map(id => pool.find(p => p.id === id)!)
    .filter(Boolean);

  // Items de repaso no-vencidos: en pool, no frescos, no vencidos SRS
  const repasoNoVencidos = pool.filter(p =>
    !frescosSet.has(p.id) && !vencidosSet.has(p.id)
  );

  // ---- LÓGICA DE REFLEXIÓN (hanzi-numbers) ----
  if (reflectionMode) {
    switch (reflectionMode) {
      case 'ancla':
        // Ancla: repetir el último item (maneja el caller)
        return null;

      case 'repaso':
        // Repaso explícito: usar repaso (SRS o no-vencidos)
        if (repaso.length > 0) {
          return { item: repaso[0], source: 'repaso', fromSrs: true };
        }
        if (repasoNoVencidos.length > 0) {
          return {
            item: repasoNoVencidos[Math.floor(rng() * repasoNoVencidos.length)],
            source: 'repaso',
            fromSrs: false
          };
        }
        // Fallback a frescos
        if (frescos.length > 0) {
          return {
            item: frescos[Math.floor(rng() * frescos.length)],
            source: 'nuevo',
            fromSrs: false
          };
        }
        break;

      case 'nuevo':
        // Nuevo explícito: solo frescos
        if (frescos.length > 0) {
          return {
            item: frescos[Math.floor(rng() * frescos.length)],
            source: 'nuevo',
            fromSrs: false
          };
        }
        // Fallback a repaso
        if (repaso.length > 0) {
          return { item: repaso[0], source: 'repaso', fromSrs: true };
        }
        break;
    }
  }

  // ---- REVIEW FIRST (hanzi-sentences, hanzi-vocab N10+) ----
  // Solo aplica si NO hay reflectionMode (que tiene prioridad)
  if (reviewFirst && level >= reviewFirstFromLevel && vencidosEnPool.length > 0) {
    return { item: repaso[0], source: 'repaso', fromSrs: true };
  }

  // ---- LÓGICA ESTÁNDAR 60/40 (kanji-compose) ----
  const hayNuevos = frescos.length > 0;
  const hayRepaso = repaso.length > 0 || repasoNoVencidos.length > 0;

  // Si solo hay un tipo, usar ese
  if (!hayNuevos && hayRepaso) {
    const fromSrs = repaso.length > 0;
    const lista = repaso.length > 0 ? repaso : repasoNoVencidos;
    return {
      item: lista[Math.floor(rng() * lista.length)],
      source: 'repaso',
      fromSrs
    };
  }
  if (hayNuevos && !hayRepaso) {
    return {
      item: frescos[Math.floor(rng() * frescos.length)],
      source: 'nuevo',
      fromSrs: false
    };
  }

  // 60/40: decidir si toca nuevo o repaso
  const tocaNuevo = rng() < newRatio;

  if (tocaNuevo) {
    // Nuevo: preferir frescos
    if (frescos.length > 0) {
      return {
        item: frescos[Math.floor(rng() * frescos.length)],
        source: 'nuevo',
        fromSrs: false
      };
    }
    // Fallback: repaso
    if (repaso.length > 0) {
      return { item: repaso[0], source: 'repaso', fromSrs: true };
    }
    return {
      item: repasoNoVencidos[Math.floor(rng() * repasoNoVencidos.length)],
      source: 'repaso',
      fromSrs: false
    };
  } else {
    // Repaso: SRS vencidos mandan
    if (repaso.length > 0) {
      return { item: repaso[0], source: 'repaso', fromSrs: true };
    }
    if (repasoNoVencidos.length > 0) {
      return {
        item: repasoNoVencidos[Math.floor(rng() * repasoNoVencidos.length)],
        source: 'repaso',
        fromSrs: false
      };
    }
    // Fallback: nuevo
    if (frescos.length > 0) {
      return {
        item: frescos[Math.floor(rng() * frescos.length)],
        source: 'nuevo',
        fromSrs: false
      };
    }
  }

  // No debería llegar aquí, pero por seguridad
  return {
    item: pool[Math.floor(rng() * pool.length)],
    source: 'nuevo',
    fromSrs: false
  };
}

/**
 * Helper para hanzi-numbers: elige número según modo de reflexión.
 * Mantiene compatibilidad con `numeroPara` original.
 */
export function pickNumberForHanziNumbers(
  mode: 'nuevo' | 'repaso' | 'ancla' | null,
  range: [number, number],
  vencidos: readonly number[],
  seenToday: ReadonlySet<number>,
  lastNumber: number | null,
  rng: Rng = Math.random
): number | undefined {
  const [min, max] = range;
  const inRange = (n: number): boolean => Number.isInteger(n) && n >= min && n <= max;

  if (mode === 'repaso' && lastNumber !== null && inRange(lastNumber)) {
    return lastNumber;
  }

  if (mode === 'nuevo') {
    const frescos: number[] = [];
    for (let n = min; n <= max; n++) {
      if (!seenToday.has(n)) frescos.push(n);
    }
    if (frescos.length > 0) return frescos[Math.floor(rng() * frescos.length)];
  }

  // Fallback: vencidos en rango
  return vencidos.find(inRange);
}