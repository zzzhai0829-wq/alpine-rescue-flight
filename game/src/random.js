// Deterministic randomness: the same seed always grows the same pines,
// chalets and clouds, so a screenshot scene renders identically every run
// and the valley never reshuffles under the pilot between sorties.

/** Small fast seeded PRNG (mulberry32). Returns a function giving [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hash of an integer lattice point to [0, 1) — stable across sessions. */
export function hash2(ix, iy, salt = 0) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(salt | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise over the plane, built from the lattice hash. */
export function valueNoise(x, y, salt = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, salt);
  const b = hash2(ix + 1, iy, salt);
  const c = hash2(ix, iy + 1, salt);
  const d = hash2(ix + 1, iy + 1, salt);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Fractal noise: a few octaves of value noise, normalised to about [0, 1]. */
export function fbm(x, y, octaves = 4, salt = 0) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq, salt + i * 17);
    norm += amp;
    amp *= 0.52;
    freq *= 2.13;
  }
  return sum / norm;
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
/** Frame-rate independent approach: move `a` toward `b` with time constant tau. */
export const damp = (a, b, tau, dt) => lerp(a, b, 1 - Math.exp(-dt / tau));
export const deg2rad = (d) => (d * Math.PI) / 180;
export const rad2deg = (r) => (r * 180) / Math.PI;
/** Wrap an angle in degrees to [0, 360). */
export const wrapDeg = (d) => ((d % 360) + 360) % 360;
/** Shortest signed difference a-b in degrees, in (-180, 180]. */
export function angleDiff(a, b) {
  let d = wrapDeg(a - b);
  if (d > 180) d -= 360;
  return d;
}
