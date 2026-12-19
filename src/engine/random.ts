/** Uniform numbers in (0, 1). */
export type Stream = () => number;

/**
 * One independent stream per purpose, so drawing more numbers for one purpose
 * never shifts the numbers another receives. This is sfc32, seeded by splitmix32.
 */
export function stream(seed: number, purpose: number): Stream {
  let mix = (seed ^ Math.imul(purpose, 0x9e3779b9)) | 0;
  const word = () => {
    mix = (mix + 0x9e3779b9) | 0;
    let z = mix ^ (mix >>> 16);
    z = Math.imul(z, 0x21f0aaad);
    z ^= z >>> 15;
    z = Math.imul(z, 0x735a2d97);
    return z ^ (z >>> 15);
  };
  let a = word();
  let b = word();
  let c = word();
  let counter = 1;
  const next = () => {
    const sum = (a + b + counter) | 0;
    counter = (counter + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = ((c << 21) | (c >>> 11)) + sum;
    // The half keeps 0 out, because ln(0) is infinite.
    return ((sum >>> 0) + 0.5) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}

// JavaScript lets each browser round Math.log and Math.exp differently, which
// would make one share link give two results. These use only exact operations.

// Series terms, smallest first. Dividing once here keeps the hot path fast.
const LN_TERMS = Float64Array.of(15, 13, 11, 9, 7, 5, 3, 1).map((k) => 1 / k);
const EXP_TERMS = new Float64Array(13);
EXP_TERMS[12] = 1;
for (let i = 11; i >= 0; i--) {
  EXP_TERMS[i] = (EXP_TERMS[i + 1] as number) / (12 - i);
}

/** Natural logarithm of a positive number. */
export function ln(x: number): number {
  let power = 0;
  let m = x;
  while (m < Math.SQRT1_2) {
    m *= 2;
    power--;
  }
  while (m > Math.SQRT2) {
    m /= 2;
    power++;
  }
  const s = (m - 1) / (m + 1);
  const z = s * s;
  let sum = LN_TERMS[0] as number;
  for (let i = 1; i < 8; i++) sum = sum * z + (LN_TERMS[i] as number);
  return 2 * s * sum + power * Math.LN2;
}

export function exp(x: number): number {
  const power = Math.round(x / Math.LN2);
  const r = x - power * Math.LN2;
  let sum = EXP_TERMS[0] as number;
  for (let i = 1; i < 13; i++) sum = sum * r + (EXP_TERMS[i] as number);
  for (let i = power; i > 0; i--) sum *= 2;
  for (let i = power; i < 0; i++) sum /= 2;
  return sum;
}

/** Log-normal values with the given median and 99th percentile. */
export function logNormal(
  uniform: Stream,
  median: number,
  p99: number,
): () => number {
  const sigma = ln(p99 / median) / 2.3263478740408408;
  let spare: number | null = null;
  // Marsaglia's polar method gives two normal values at a time.
  const normal = () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    let u: number;
    let v: number;
    let s: number;
    do {
      u = 2 * uniform() - 1;
      v = 2 * uniform() - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const scale = Math.sqrt((-2 * ln(s)) / s);
    spare = v * scale;
    return u * scale;
  };
  return () => median * exp(sigma * normal());
}
