import { TestBed } from '@angular/core/testing';
import { ProfileStateService } from '../services/profile-state';
import { clearMemoryStorage, installMemoryStorage } from '../testing/memory-storage';
import { CAJA_MAX, INTERVALOS, SpacedRepetition, Facet } from './spaced-repetition';

/**
 * Tests para SpacedRepetition v2.
 * Mantiene la compatibilidad con los tests originales mientras prueba la nueva API.
 */
describe('SpacedRepetition v2', () => {
  const DECK = 'kanji-composition';
  const DEFAULT_FACET: Facet = 'produce';
  let srs: SpacedRepetition;
  let perfilId: string;

  class PerfilStub {
    activeProfile = () => ({
      id: perfilId,
      name: perfilId,
      age: 6,
      avatar: '🌸',
      preferredTheme: 'sakura' as const,
      createdAt: '',
      stickers: [],
      progress: {} as never,
    });
  }

  function montar(conPerfil = true, customRng?: () => number): SpacedRepetition {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ProfileStateService,
          useValue: conPerfil
            ? new PerfilStub()
            : { activeProfile: () => null },
        },
      ],
    });
    const service = TestBed.inject(SpacedRepetition);
    if (customRng) {
      // @ts-expect-error - acceso a propiedad privada para testing
      service.config.rng = customRng;
    }
    return service;
  }

  function hoy(fecha: string): number {
    const t = new Date(fecha).getTime();
    vi.setSystemTime(t);
    return t;
  }

  const enDias = (desdeDay: number, deck: string, id: string, facet?: Facet) => {
    const dueDay = srs.dueDay(deck, id, facet);
    return dueDay != null ? dueDay - desdeDay : NaN;
  };

  beforeEach(() => {
    installMemoryStorage();
    clearMemoryStorage();
    vi.useFakeTimers();
    hoy('2026-03-01T09:00:00Z');
    perfilId = 'ana';
  });

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('se monta con un perfil activo', () => {
    expect(montar()).toBeTruthy();
  });

  it('se monta aunque no haya perfil, y no se le cae encima', () => {
    srs = montar(false);
    expect(srs.dueToday(DECK)).toEqual([]);
    expect(srs.dueDay(DECK, 'mori')).toBeNull();
  });

  // ============================================
  // REVISAR · SUBE LA CAJA, REPROGRAMA
  // ============================================

  it('un acierto solo sube de caja y aleja el próximo repaso', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori']);
    const hoyDay = Math.floor(Date.now() / (24 * 60 * 60 * 1000));

    srs.review(DECK, 'mori', { correct: true, facet: DEFAULT_FACET });

    // Presentado hoy en caja 1; un acierto lo deja en la 2 → vence en 2 días.
    expect(enDias(hoyDay, DECK, 'mori', DEFAULT_FACET)).toBe(INTERVALOS[2]);
    expect(srs.dueToday(DECK, { facet: DEFAULT_FACET }), 'hoy no toca todavía').toEqual([]);
  });

  it('la caja se queda en el tope, sin acelerar el olvido', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori']);
    for (let i = 0; i < 8; i++) srs.review(DECK, 'mori', { correct: true, facet: DEFAULT_FACET });
    const hoyDay = Math.floor(Date.now() / (24 * 60 * 60 * 1000));

    // Ocho aciertos seguidos no pueden acabar en "sale cada 14 días".
    expect(enDias(hoyDay, DECK, 'mori', DEFAULT_FACET)).toBe(INTERVALOS[CAJA_MAX]);

    // Avanzar 4 días (caja 3)
    vi.setSystemTime(new Date('2026-03-05T09:00:00Z').getTime());
    expect(srs.dueToday(DECK, { facet: DEFAULT_FACET }), 'a los 4 días sigue sin tocar').toEqual([]);

    // Avanzar 14 días totales (caja 5)
    vi.setSystemTime(new Date('2026-03-15T09:00:00Z').getTime());
    expect(srs.dueToday(DECK, { facet: DEFAULT_FACET }), 'a los 14 sí sale').toEqual(['mori']);
  });

  it('un fallo vuelve a la caja 1, y eso es mañana', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori']);
    for (let i = 0; i < 3; i++) srs.review(DECK, 'mori', { correct: true, facet: DEFAULT_FACET });
    const hoyDay = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
    // Tras 3 aciertos: caja 1→2→3→4
    expect(enDias(hoyDay, DECK, 'mori', DEFAULT_FACET), 'estaba en la caja 4').toBe(INTERVALOS[4]);

    srs.review(DECK, 'mori', { correct: false, facet: DEFAULT_FACET });

    // La consecuencia de equivocarse es que salga pronto. Nunca que desaparezca.
    expect(enDias(hoyDay, DECK, 'mori', DEFAULT_FACET)).toBe(INTERVALOS[1]);
  });

  it('un acierto con ayuda no sube de caja, pero vuelve mañana', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori']);
    for (let i = 0; i < 2; i++) srs.review(DECK, 'mori', { correct: true, facet: DEFAULT_FACET });
    const hoyDay = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
    // Tras 2 aciertos: caja 1→2→3
    expect(enDias(hoyDay, DECK, 'mori', DEFAULT_FACET), 'estaba en la caja 3').toBe(INTERVALOS[3]);

    // Lo terminó, pero con la escalera subida hasta el final.
    srs.review(DECK, 'mori', { correct: true, ayuda: 3, facet: DEFAULT_FACET });

    // La caja no sube: lo que importa es recordar sin andamio.
    expect(enDias(hoyDay, DECK, 'mori', DEFAULT_FACET), 'vuelve mañana').toBe(INTERVALOS[1]);

    // Y un acierto limpio después sí la sube.
    srs.review(DECK, 'mori', { correct: true, facet: DEFAULT_FACET });
    expect(enDias(hoyDay, DECK, 'mori', DEFAULT_FACET)).toBe(INTERVALOS[4]);
  });

  it('registra un kanji que nadie había presentado, sin romperse', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.review(DECK, 'kyuu', { correct: true, facet: DEFAULT_FACET });

    // Caja 0 (nunca visto) + acierto = caja 1, que es "se ha visto una vez".
    const hoyDay = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
    expect(enDias(hoyDay, DECK, 'kyuu', DEFAULT_FACET)).toBe(INTERVALOS[1]);
    expect(srs.isIntroduced(DECK, 'kyuu', DEFAULT_FACET), 'ya cuenta como presentado').toBe(true);
  });

  // ============================================
  // DUE TODAY · QUIÉN TOCA REPASAR, Y EN QUÉ ORDEN
  // ============================================

  it('devuelve solo los que vencieron, el más atrasado primero', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['hon', 'mori', 'hoshi']);

    hoy('2026-03-01T09:00:00Z');
    srs.review(DECK, 'hon', { correct: false, facet: DEFAULT_FACET });    // caja 1 → vence el 2
    hoy('2026-03-02T09:00:00Z');
    srs.review(DECK, 'mori', { correct: false, facet: DEFAULT_FACET });   // caja 1 → vence el 3
    srs.review(DECK, 'hoshi', { correct: true, facet: DEFAULT_FACET });   // caja 2 → vence el 4

    hoy('2026-03-03T08:00:00Z');
    // hon (dueDay=2) y mori (dueDay=3) vencen hoy (day 3)
    expect(srs.dueToday(DECK, { facet: DEFAULT_FACET }), 'hon y mori vencen').toEqual(['hon', 'mori']);

    vi.advanceTimersByTime(3 * 60 * 60 * 1000);     // 3 de marzo, 11:00
    expect(srs.dueToday(DECK, { facet: DEFAULT_FACET })).toEqual(['hon', 'mori']);
    expect(srs.dueToday(DECK, { facet: DEFAULT_FACET }), 'hoshi vence el 4').not.toContain('hoshi');
  });

  it('el orden es por vencimiento; mismo día desempata por clave (alfabético)', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    // Ambos fallan → caja 1 → dueDay = mañana
    srs.review(DECK, 'mori', { correct: false, facet: DEFAULT_FACET });    // vence mañana
    vi.advanceTimersByTime(6 * 60 * 60 * 1000);
    srs.review(DECK, 'hon', { correct: false, facet: DEFAULT_FACET });     // también mañana

    vi.advanceTimersByTime(2 * 24 * 60 * 60 * 1000);
    // Ambos tienen dueDay = mañana. Desempate alfabético: 'hon' < 'mori'
    expect(srs.dueToday(DECK, { facet: DEFAULT_FACET })).toEqual(['hon', 'mori']);
  });

  it('no mezcla los kanjis de otra perfil', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.review(DECK, 'mori', { correct: true, facet: DEFAULT_FACET });

    // Lucía entra a jugar, con su propio registro en el mismo mazo.
    perfilId = 'lucia';
    srs = montar();
    srs.disableFuzzForTesting();
    srs.review(DECK, 'hon', { correct: true, facet: DEFAULT_FACET });

    vi.advanceTimersByTime(2 * 24 * 60 * 60 * 1000);

    perfilId = 'ana';
    srs = montar();
    srs.disableFuzzForTesting();
    expect(srs.dueToday(DECK, { facet: DEFAULT_FACET }), 'a Ana solo le toca mori').toEqual(['mori']);

    perfilId = 'lucia';
    srs = montar();
    srs.disableFuzzForTesting();
    expect(srs.dueToday(DECK, { facet: DEFAULT_FACET }), 'a Lucía solo le toca hon').toEqual(['hon']);
  });

  // ============================================
  // NUEVA API v2: FACETAS, STATS, LEECHES, MASTERED
  // ============================================

  it('mantiene memorias separadas por faceta', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori'], 'read');
    srs.markIntroduced(DECK, ['mori'], 'produce');

    // Repaso en 'read'
    srs.review(DECK, 'mori', { correct: true, facet: 'read' });
    // Repaso en 'produce' - fallo
    srs.review(DECK, 'mori', { correct: false, facet: 'produce' });

    const hoyDay = Math.floor(Date.now() / (24 * 60 * 60 * 1000));

    // En 'read' subió a caja 2
    expect(enDias(hoyDay, DECK, 'mori', 'read')).toBe(INTERVALOS[2]);
    // En 'produce' volvió a caja 1
    expect(enDias(hoyDay, DECK, 'mori', 'produce')).toBe(INTERVALOS[1]);

    // dueToday por faceta
    vi.advanceTimersByTime(2 * 24 * 60 * 60 * 1000);
    expect(srs.dueToday(DECK, { facet: 'read' })).toEqual(['mori']);
    expect(srs.dueToday(DECK, { facet: 'produce' })).toEqual(['mori']); // vuelve mañana
  });

  it('stats() devuelve contadores correctos', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['a', 'b', 'c', 'd', 'e'], DEFAULT_FACET);

    // a, b: aciertos → review
    srs.review(DECK, 'a', { correct: true, facet: DEFAULT_FACET });
    srs.review(DECK, 'b', { correct: true, facet: DEFAULT_FACET });
    // c: fallo → learning
    srs.review(DECK, 'c', { correct: false, facet: DEFAULT_FACET });
    // d, e: sin repasar → learning (fueron introducidos)

    const st = srs.stats(DECK, DEFAULT_FACET);
    expect(st.total).toBe(5);
    expect(st.new).toBe(0);        // markIntroduced pone en 'learning', no 'new'
    expect(st.learning).toBe(3);   // c (fallo) + d, e (sin repasar)
    expect(st.review).toBe(2);     // a, b
    expect(st.mastered).toBe(0);
    expect(st.leeches).toBe(0);
  });

  it('leeches() detecta ítems con ≥3 lapses', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['facil', 'dificil'], DEFAULT_FACET);

    // 'dificil' falla 3 veces
    for (let i = 0; i < 3; i++) {
      srs.review(DECK, 'dificil', { correct: false, facet: DEFAULT_FACET });
    }
    // 'facil' acierta
    srs.review(DECK, 'facil', { correct: true, facet: DEFAULT_FACET });

    expect(srs.leeches(DECK, DEFAULT_FACET)).toEqual(['dificil']);
    expect(srs.leeches(DECK, DEFAULT_FACET, 1)).toEqual(['dificil']);
  });

  it('mastered() devuelve ítems en caja 5', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori', 'hon'], DEFAULT_FACET);

    // Subir 'mori' a caja 5 (empezando en caja 1, necesita 4 aciertos más)
    for (let i = 0; i < 4; i++) {
      srs.review(DECK, 'mori', { correct: true, facet: DEFAULT_FACET });
    }
    // 'hon' solo caja 2
    srs.review(DECK, 'hon', { correct: true, facet: DEFAULT_FACET });

    expect(srs.mastered(DECK, DEFAULT_FACET)).toEqual(['mori']);
  });

  // ============================================
  // MIGRACIÓN v1 → v2
  // ============================================

  it('migra datos v1 al cargar', () => {
    // Simular storage v1 (formato real: sin faceta en la clave)
    const v1Data = {
      'ana:kanji-composition:mori': {
        box: 3,
        introducedAt: new Date('2026-02-01').getTime(),
        lastSeenAt: new Date('2026-02-15').getTime(),
        dueAt: new Date('2026-03-01').getTime(),
      },
      'ana:kanji-composition:hon': {
        box: 1,
        introducedAt: new Date('2026-02-20').getTime(),
        lastSeenAt: new Date('2026-02-25').getTime(),
        dueAt: new Date('2026-03-02').getTime(),
      },
    };
    localStorage.setItem('brainyLearning_srs', JSON.stringify(v1Data));

    srs = montar();
    srs.disableFuzzForTesting();

    // Debe haber migrado a v2 con faceta 'produce' (default del mazo)
    expect(srs.isIntroduced(DECK, 'mori', 'produce')).toBe(true);
    expect(srs.isIntroduced(DECK, 'hon', 'produce')).toBe(true);

    // dueDay debe ser día local
    const hoyDay = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
    expect(srs.dueDay(DECK, 'mori', 'produce')).toBeLessThanOrEqual(hoyDay + 1);
  });

  // ============================================
  // SYNC: exportProfile + merge
  // ============================================

  it('exportProfile exporta solo el perfil activo', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori'], DEFAULT_FACET);
    srs.review(DECK, 'mori', { correct: true, facet: DEFAULT_FACET });

    // Cambiar perfil
    perfilId = 'lucia';
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['hon'], DEFAULT_FACET);

    // Exportar perfil 'ana'
    perfilId = 'ana';
    srs = montar();
    srs.disableFuzzForTesting();
    const exported = srs.exportProfile('ana');

    expect(Object.keys(exported).length).toBeGreaterThan(0);
    for (const key of Object.keys(exported)) {
      expect(key.startsWith('ana:')).toBe(true);
    }
  });

  it('merge() gana la entrada con mayor lastSeenAt', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori'], DEFAULT_FACET);
    srs.review(DECK, 'mori', { correct: true, facet: DEFAULT_FACET });

    const exported = srs.exportProfile('ana');

    // Simular otro dispositivo con versión más antigua
    const older = { ...exported };
    for (const key of Object.keys(older)) {
      older[key] = { ...older[key], lastSeenAt: older[key].lastSeenAt - 100000 };
    }

    // Merge: debe mantener la local (más nueva)
    const result = srs.merge(older);
    expect(result.updated).toBe(0);
    expect(result.conflicts).toBeGreaterThan(0);

    // Ahora merge con versión más nueva
    const newer = { ...exported };
    for (const key of Object.keys(newer)) {
      newer[key] = { ...newer[key], lastSeenAt: newer[key].lastSeenAt + 100000, box: 5 };
    }
    const result2 = srs.merge(newer);
    expect(result2.updated).toBeGreaterThan(0);
  });

  // ============================================
  // COMPATIBILIDAD: API v1 (deprecated)
  // ============================================

  it('dueAt() (deprecated) convierte dueDay a ms', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori'], DEFAULT_FACET);
    srs.review(DECK, 'mori', { correct: true, facet: DEFAULT_FACET });

    const dueAt = srs.dueAt(DECK, 'mori');
    const dueDay = srs.dueDay(DECK, 'mori', DEFAULT_FACET);
    expect(dueAt).toBe(dueDay! * 24 * 60 * 60 * 1000);
  });

  it('due() (deprecated) usa faceta por defecto', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori'], DEFAULT_FACET);
    srs.review(DECK, 'mori', { correct: false, facet: DEFAULT_FACET });

    vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    expect(srs.due(DECK)).toEqual(['mori']);
  });

  it('review() (deprecated) usa faceta por defecto del mazo', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.review(DECK, 'kyuu', { correct: true }); // sin facet

    const hoyDay = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
    expect(enDias(hoyDay, DECK, 'kyuu', DEFAULT_FACET)).toBe(INTERVALOS[1]);
  });

  it('isIntroduced() (deprecated) usa faceta por defecto', () => {
    srs = montar();
    srs.disableFuzzForTesting();
    srs.markIntroduced(DECK, ['mori'], DEFAULT_FACET);
    expect(srs.isIntroduced(DECK, 'mori')).toBe(true);
  });
});