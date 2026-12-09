import { Component, OnDestroy, OnInit, computed, inject, output, signal } from '@angular/core';
import confetti from 'canvas-confetti';
import { ProfileStateService } from '@core/services/profile-state';
import { GameAudioService } from '@core/games/game-audio.service';
import { Narrator } from '@core/games/narrator.service';
import { esNumeroClip, numeroClip } from './hanzi-narration';
import {
  HANZIS_APRENDER,
  LOTES_APRENDER,
  barajar,
  hanziDe,
  opcionesTest,
} from './hanzi-numbers-aprender-data';

type Fase = 'tarjeta' | 'test' | 'lote-listo' | 'todo-listo';

/** Cuánto se queda la opción correcta en verde antes de pasar a la siguiente. */
const ESPERA_ACIERTO_MS = 1100;

/**
 * 4 años · Carrusel de hanzis + mini-test.
 *
 * No es un juego de niveles: es una lección corta. Primero se ven 3–4 hanzis con su audio
 * (chino y español), después un test de reconocimiento, y solo si cada uno se acierta al
 * primer toque se da el grupo por dominado. Si no, se vuelven a ver y se repite el test.
 *
 * El progreso se guarda por perfil para que la lección continúe donde se quedó.
 */
@Component({
  selector: 'hanzi-numbers-aprender',
  templateUrl: './hanzi-numbers-aprender.html',
  styleUrl: './hanzi-numbers-aprender.scss',
})
export class HanziNumbersAprender implements OnInit, OnDestroy {
  private readonly profileState = inject(ProfileStateService);
  private readonly narrator = inject(Narrator);
  private readonly audio = inject(GameAudioService);

  /** Volver al menú la decide el juego que hospeda la lección. */
  readonly salir = output<void>();

  readonly HANZIS = HANZIS_APRENDER;
  readonly hanziDe = hanziDe;

  readonly fase = signal<Fase>('tarjeta');
  /** Grupo que se está trabajando (índice en `LOTES_APRENDER`). */
  readonly loteIndex = signal(0);
  /** Los números del grupo completo, para celebrarlo entero aunque se repita solo uno. */
  readonly grupo = signal<readonly number[]>([]);
  /** Números del grupo que todavía no están dominados; son los que se enseñan y se prueban. */
  readonly tarjetas = signal<readonly number[]>([]);
  readonly tarjetaIndex = signal(0);
  readonly testCola = signal<readonly number[]>([]);
  readonly testIndex = signal(0);
  readonly opciones = signal<readonly number[]>([]);
  readonly descartadas = signal<ReadonlySet<number>>(new Set());
  /** La opción correcta ya tocada, para el pulso verde antes de avanzar. */
  readonly correcta = signal<number | null>(null);
  /** Hanzis dominados (persistidos). */
  readonly mastered = signal<ReadonlySet<number>>(new Set());
  /** El grupo que acaba de completarse, para celebrarlo. */
  readonly logro = signal<readonly number[]>([]);

  readonly tarjetaActual = computed(() => this.tarjetas()[this.tarjetaIndex()] ?? null);
  readonly preguntaActual = computed(() => this.testCola()[this.testIndex()] ?? null);
  readonly esUltimaTarjeta = computed(
    () => this.tarjetaIndex() >= this.tarjetas().length - 1,
  );
  readonly dominados = computed(() => this.mastered().size);

  /** Aciertos al primer toque del test en curso. */
  private readonly primerIntentoOk = new Set<number>();
  /** ¿Hubo un toque equivocado en la pregunta actual? */
  private erroresPregunta = false;
  /** Cuando es `true`, al terminar el test se vuelve a la pantalla final (repaso). */
  private repaso = false;

  private destroyed = false;
  private readonly timers = new Set<number>();
  private readonly storageKey = `brainyLearning_hanziNumbersAprender:${
    this.profileState.activeProfile()?.id ?? 'anon'
  }`;

  ngOnInit(): void {
    this.mastered.set(this.leerMastered());
    if (this.mastered().size >= HANZIS_APRENDER.length) {
      this.fase.set('todo-listo');
      return;
    }
    const idx = this.primerLotePendiente();
    if (idx === null) {
      this.fase.set('todo-listo');
      return;
    }
    this.iniciarLote(idx);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.clearTimers();
    this.narrator.cancel();
    try {
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    } catch {
      /* sin voz */
    }
  }

  // ============================================
  // TARJETAS
  // ============================================

  /** Repite el audio de la tarjeta actual (chino y después español). */
  repetirTarjeta(): void {
    this.narrarTarjeta();
  }

  /** Avanza a la siguiente tarjeta o, si era la última, empieza el test. */
  siguienteTarjeta(): void {
    if (this.fase() !== 'tarjeta') return;
    this.narrator.cancel();
    if (this.tarjetaIndex() < this.tarjetas().length - 1) {
      this.tarjetaIndex.update(i => i + 1);
      this.narrarTarjeta();
      return;
    }
    this.iniciarTest();
  }

  // ============================================
  // MINI-TEST
  // ============================================

  /** Toca un número. El error se atenúa sin veredicto; el acierto cierra la pregunta. */
  elegir(opcion: number): void {
    if (this.fase() !== 'test' || this.correcta() !== null) return;
    const objetivo = this.preguntaActual();
    if (objetivo === null) return;

    if (opcion !== objetivo) {
      this.erroresPregunta = true;
      this.descartadas.update(actual => new Set(actual).add(opcion));
      return;
    }

    if (!this.erroresPregunta) this.primerIntentoOk.add(objetivo);
    this.correcta.set(objetivo);
    // Recompensa sonora: el número que acaba de reconocer, en chino.
    void this.narrator.say(numeroClip(objetivo));
    this.later(() => this.siguientePregunta(), ESPERA_ACIERTO_MS);
  }

  // ============================================
  // GRUPOS
  // ============================================

  /** Terminado el grupo, pasa al siguiente pendiente o a la pantalla final. */
  siguienteLote(): void {
    const idx = this.primerLotePendiente(this.loteIndex() + 1);
    if (idx === null) {
      this.fase.set('todo-listo');
      return;
    }
    this.iniciarLote(idx);
  }

  /** Repaso completo de los 0–9, sin tocar lo ya dominado. */
  repasarTodo(): void {
    this.repaso = true;
    this.loteIndex.set(-1);
    this.logro.set([]);
    const todos = HANZIS_APRENDER.map(h => h.numero);
    this.grupo.set(todos);
    this.tarjetas.set(todos);
    this.tarjetaIndex.set(0);
    this.fase.set('tarjeta');
    this.narrarTarjeta();
  }

  goBack(): void {
    this.narrator.cancel();
    this.salir.emit();
  }

  // ============================================
  // INTERNO
  // ============================================

  private iniciarLote(indice: number): void {
    this.repaso = false;
    this.loteIndex.set(indice);
    this.logro.set([]);
    const lote = [...(LOTES_APRENDER[indice] ?? [])];
    this.grupo.set(lote);
    const pendientes = lote.filter(n => !this.mastered().has(n));
    this.prepararTarjetas(pendientes);
  }

  private prepararTarjetas(numeros: readonly number[]): void {
    if (!numeros.length) {
      // Todo el grupo ya estaba dominado: busca el siguiente.
      const idx = this.primerLotePendiente(this.loteIndex() + 1);
      if (idx === null) this.fase.set('todo-listo');
      else this.iniciarLote(idx);
      return;
    }
    this.tarjetas.set(numeros);
    this.tarjetaIndex.set(0);
    this.fase.set('tarjeta');
    this.narrarTarjeta();
  }

  private narrarTarjeta(): void {
    const n = this.tarjetaActual();
    if (n === null) return;
    // Primero forma + sonido chino; después el significado en español.
    void this.narrator.say([numeroClip(n), esNumeroClip(n)]);
  }

  private iniciarTest(): void {
    const cola = barajar(this.tarjetas());
    this.testCola.set(cola);
    this.testIndex.set(0);
    this.primerIntentoOk.clear();
    this.erroresPregunta = false;
    this.fase.set('test');
    this.mostrarPregunta();
  }

  private mostrarPregunta(): void {
    const n = this.preguntaActual();
    if (n === null) {
      this.cerrarTest();
      return;
    }
    this.erroresPregunta = false;
    this.correcta.set(null);
    this.descartadas.set(new Set());
    // Solo números que ya vio: lo dominado + el grupo actual.
    const permitidos = [...new Set([...this.mastered(), ...this.tarjetas()])];
    this.opciones.set(opcionesTest(n, permitidos));
  }

  private siguientePregunta(): void {
    this.correcta.set(null);
    if (this.testIndex() < this.testCola().length - 1) {
      this.testIndex.update(i => i + 1);
      this.mostrarPregunta();
      return;
    }
    this.cerrarTest();
  }

  private cerrarTest(): void {
    if (this.primerIntentoOk.size) {
      this.mastered.update(actual => new Set([...actual, ...this.primerIntentoOk]));
      this.guardarMastered();
    }
    this.primerIntentoOk.clear();

    if (this.repaso) {
      this.repaso = false;
      this.fase.set('todo-listo');
      return;
    }

    const pendientes = this.tarjetas().filter(n => !this.mastered().has(n));
    if (pendientes.length) {
      // No fue al primer toque: se vuelven a ver y se repite el test solo con esos.
      this.prepararTarjetas(pendientes);
      return;
    }

    this.logro.set([...this.grupo()]);
    this.fase.set('lote-listo');
    void this.audio.playLevelUp();
    this.triggerConfetti();
  }

  private primerLotePendiente(desde = 0): number | null {
    for (let i = desde; i < LOTES_APRENDER.length; i++) {
      if ((LOTES_APRENDER[i] ?? []).some(n => !this.mastered().has(n))) return i;
    }
    return null;
  }

  private leerMastered(): ReadonlySet<number> {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return new Set();
      const datos: unknown = JSON.parse(raw);
      if (!Array.isArray(datos)) return new Set();
      return new Set(
        datos.filter(
          (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 9,
        ),
      );
    } catch {
      return new Set();
    }
  }

  private guardarMastered(): void {
    try {
      localStorage.setItem(
        this.storageKey,
        JSON.stringify([...this.mastered()].sort((a, b) => a - b)),
      );
    } catch {
      /* sin almacenamiento: la lección sigue, solo no se recuerda */
    }
  }

  private triggerConfetti(): void {
    try {
      confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });
    } catch {
      /* noop */
    }
  }

  private later(fn: () => void, ms: number): void {
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (!this.destroyed) fn();
    }, ms);
    this.timers.add(id);
  }

  private clearTimers(): void {
    this.timers.forEach(id => clearTimeout(id));
    this.timers.clear();
  }
}
