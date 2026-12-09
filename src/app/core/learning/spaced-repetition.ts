import { Service, inject, signal, computed } from '@angular/core';
import { ProfileStateService } from '../services/profile-state';

export const JAPANESE_VOCAB_DECK = 'japanese-vocab';
/** Mazo de kanji-compose. El nombre es el fichero de los recuerdos de cada kanji. */
export const KANJI_COMPOSITION_DECK = 'kanji-composition';
/** 3.2 · Mazo de Números Hanzi: un recuerdo por número (1–99), no por nivel. */
export const HANZI_NUMBERS_DECK = 'hanzi-numbers';
/** Fase 4 · Mazo de vocabulario Hanzi (Colores, Animales, Naturaleza, Familia, Acciones, ¿Qué escuchaste?): un recuerdo por palabra. */
export const HANZI_VOCAB_DECK = 'hanzi-vocab';
/**
 * Fase 5 · Mazo de frases Hanzi: un recuerdo por **frase**, no por ficha.
 *
 * La frase es la unidad que se practica; las fichas sueltas no se programan. Un fallo
 * en 我在喝水 vuelve a poner la frase entera en la caja 1.
 */
export const HANZI_SENTENCE_DECK = 'hanzi-sentences';

const STORAGE_KEY = 'brainyLearning_srs';
const SCHEMA_VERSION = 2;

/**
 * Cuánto dura cada caja, en días.
 *
 * `[1, 2, 4, 7, 14]`: la curva clásica de Leitner. Es deliberadamente corta por arriba.
 * Con 13 kanji y niñas que juegan a ratos, un fallo vuelve a la caja 1, y el peor caso
 * posible de eso es "sale mañana": la consecuencia de equivocarse es que el kanji se
 * repita pronto, nunca que desaparezca.
 */
export const INTERVALOS: Readonly<Record<number, number>> = { 1: 1, 2: 2, 3: 4, 4: 7, 5: 14 };
export const CAJA_MAX = 5;

/** Facetas de práctica: cada una tiene su propia memoria SRS */
export type Facet = 'listen' | 'read' | 'produce' | 'write';
// listen: oír → elegir · read: ver → elegir · produce: componer/ordenar · write: trazar

/** Estado de aprendizaje de un ítem */
export type ItemState = 'new' | 'learning' | 'review';

/** Modelo de memoria v2 con facetas y métricas ricas */
export interface ItemMemoryV2 {
  box: number;            // 0..5 (0 = nunca visto)
  reps: number;           // aciertos solos acumulados
  lapses: number;         // veces que volvió a la caja 1
  helped: number;         // rondas con andamio
  introducedAt: number;   // timestamp de la primera presentación
  lastSeenAt: number;     // timestamp del último repaso
  dueDay: number;         // día local (epoch day), no ms
  lastResult: 'ok' | 'help' | 'fail';
  avgMs?: number;         // fluidez (media móvil simple)
  state: ItemState;       // new | learning | review
}

/** Clave compuesta para storage: `${profileId}:${deck}:${itemId}#${facet}` */
function makeKey(profileId: string, deck: string, itemId: string, facet: Facet): string {
  return `${profileId}:${deck}:${itemId}#${facet}`;
}

/** Parsea una clave de storage */
function parseKey(key: string): { profileId: string; deck: string; itemId: string; facet: Facet } | null {
  const parts = key.split(':');
  if (parts.length !== 3) return null;
  const [profileId, deck, rest] = parts;
  const [itemId, facet] = rest.split('#');
  if (!facet) return null;
  return { profileId, deck, itemId, facet: facet as Facet };
}

/** Convierte timestamp a día local (epoch day) */
function toLocalDay(ms: number): number {
  return Math.floor(ms / (24 * 60 * 60 * 1000));
}

/** Obtiene el día local actual */
function today(): number {
  return toLocalDay(Date.now());
}

/** Calcula el día de vencimiento con fuzz a partir de la caja 3 */
function computeDueDay(box: number, rng: () => number = Math.random, fuzzEnabled = true): number {
  const baseDays = INTERVALOS[box] ?? INTERVALOS[1]!;
  if (box < 3) return today() + baseDays;
  // Fuzz ±1 día a partir de la caja 3
  if (!fuzzEnabled) return today() + baseDays;
  const fuzz = rng() < 0.5 ? -1 : 1;
  return today() + baseDays + fuzz;
}

/** Política de fallo configurable */
type FailurePolicy = 'reset-to-1' | 'drop-2-from-4';

/** Configuración del SRS */
interface SrsConfig {
  failurePolicy: FailurePolicy;
  rng: () => number;
  fuzzEnabled: boolean;
}

/** Registro de cola de sesión (no persistido) */
interface SessionRequeueItem {
  deck: string;
  itemId: string;
  facet: Facet;
  round: number;  // ronda en la que debe reaparecer (3-5)
}

/** Stats por mazo */
export interface DeckStats {
  total: number;
  new: number;
  learning: number;
  review: number;
  mastered: number;      // caja 5
  leeches: number;       // ≥3 lapses
  avgBox: number;
  retentionRate: number; // reps / (reps + lapses)
}

/** Resultado de merge para sync */
export interface MergeResult {
  added: number;
  updated: number;
  conflicts: number;
}

@Service()
export class SpacedRepetition {
  private readonly profileState = inject(ProfileStateService);

  // Configuración inyectable (para tests)
  private readonly config: SrsConfig = {
    failurePolicy: 'reset-to-1',
    rng: Math.random,
    fuzzEnabled: true,
  };

  // Memoria principal (clave -> ItemMemoryV2)
  private readonly _memory = signal<Record<string, ItemMemoryV2>>(this.load());

  // Cola de reaparecer en sesión (no persistida)
  private readonly _sessionQueue = signal<SessionRequeueItem[]>([]);

  // Faceta por defecto por mazo (para migración v1 y compatibilidad)
  private readonly defaultFacetByDeck: Record<string, Facet> = {
    [KANJI_COMPOSITION_DECK]: 'produce',
    [HANZI_NUMBERS_DECK]: 'read',
    [HANZI_VOCAB_DECK]: 'read',
    [HANZI_SENTENCE_DECK]: 'read',
    [JAPANESE_VOCAB_DECK]: 'listen',
  };

  // ---- API Pública ----

  /** Faceta por defecto para un mazo */
  defaultFacet(deck: string): Facet {
    return this.defaultFacetByDeck[deck] ?? 'read';
  }

  /** Desactiva el fuzz para tests deterministas */
  disableFuzzForTesting(): void {
    this.config.fuzzEnabled = false;
  }

  /** Verifica si un ítem ha sido introducido en una faceta */
  isIntroduced(deck: string, itemId: string, facet?: Facet): boolean {
    const f = facet ?? this.defaultFacet(deck);
    const key = this.makeKey(deck, itemId, f);
    return key ? key in this._memory() : false;
  }

  /** Marca ítems como introducidos (estado 'learning', dueDay = mañana) */
  markIntroduced(deck: string, itemIds: string[], facet?: Facet): void {
    const f = facet ?? this.defaultFacet(deck);
    const now = Date.now();
    const tomorrowDay = today() + 1;
    this._memory.update(mem => {
      const next = { ...mem };
      for (const id of itemIds) {
        const key = this.makeKey(deck, id, f);
        if (key && !(key in next)) {
          next[key] = this.createInitialMemory(now, tomorrowDay, true);
        }
      }
      return next;
    });
    this.save();
  }

  /**
   * Registra un repaso y programa el siguiente.
   *
   * @param deck - Mazo del ítem
   * @param itemId - ID del ítem
   * @param resultado - { correct, ayuda?, ms?, facet? }
   *   - correct: true si acertó sin ayuda
   *   - ayuda: escalones de la escalera de ayuda (0 = sola)
   *   - ms: tiempo de respuesta en ms (opcional, para fluidez)
   *   - facet: faceta de práctica (por defecto la del mazo)
   *
   * Reglas:
   * - Acierto solo: sube una caja (máx 5), dueDay = hoy + intervalo (+fuzz desde caja 3)
   * - Acierto con ayuda: no sube de caja, dueDay = mañana, cuenta como 'helped'
   * - Fallo: vuelve a caja según política, dueDay = mañana, lapses++
   * - Nunca presentado: entra en caja 0, acierto solo → caja 1
   */
  review(deck: string, itemId: string, resultado: {
    correct: boolean;
    ayuda?: number;
    ms?: number;
    facet?: Facet;
  }): void {
    const f = resultado.facet ?? this.defaultFacet(deck);
    const key = this.makeKey(deck, itemId, f);
    if (!key) return;

    const ahora = Date.now();
    const hoyDay = today();
    const sola = (resultado.ayuda ?? 0) === 0;

    this._memory.update(mem => {
      const previa = mem[key] ?? this.createInitialMemory(ahora, hoyDay);
      let { box, reps, lapses, helped, avgMs } = previa;
      let lastResult: 'ok' | 'help' | 'fail';
      let newDueDay: number;
      let newState: ItemState;

      if (!resultado.correct) {
        // FALLO
        lastResult = 'fail';
        lapses++;
        if (this.config.failurePolicy === 'drop-2-from-4' && box >= 4) {
          box = Math.max(1, box - 2);
        } else {
          box = 1;
        }
        newDueDay = hoyDay + 1; // vuelve mañana
        newState = box === 1 ? 'learning' : 'review';
      } else if (sola) {
        // ACIERTO SOLO
        lastResult = 'ok';
        reps++;
        box = Math.min(box + 1, CAJA_MAX);
        newDueDay = computeDueDay(box, this.config.rng, this.config.fuzzEnabled);
        newState = box === 1 ? 'learning' : 'review';
      } else {
        // ACIERTO CON AYUDA
        lastResult = 'help';
        helped++;
        // No sube de caja, vuelve mañana
        newDueDay = hoyDay + 1;
        newState = box === 1 ? 'learning' : 'review';
      }

      // Fluidez: media móvil simple (alpha = 0.3)
      const newAvgMs = resultado.ms != null
        ? avgMs != null
          ? Math.round(0.7 * avgMs + 0.3 * resultado.ms)
          : resultado.ms
        : avgMs;

      // Encolar para reaparecer en sesión si falló (3-5 rondas)
      if (!resultado.correct) {
        const requeueRound = 3 + Math.floor(this.config.rng() * 3); // 3, 4, o 5
        this._sessionQueue.update(q => [...q, { deck, itemId, facet: f, round: requeueRound }]);
      }

      return {
        ...mem,
        [key]: {
          ...previa,
          box,
          reps,
          lapses,
          helped,
          lastSeenAt: ahora,
          dueDay: newDueDay,
          lastResult,
          avgMs: newAvgMs,
          state: newState,
        },
      };
    });
    this.save();
  }

  /** Obtiene el día de vencimiento (epoch day) o null si no hay registro */
  dueDay(deck: string, itemId: string, facet?: Facet): number | null {
    const f = facet ?? this.defaultFacet(deck);
    const key = this.makeKey(deck, itemId, f);
    return key ? this._memory()[key]?.dueDay ?? null : null;
  }

  /**
   * Ítems que vencen hoy o antes, ordenados por más atrasado primero.
   * Solo incluye ítems en estado 'learning' o 'review' (no 'new').
   * @param deck - Mazo a consultar
   * @param options - { limit?, facet? }
   */
  dueToday(deck: string, options: { limit?: number; facet?: Facet } = {}): string[] {
    const profileId = this.profileState.activeProfile()?.id;
    if (!profileId) return [];

    const f = options.facet ?? this.defaultFacet(deck);
    const prefix = `${profileId}:${deck}:`;
    const hoyDay = today();

    const items = Object.entries(this._memory())
      .filter(([k, m]) => {
        const parsed = parseKey(k);
        return parsed
          && parsed.profileId === profileId
          && parsed.deck === deck
          && parsed.facet === f
          && (m.state === 'learning' || m.state === 'review')
          && m.dueDay <= hoyDay;
      })
      .sort((a, b) => a[1].dueDay - b[1].dueDay || a[0].localeCompare(b[0]))
      .map(([k]) => {
        const parsed = parseKey(k);
        return parsed?.itemId ?? '';
      })
      .filter(Boolean);

    return options.limit ? items.slice(0, options.limit) : items;
  }

  /**
   * Ítems en cola de sesión que toca reaparecer en la ronda actual.
   * Se usa para el repaso intra-sesión (tipo rescue-mission).
   */
  getSessionRequeue(currentRound: number): { deck: string; itemId: string; facet: Facet }[] {
    return this._sessionQueue()
      .filter(item => item.round === currentRound)
      .map(({ deck, itemId, facet }) => ({ deck, itemId, facet }));
  }

  /** Avanza la ronda de la cola de sesión (llamar al terminar cada ronda) */
  advanceSessionRound(): void {
    // La cola se filtra en getSessionRequeue, no hace falta mutar aquí
  }

  /** Limpia la cola de sesión (al cambiar de juego/nivel) */
  clearSessionQueue(): void {
    this._sessionQueue.set([]);
  }

  /** Estadísticas del mazo para una faceta */
  stats(deck: string, facet?: Facet): DeckStats {
    const f = facet ?? this.defaultFacet(deck);
    const profileId = this.profileState.activeProfile()?.id;
    if (!profileId) return this.emptyStats();

    const prefix = `${profileId}:${deck}:`;
    const entries = Object.entries(this._memory())
      .filter(([k]) => {
        const parsed = parseKey(k);
        return parsed
          && parsed.profileId === profileId
          && parsed.deck === deck
          && parsed.facet === f;
      })
      .map(([, m]) => m);

    if (entries.length === 0) return this.emptyStats();

    let totalReps = 0;
    let totalLapses = 0;
    let sumBox = 0;
    let mastered = 0;
    let leeches = 0;
    let learning = 0;
    let review = 0;
    let newCount = 0;

    for (const m of entries) {
      totalReps += m.reps;
      totalLapses += m.lapses;
      sumBox += m.box;
      if (m.box === CAJA_MAX) mastered++;
      if (m.lapses >= 3) leeches++;
      if (m.state === 'new') newCount++;
      else if (m.state === 'learning') learning++;
      else review++;
    }

    const total = entries.length;
    const retentionRate = totalReps + totalLapses > 0
      ? totalReps / (totalReps + totalLapses)
      : 1;

    return {
      total,
      new: newCount,
      learning,
      review,
      mastered,
      leeches,
      avgBox: sumBox / total,
      retentionRate,
    };
  }

  /** Ítems "leeches" (≥3 lapses) - las que cuestan */
  leeches(deck: string, facet?: Facet, limit = 20): string[] {
    const f = facet ?? this.defaultFacet(deck);
    const profileId = this.profileState.activeProfile()?.id;
    if (!profileId) return [];

    const prefix = `${profileId}:${deck}:`;
    return Object.entries(this._memory())
      .filter(([k, m]) => {
        const parsed = parseKey(k);
        return parsed
          && parsed.profileId === profileId
          && parsed.deck === deck
          && parsed.facet === f
          && m.lapses >= 3;
      })
      .sort((a, b) => b[1].lapses - a[1].lapses || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([k]) => {
        const parsed = parseKey(k);
        return parsed?.itemId ?? '';
      })
      .filter(Boolean);
  }

  /** Ítems dominados (caja 5) */
  mastered(deck: string, facet?: Facet): string[] {
    const f = facet ?? this.defaultFacet(deck);
    const profileId = this.profileState.activeProfile()?.id;
    if (!profileId) return [];

    const prefix = `${profileId}:${deck}:`;
    return Object.entries(this._memory())
      .filter(([k, m]) => {
        const parsed = parseKey(k);
        return parsed
          && parsed.profileId === profileId
          && parsed.deck === deck
          && parsed.facet === f
          && m.box === CAJA_MAX;
      })
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k]) => {
        const parsed = parseKey(k);
        return parsed?.itemId ?? '';
      })
      .filter(Boolean);
  }

  /** Exporta la memoria de un perfil para sync */
  exportProfile(profileId: string): Record<string, ItemMemoryV2> {
    const result: Record<string, ItemMemoryV2> = {};
    for (const [key, mem] of Object.entries(this._memory())) {
      const parsed = parseKey(key);
      if (parsed && parsed.profileId === profileId) {
        result[key] = mem;
      }
    }
    return result;
  }

  /**
   * Merge puro para sincronización: por clave gana la entrada con mayor lastSeenAt.
   * No muta el estado actual; devuelve el resultado del merge.
   */
  merge(remote: Record<string, ItemMemoryV2>): MergeResult {
    let added = 0;
    let updated = 0;
    let conflicts = 0;

    this._memory.update(local => {
      const next = { ...local };
      for (const [key, remoteMem] of Object.entries(remote)) {
        const localMem = next[key];
        if (!localMem) {
          next[key] = remoteMem;
          added++;
        } else if (remoteMem.lastSeenAt > localMem.lastSeenAt) {
          next[key] = remoteMem;
          updated++;
          conflicts++;
        } else if (remoteMem.lastSeenAt < localMem.lastSeenAt) {
          conflicts++;
        }
        // Si son iguales, no cuenta como conflicto
      }
      return next;
    });
    this.save();
    return { added, updated, conflicts };
  }

  // ---- Compatibilidad v1 (API anterior) ----

  /** @deprecated Usa dueDay() o dueToday() */
  dueAt(deck: string, itemId: string): number | null {
    const day = this.dueDay(deck, itemId);
    return day != null ? day * 24 * 60 * 60 * 1000 : null;
  }

  /** @deprecated Usa dueToday() */
  due(deck: string, ahora = Date.now()): string[] {
    // Para compatibilidad, usamos la faceta por defecto y convertimos día a ms
    const items = this.dueToday(deck);
    // Filtrar por timestamp para mantener comportamiento similar
    const ahoraDay = toLocalDay(ahora);
    return items.filter(id => {
      const day = this.dueDay(deck, id);
      return day != null && day <= ahoraDay;
    });
  }

  /** @deprecated Usa markIntroduced() con faceta explícita */
  markIntroducedLegacy(deck: string, itemIds: string[]): void {
    this.markIntroduced(deck, itemIds);
  }

  /** @deprecated Usa review() con faceta explícita */
  reviewLegacy(deck: string, itemId: string, resultado: { correct: boolean; ayuda?: number }): void {
    this.review(deck, itemId, { ...resultado, facet: this.defaultFacet(deck) });
  }

  /** @deprecated Usa isIntroduced() con faceta explícita */
  isIntroducedLegacy(deck: string, itemId: string): boolean {
    return this.isIntroduced(deck, itemId);
  }

  /** @deprecated Usa stats().learning + stats().review */
  pickIntroBatch<T extends { id: string; category: string }>(items: T[], size: number): T[] {
    const groups: T[][] = [];
    const index = new Map<string, T[]>();
    for (const item of items) {
      let group = index.get(item.category);
      if (!group) { group = []; index.set(item.category, group); groups.push(group); }
      group.push(item);
    }
    const batch: T[] = [];
    while (batch.length < size && groups.some(g => g.length > 0)) {
      for (const group of groups) {
        const next = group.shift();
        if (next && batch.length < size) batch.push(next);
      }
    }
    return batch;
  }

  /** @deprecated Solo para compatibilidad con listening-game */
  seedFromAttempts(deck: string, attempts: { profileId: string; contentId: string }[]): void {
    const profileId = this.profileState.activeProfile()?.id;
    if (!profileId) return;
    const prefix = `${profileId}:${deck}:`;
    if (Object.keys(this._memory()).some(k => k.startsWith(prefix))) return;
    const ids = [...new Set(attempts.filter(a => a.profileId === profileId).map(a => a.contentId))];
    if (ids.length) this.markIntroduced(deck, ids);
  }

  // ---- Internos ----

  private makeKey(deck: string, itemId: string, facet: Facet): string | null {
    const profile = this.profileState.activeProfile();
    return profile ? makeKey(profile.id, deck, itemId, facet) : null;
  }

  private createInitialMemory(introducedAt: number, dueDay: number, isIntroduced = false): ItemMemoryV2 {
    return {
      box: isIntroduced ? 1 : 0,
      reps: 0,
      lapses: 0,
      helped: 0,
      introducedAt,
      lastSeenAt: introducedAt,
      dueDay,
      lastResult: 'fail',
      state: isIntroduced ? 'learning' : 'new',
    };
  }

  private emptyStats(): DeckStats {
    return {
      total: 0,
      new: 0,
      learning: 0,
      review: 0,
      mastered: 0,
      leeches: 0,
      avgBox: 0,
      retentionRate: 1,
    };
  }

  private load(): Record<string, ItemMemoryV2> {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};

      const parsed = JSON.parse(raw);
      // Migración v1 → v2
      if (!parsed._schemaVersion || parsed._schemaVersion < SCHEMA_VERSION) {
        return this.migrateV1toV2(parsed);
      }
      // Eliminar campo de versión del objeto guardado
      const { _schemaVersion, ...mem } = parsed;
      return mem;
    } catch {
      return {};
    }
  }

  private migrateV1toV2(v1Data: Record<string, unknown>): Record<string, ItemMemoryV2> {
    const result: Record<string, ItemMemoryV2> = {};
    const now = Date.now();
    const todayDay = today();

    for (const [key, value] of Object.entries(v1Data)) {
      if (key === '_schemaVersion') continue;

      // Intentar parsear como clave v2 (con faceta)
      let parsed = parseKey(key);
      let facet: Facet;
      let itemId: string;
      let deck: string;
      let profileId: string;

      if (parsed) {
        // Formato v2: profileId:deck:itemId#facet
        profileId = parsed.profileId;
        deck = parsed.deck;
        itemId = parsed.itemId;
        facet = parsed.facet;
      } else {
        // Formato v1: profileId:deck:itemId (sin faceta)
        const parts = key.split(':');
        if (parts.length !== 3) continue;
        [profileId, deck, itemId] = parts;
        facet = this.defaultFacetByDeck[deck] ?? 'read';
      }

      const defaultFacet = this.defaultFacetByDeck[deck] ?? 'read';

      // Solo migrar si la faceta coincide con la por defecto del mazo
      // (las otras facetas no existían en v1)
      if (facet !== defaultFacet) continue;

      const v1 = value as { box: number; introducedAt: number; lastSeenAt: number; dueAt: number };
      const box = v1.box ?? 1;
      const dueDay = toLocalDay(v1.dueAt ?? now);
      const state: ItemState = box === 0 ? 'new' : box === 1 ? 'learning' : 'review';

      // Construir clave v2 directamente (sin usar makeKey que depende del perfil activo)
      const newKey = `${profileId}:${deck}:${itemId}#${facet}`;

      result[newKey] = {
        box: Math.min(box, CAJA_MAX),
        reps: box > 1 ? box - 1 : 0, // aproximación
        lapses: 0,
        helped: 0,
        introducedAt: v1.introducedAt ?? now,
        lastSeenAt: v1.lastSeenAt ?? now,
        dueDay,
        lastResult: box > 1 ? 'ok' : 'fail',
        state,
      };
    }

    return result;
  }

  private save(): void {
    try {
      const data = { _schemaVersion: SCHEMA_VERSION, ...this._memory() };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      console.warn('[SRS] Error guardando:', e);
    }
  }
}