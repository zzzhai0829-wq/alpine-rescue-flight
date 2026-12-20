// The valley itself: one analytic height field shared by the renderer, the
// collision check and the minimap, so what you see is exactly what you hit.
//
// Shape of the place, south to north: the bench strip at 1,450 m, pine flats
// and a chalet village, then the valley narrows into a canyon between two
// snow walls. A turquoise glacial lake fills the north-east basin; a high
// cirque closes the valley at the far end. Peaks are ridged fractal noise
// pushed up by distance from the valley floor line, which itself meanders.

import { STRIP, LAKE } from './config.js';
import { fbm, hash2, clamp, lerp } from './random.js';

/** The valley floor centreline meanders east-west as you go north. */
export function valleyCentreX(y) {
  return 620 * Math.sin(y * 0.00042) + 340 * Math.sin(y * 0.0011 + 1.7);
}

/** Distance from a point to the runway rectangle (0 when on it). */
export function stripDistance(x, y) {
  const dx = Math.max(0, Math.abs(x - STRIP.x) - STRIP.width / 2);
  const dy = y < STRIP.y0 ? STRIP.y0 - y : y > STRIP.y1 ? y - STRIP.y1 : 0;
  return Math.hypot(dx, dy);
}

export function onStrip(x, y, margin = 0) {
  return Math.abs(x - STRIP.x) <= STRIP.width / 2 + margin && y >= STRIP.y0 - margin && y <= STRIP.y1 + margin;
}

/** Elliptical lake test; returns <1 inside the water. */
export function lakeFactor(x, y) {
  const dx = (x - LAKE.x) / LAKE.rx;
  const dy = (y - LAKE.y) / LAKE.ry;
  return dx * dx + dy * dy;
}

/**
 * Terrain elevation in metres AMSL.
 * The bench around the strip and the lake surface are flattened into the
 * height field with smooth blends so landings and the shoreline sit right.
 */
export function terrainHeight(x, y) {
  const centre = valleyCentreX(y);
  const offValley = Math.abs(x - centre);
  // Valley floor rises gently to the north; walls rise steeply off it.
  const floor = 1440 + Math.max(0, y - 600) * 0.055 + 90 * fbm(x * 0.0006, y * 0.0006, 3, 5);
  const wallT = clamp((offValley - 780) / 2600, 0, 1);
  const ridge = Math.pow(1 - Math.abs(2 * fbm(x * 0.00045, y * 0.00045, 4, 11) - 1), 1.6);
  const peaks = 1750 * Math.pow(wallT, 1.35) * (0.45 + 0.75 * ridge)
    + 260 * wallT * fbm(x * 0.0022, y * 0.0022, 3, 23);
  // The cirque headwall closes the valley far north; a shoulder closes south.
  const northWall = clamp((y - 6400) / 2200, 0, 1) ** 2 * 1500 * (0.5 + 0.6 * ridge);
  const southWall = clamp((-y - 1400) / 2200, 0, 1) ** 2 * 1300 * (0.5 + 0.6 * ridge);
  let h = floor + peaks + northWall + southWall;

  // Bench: flatten toward strip elevation near the runway so the strip, the
  // apron, hangar and village all sit on one believable shelf.
  const benchD = Math.hypot(x - STRIP.x, (y - 460) * 0.72);
  const benchT = clamp(1 - (benchD - 620) / 900, 0, 1);
  h = lerp(h, STRIP.elev + 6 * fbm(x * 0.004, y * 0.004, 2, 31), benchT * benchT * (3 - 2 * benchT));
  if (onStrip(x, y, 26)) h = STRIP.elev;

  // Lake basin: carve down to the water surface inside the ellipse.
  const lf = lakeFactor(x, y);
  if (lf < 1.6) {
    const t = clamp((1.6 - lf) / 0.9, 0, 1);
    h = lerp(h, LAKE.elev - 4, t * t * (3 - 2 * t));
  }
  return h;
}

/** What covers the ground at a point — drives colour and tree placement. */
export function groundKind(x, y, h) {
  if (onStrip(x, y, 4)) return 'strip';
  if (lakeFactor(x, y) < 1 && h <= LAKE.elev + 1) return 'lake';
  const slope = Math.abs(terrainHeight(x + 60, y) - h) + Math.abs(terrainHeight(x, y + 60) - h);
  const snowline = 2060 + 240 * fbm(x * 0.0011, y * 0.0011, 2, 41);
  if (h > snowline && slope < 120) return 'snow';
  if (h > snowline - 220 || slope > 78) return 'rock';
  if (h < 2050) {
    const forest = fbm(x * 0.0016, y * 0.0016, 3, 53);
    if (forest > 0.42 && stripDistance(x, y) > 130) return 'pine';
    return forest > 0.34 ? 'meadow' : 'dry';
  }
  return 'rock';
}

// ---- Placed features -------------------------------------------------------
// Buildings are placed once, by hand, around the bench and the lake shore so
// the strip reads as a working rescue base: hangar, tower, chalets with lit
// windows, a lakeside hut and a summit refuge hut on the west shoulder.

export const BUILDINGS = [
  { kind: 'hangar', x: -150, y: 300, w: 64, d: 46, h: 17, rot: 0, label: 'Rescue hangar' },
  { kind: 'tower', x: -205, y: 660, w: 15, d: 15, h: 32, rot: 0, label: 'Tower' },
  { kind: 'station', x: 130, y: 430, w: 42, d: 26, h: 13, rot: 0, label: 'Rescue station' },
  { kind: 'chalet', x: 260, y: 210, w: 26, d: 20, h: 12, rot: 0.2 },
  { kind: 'chalet', x: 330, y: 330, w: 24, d: 19, h: 11, rot: -0.15 },
  { kind: 'chalet', x: 285, y: 470, w: 28, d: 21, h: 13, rot: 0.1 },
  { kind: 'chalet', x: 380, y: 580, w: 24, d: 18, h: 11, rot: 0.35 },
  { kind: 'chalet', x: 230, y: 640, w: 22, d: 17, h: 10, rot: -0.3 },
  { kind: 'chalet', x: -300, y: 760, w: 26, d: 20, h: 12, rot: 0.12 },
  { kind: 'chalet', x: -380, y: 640, w: 23, d: 18, h: 11, rot: -0.2 },
  { kind: 'chalet', x: -260, y: 120, w: 24, d: 19, h: 11, rot: 0.28 },
  { kind: 'hut', x: 1420, y: 3720, w: 20, d: 15, h: 9, rot: 0.4, label: 'Lake hut' },
  { kind: 'hut', x: -1680, y: 4180, w: 18, d: 14, h: 9, rot: -0.3, label: 'Refuge hut' },
  { kind: 'hut', x: 980, y: 2620, w: 18, d: 14, h: 9, rot: 0.15, label: 'Canyon hut' },
];

/** Cable-car line up the west wall: two pylons and a gondola that travels. */
export const CABLE = {
  a: { x: -420, y: 980 },
  b: { x: -2050, y: 2350 },
  pylons: [0.22, 0.48, 0.74],
};

/** Clouds: fixed puffs drifting slowly east, wrapped around the valley. */
export function cloudField(seed) {
  const clouds = [];
  for (let i = 0; i < 42; i++) {
    clouds.push({
      x: -5200 + hash2(i, 7, seed) * 10400,
      y: -1800 + hash2(i, 13, seed) * 9800,
      alt: 2950 + hash2(i, 19, seed) * 850,
      r: 170 + hash2(i, 29, seed) * 300,
      puffs: 4 + Math.floor(hash2(i, 37, seed) * 4),
      seed: i * 31 + seed,
    });
  }
  return clouds;
}

/**
 * Pine trees near a point, generated on a jittered lattice and filtered by
 * the forest mask — deterministic, so the same stand of trees is always
 * there, and only the neighbourhood of the camera is ever materialised.
 */
export function treesNear(cx, cy, radius, step = 95) {
  const trees = [];
  const x0 = Math.floor((cx - radius) / step);
  const x1 = Math.ceil((cx + radius) / step);
  const y0 = Math.floor((cy - radius) / step);
  const y1 = Math.ceil((cy + radius) / step);
  for (let ix = x0; ix <= x1; ix++) {
    for (let iy = y0; iy <= y1; iy++) {
      const jx = (hash2(ix, iy, 71) - 0.5) * step * 0.9;
      const jy = (hash2(ix, iy, 73) - 0.5) * step * 0.9;
      const x = ix * step + jx;
      const y = iy * step + jy;
      if (Math.hypot(x - cx, y - cy) > radius) continue;
      const h = terrainHeight(x, y);
      if (h > 2080 || h < LAKE.elev - 2) continue;
      if (groundKind(x, y, h) !== 'pine') continue;
      if (hash2(ix, iy, 79) < 0.34) continue; // thin the stand
      trees.push({ x, y, h, size: 13 + hash2(ix, iy, 83) * 11, tone: hash2(ix, iy, 89) });
    }
  }
  return trees;
}

/** Snow sparkle / rock speckle points near the camera for ground texture. */
export function specklesNear(cx, cy, radius, step = 150) {
  const pts = [];
  const x0 = Math.floor((cx - radius) / step);
  const x1 = Math.ceil((cx + radius) / step);
  const y0 = Math.floor((cy - radius) / step);
  const y1 = Math.ceil((cy + radius) / step);
  for (let ix = x0; ix <= x1; ix++) {
    for (let iy = y0; iy <= y1; iy++) {
      const x = ix * step + (hash2(ix, iy, 97) - 0.5) * step;
      const y = iy * step + (hash2(ix, iy, 101) - 0.5) * step;
      if (Math.hypot(x - cx, y - cy) > radius) continue;
      pts.push({ x, y, h: terrainHeight(x, y), s: hash2(ix, iy, 103) });
    }
  }
  return pts;
}
