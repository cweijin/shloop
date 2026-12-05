// Normal survival function. Computing the upper tail directly preserves small p-values.
// Central series and tail continued fraction: NIST DLMF 7.6.2 and 7.9.1.
export function normalUpperTail(z: number): number {
  if (z < 0) return 1 - normalUpperTail(-z);
  const density = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
  if (z < 2) {
    let term = z;
    let sum = term;
    for (let i = 3; term > Number.EPSILON; i += 2) {
      term *= z * z / i;
      sum += term;
    }
    return 0.5 - density * sum;
  }
  let fraction = 0;
  for (let i = 100; i > 0; i--) fraction = i / (z + fraction);
  return density / (z + fraction);
}

export function pooledRateSE(x1: number, n1: number, x2: number, n2: number): number {
  const pooled = (x1 + x2) / (n1 + n2);
  return Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
}

export function twoProportionTest(x1: number, n1: number, x2: number, n2: number): { z: number; pValue: number } {
  if (!n1 || !n2) return { z: 0, pValue: 1 };
  const se = pooledRateSE(x1, n1, x2, n2);
  const z = se ? Math.abs(x1 / n1 - x2 / n2) / se : 0;
  return { z, pValue: 2 * normalUpperTail(z) };
}

export function exactMcNemar(onlyA: number, onlyB: number): number {
  const n = onlyA + onlyB;
  const k = Math.min(onlyA, onlyB);
  const middle = Math.floor(n / 2);
  if (k === middle) return 1;

  // Scale binomial masses by the modal mass, then normalize using symmetry.
  // Starting at 2^-n instead would underflow for large samples.
  let weight = 1;
  let total = n % 2 === 0 ? 1 : 2;
  let tail = 0;
  for (let i = middle; i > 0; i--) {
    weight *= i / (n - i + 1);
    total += 2 * weight;
    if (i - 1 <= k) tail += weight;
  }
  return 2 * tail / total;
}
