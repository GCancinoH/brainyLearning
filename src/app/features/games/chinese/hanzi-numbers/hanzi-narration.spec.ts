import { describe, it, expect } from 'vitest';
import {
  CLIP_TEXT,
  CLIP_MANIFEST,
  ALL_CLIPS,
  numeroClip,
  esNumeroClip,
  NUMEROS,
  PALABRAS_ES,
  FORBIDDEN_IN_NARRATION,
  contieneVeredicto,
} from './hanzi-narration';

describe('hanzi-narration — manifiesto de audio', () => {
  // 6. Spec de narración: 7 consignas es + 10 números es + 100 zh-CN, y todo
  // `numeroClip(n)` existe. Evita roturas silenciosas al regenerar audio (si falta una
  // clave, el juego falla en silencio).

  it('cuenta correcta: 7 consignas + 10 números en español + 100 números en chino', () => {
    const porLang = ALL_CLIPS.reduce<Record<string, number>>((acc, k) => {
      acc[CLIP_MANIFEST[k].lang] = (acc[CLIP_MANIFEST[k].lang] ?? 0) + 1;
      return acc;
    }, {});
    expect(porLang['es-MX']).toBe(17);
    expect(porLang['zh-CN']).toBe(100);
    expect(ALL_CLIPS.length).toBe(117);
  });

  it('las 7 consignas es-MX son exactamente las esperadas', () => {
    expect(Object.keys(CLIP_TEXT).sort()).toEqual([
      'hn.ask.a-hanzi',
      'hn.ask.a-numero',
      'hn.ask.combinar',
      'hn.duda.compara',
      'hn.duda.dieces',
      'hn.duda.oye',
      'hn.puente',
    ]);
  });

  it('los diez números en español del carrusel son hn.es.0 … hn.es.9', () => {
    for (let n = 0; n <= 9; n++) {
      const clave = esNumeroClip(n);
      expect(CLIP_MANIFEST).toHaveProperty(clave);
      expect(CLIP_MANIFEST[clave]).toEqual({ tts: PALABRAS_ES[n], lang: 'es-MX' });
    }
  });

  it('las 100 claves zh-CN son hn.num.0 … hn.num.99', () => {
    const zh = ALL_CLIPS.filter(k => CLIP_MANIFEST[k].lang === 'zh-CN');
    const esperados = ['hn.num.0', ...NUMEROS.map(n => `hn.num.${n}`)];
    expect(zh.sort()).toEqual(esperados.sort());
  });

  it('`numeroClip(n)` produce claves que existen en el manifiesto para 1–99', () => {
    for (const n of NUMEROS) {
      const k = numeroClip(n);
      expect(CLIP_MANIFEST).toHaveProperty(k);
      expect(CLIP_MANIFEST[k].lang).toBe('zh-CN');
      // El TTS del número es su hanzi, no pinyin (Plantilla 6).
      expect(CLIP_MANIFEST[k].tts.length).toBeGreaterThan(0);
    }
  });

  it('ningún clip contiene palabras veredicto prohibidas', () => {
    for (const [clave, spec] of Object.entries(CLIP_MANIFEST)) {
      const prohibida = contieneVeredicto(spec.tts);
      expect(prohibida, `${clave} ("${spec.tts}") contiene "${prohibida}"`).toBeNull();
    }
  });

  it('el TTS de los números usa hanzi (no dígitos ni pinyin)', () => {
    for (const n of NUMEROS) {
      const tts = CLIP_MANIFEST[numeroClip(n)].tts;
      // Debe ser solo caracteres CJK (hanzi), sin dígitos ASCII.
      expect(/^[^\x00-\x7F]+$/u.test(tts), `hn.num.${n}="${tts}" parece no ser hanzi`).toBe(true);
    }
  });

  it('CLIP_TEXT cubre exactamente las 7 consignas es-MX (los números se generan aparte)', () => {
    const esKeys = Object.keys(CLIP_TEXT).sort();
    expect(esKeys).toEqual([
      'hn.ask.a-hanzi',
      'hn.ask.a-numero',
      'hn.ask.combinar',
      'hn.duda.compara',
      'hn.duda.dieces',
      'hn.duda.oye',
      'hn.puente',
    ]);
    // CLIP_MANIFEST = 7 consignas + 99 números chinos (1–99) + 零 + 10 números españoles.
    expect(Object.keys(CLIP_MANIFEST).length).toBe(117);
  });

  it('el 0 del carrusel tiene su hanzi canónico (零) en chino', () => {
    expect(CLIP_MANIFEST[numeroClip(0)]).toEqual({ tts: '零', lang: 'zh-CN' });
  });

  // Nota: la igualdad entre el TS y el JSON exportado (tools/narration/hanzi-numbers.json)
  // se valida en CI corriendo `npx tsx tools/narration/export-hanzi.ts` y comparando el fichero.
  // Aquí no se puede leer el sistema de ficheros (entorno navegador).
});