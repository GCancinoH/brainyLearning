import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { HanziNumbersAprender } from './hanzi-numbers-aprender';
import { ProfileStateService } from '@core/services/profile-state';
import { GameAudioService } from '@core/games/game-audio.service';
import { Narrator } from '@core/games/narrator.service';
import { installMemoryStorage } from '@core/testing/memory-storage';

class ProfileStub {
  activeProfile = () => ({
    id: 'nina-4',
    name: 'Nina',
    age: 4 as const,
    avatar: '🧪',
    preferredTheme: 'space' as const,
    createdAt: '',
    stickers: [],
    progress: {} as never,
  });
}

describe('HanziNumbersAprender (4 años)', () => {
  let fixture: ComponentFixture<HanziNumbersAprender>;
  let component: HanziNumbersAprender;
  let decir: ReturnType<typeof vi.spyOn>;

  function mount(): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [HanziNumbersAprender],
      providers: [{ provide: ProfileStateService, useValue: new ProfileStub() }],
    });
    TestBed.inject(GameAudioService).setEnabled(false);
    decir = vi.spyOn(TestBed.inject(Narrator), 'say').mockResolvedValue(true);
    fixture = TestBed.createComponent(HanziNumbersAprender);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  function all(selector: string): HTMLElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll(selector)) as HTMLElement[];
  }

  /** Recorre las tarjetas del grupo actual hasta entrar al test. */
  function pasarTarjetas(): void {
    while (component.fase() === 'tarjeta') {
      component.siguienteTarjeta();
      fixture.detectChanges();
    }
  }

  /** Contesta al primer toque todas las preguntas del test en curso. */
  function acertarTodo(): void {
    while (component.fase() === 'test') {
      const objetivo = component.preguntaActual();
      expect(objetivo, 'hay pregunta').not.toBeNull();
      component.elegir(objetivo!);
      fixture.detectChanges();
      vi.advanceTimersByTime(1100);
      fixture.detectChanges();
    }
  }

  beforeEach(() => {
    installMemoryStorage();
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    fixture?.destroy();
    TestBed.resetTestingModule();
  });

  it('empieza por el primer grupo: 一 二 三 y su audio chino + español', () => {
    mount();

    expect(component.fase()).toBe('tarjeta');
    expect(component.tarjetas()).toEqual([1, 2, 3]);
    expect(component.tarjetaActual()).toBe(1);
    expect(all('.tarjeta')).toHaveLength(1);
    expect(fixture.nativeElement.textContent).toContain('一');

    const llamada = decir.mock.calls.at(-1)!;
    expect(llamada[0]).toEqual(['hn.num.1', 'hn.es.1']);
  });

  it('tocar la tarjeta repite el audio; Siguiente recorre y luego entra al test', () => {
    mount();
    decir.mockClear();

    component.repetirTarjeta();
    expect(decir.mock.calls.at(-1)![0]).toEqual(['hn.num.1', 'hn.es.1']);

    component.siguienteTarjeta();
    fixture.detectChanges();
    expect(component.tarjetaActual()).toBe(2);
    expect(decir.mock.calls.at(-1)![0]).toEqual(['hn.num.2', 'hn.es.2']);

    component.siguienteTarjeta();
    component.siguienteTarjeta();
    fixture.detectChanges();

    expect(component.fase()).toBe('test');
    expect(component.testCola().slice().sort()).toEqual([1, 2, 3]);
    expect(component.opciones()).toHaveLength(3);
    expect(component.opciones()).toContain(component.preguntaActual());
    expect(all('.test-opcion')).toHaveLength(3);
  });

  it('el test no ofrece números que la niña todavía no ha visto', () => {
    mount();
    pasarTarjetas();

    for (const o of component.opciones()) {
      expect([1, 2, 3]).toContain(o);
    }
  });

  it('un error se atenúa sin veredicto; el acierto posterior no cuenta como primer toque', () => {
    mount();
    pasarTarjetas();

    const objetivo = component.preguntaActual()!;
    const mala = component.opciones().find(o => o !== objetivo)!;
    component.elegir(mala);
    fixture.detectChanges();

    expect(component.descartadas().has(mala), 'la opción tocada se atenúa').toBe(true);
    expect(component.fase(), 'sigue en el test').toBe('test');
    expect(component.opciones()).toContain(objetivo);

    component.elegir(objetivo);
    fixture.detectChanges();
    expect(component.correcta()).toBe(objetivo);
  });

  it('un grupo acertado al primer toque queda dominado, se guarda y da paso al siguiente', () => {
    mount();
    pasarTarjetas();
    acertarTodo();
    fixture.detectChanges();

    expect(component.fase(), 'grupo completado').toBe('lote-listo');
    expect([...component.mastered()].sort()).toEqual([1, 2, 3]);
    expect(component.logro().slice().sort()).toEqual([1, 2, 3]);
    expect(JSON.parse(localStorage.getItem('brainyLearning_hanziNumbersAprender:nina-4')!)).toEqual([
      1, 2, 3,
    ]);

    component.siguienteLote();
    fixture.detectChanges();
    expect(component.fase()).toBe('tarjeta');
    expect(component.tarjetas(), 'ahora toca 四 五 六').toEqual([4, 5, 6]);
  });

  it('si falla un hanzi, no se da por dominado: se vuelve a ver y se re-prueba solo ese', () => {
    mount();
    pasarTarjetas();

    const fallado = component.preguntaActual()!;
    const mala = component.opciones().find(o => o !== fallado)!;
    component.elegir(mala);
    component.elegir(fallado);
    fixture.detectChanges();
    vi.advanceTimersByTime(1100);
    fixture.detectChanges();

    // Los otros dos del grupo sí fueron al primer toque.
    acertarTodo();
    fixture.detectChanges();

    expect(component.fase(), 'el grupo no está dominado').toBe('tarjeta');
    expect(component.tarjetas(), 'solo se repasa el que falló').toEqual([fallado]);
    expect(component.mastered().has(fallado)).toBe(false);

    // La segunda vuelta, al primer toque, sí lo domina.
    pasarTarjetas();
    acertarTodo();
    fixture.detectChanges();
    expect(component.fase()).toBe('lote-listo');
    expect(component.mastered().has(fallado)).toBe(true);
    expect(component.logro().slice().sort((a, b) => a - b), 'celebra el grupo entero').toEqual([
      1, 2, 3,
    ]);
  });

  it('el progreso se recuerda por perfil: al volver, empieza donde se quedó', () => {
    mount();
    pasarTarjetas();
    acertarTodo();
    fixture.detectChanges();
    expect(component.fase()).toBe('lote-listo');

    fixture.destroy();
    TestBed.resetTestingModule();
    mount();

    expect([...component.mastered()].sort()).toEqual([1, 2, 3]);
    expect(component.tarjetas(), 'el grupo 1 ya está dominado').toEqual([4, 5, 6]);
  });

  it('con los diez dominados muestra la pantalla final', () => {
    localStorage.setItem(
      'brainyLearning_hanziNumbersAprender:nina-4',
      JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
    );
    mount();

    expect(component.fase()).toBe('todo-listo');
    expect(fixture.nativeElement.textContent).toContain('¡Ya sabes los números del 0 al 9!');
  });

  it('repasarTodo vuelve a mostrar los diez y, al terminar, regresa al final', () => {
    localStorage.setItem(
      'brainyLearning_hanziNumbersAprender:nina-4',
      JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
    );
    mount();

    component.repasarTodo();
    fixture.detectChanges();
    expect(component.fase()).toBe('tarjeta');
    expect(component.tarjetas().slice().sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

    pasarTarjetas();
    expect(component.fase()).toBe('test');
    acertarTodo();
    fixture.detectChanges();
    expect(component.fase()).toBe('todo-listo');
  });
});
