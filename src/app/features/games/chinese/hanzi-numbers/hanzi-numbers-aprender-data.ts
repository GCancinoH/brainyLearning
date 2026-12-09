import { hanziPara } from './hanzi-numbers-problem';

/**
 * 4 años · Aprender los hanzis del 0 al 9 antes de jugar a combinarlos.
 *
 * La niña de 4 años todavía no reconoce los glifos ni sabe que 三 + 十 + 五 se lee 35.
 * Meterla en el juego de niveles es pedirle que adivine. Este mazo hace lo contrario:
 * primero ve pocos hanzis con su audio, después un mini-test corto, y solo cuando los
 * domina pasa al siguiente grupo.
 *
 * La lógica es pura: aquí no hay audio, ni pantalla, ni localStorage. El componente
 * `HanziNumbersAprender` es quien la usa.
 */

export interface HanziAprender {
  numero: number;
  hanzi: string;
}

/**
 * Hanzi de un dígito. `hanziPara` no acepta el 0 (el juego de niveles empieza en 1),
 * así que el cero se resuelve aquí: 零 es su forma canónica.
 */
export function hanziDe(numero: number): string {
  if (numero === 0) return '零';
  return hanziPara(numero);
}

/** Los diez dígitos, en orden. */
export const HANZIS_APRENDER: readonly HanziAprender[] = Array.from(
  { length: 10 },
  (_, numero) => ({ numero, hanzi: hanziDe(numero) }),
);

/**
 * Grupos de 3–4. Se empieza por los trazos más simples y el 0 se deja para el final:
 * es el único que no aparece en la etapa de combinar y su glifo no se parece a nada.
 */
export const LOTES_APRENDER: readonly (readonly number[])[] = [
  [1, 2, 3],
  [4, 5, 6],
  [7, 8, 9],
  [0],
];

/**
 * Opciones del mini-test: la respuesta correcta y `cuantos − 1` distractores sacados
 * del pool permitido (lo ya dominado + el grupo actual). Así el primer test solo ofrece
 * números que la niña acaba de ver, y no numerales que todavía no conoce.
 */
export function opcionesTest(
  objetivo: number,
  permitidos: readonly number[],
  cuantos = 3,
  rng: () => number = Math.random,
): number[] {
  const otros = barajar(
    [...new Set(permitidos)].filter(n => n !== objetivo),
    rng,
  ).slice(0, Math.max(0, cuantos - 1));
  return barajar([objetivo, ...otros], rng);
}

/** Baraja una copia; no toca el arreglo original. */
export function barajar<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
