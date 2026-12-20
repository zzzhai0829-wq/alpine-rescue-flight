// Renderer: a painter's-algorithm pseudo-3D valley on plain canvas 2D.
//
// One analytic height field (world.js) is meshed in two rings — a fine
// 150 m mesh near the camera for the canyon walls and pine flats, a coarse
// 600 m mesh out to the horizon peaks — every quad coloured by what covers
// it (snow, rock, pine, meadow, lake) and shaded by slope and fog. Trees,
// chalets, the strip, rescue beacons and clouds are then drawn far-to-near
// as billboards and projected boxes. The aircraft is a hand-drawn red-and-
// white rescue bush plane in chase view; cockpit view swaps it for a lit
// six-pack instrument panel. No images, no libraries, no network.

import { STRIP, LAKE, PALETTES, KEYS_HELP } from './config.js';
import { terrainHeight, groundKind, BUILDINGS, CABLE, treesNear, cloudField } from './world.js';
import { clamp, lerp, deg2rad, rad2deg, wrapDeg, angleDiff, hash2 } from './random.js';

const heightCache = new Map();
function cachedHeight(x, y) {
  const key = `${Math.round(x)},${Math.round(y)}`;
  let h = heightCache.get(key);
  if (h === undefined) {
    h = terrainHeight(x, y);
    if (heightCache.size > 60000) heightCache.clear();
    heightCache.set(key, h);
  }
  return h;
}

function mix(hexA, hexB, t) {
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const r = Math.round(lerp(a >> 16, b >> 16, t));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
  const bl = Math.round(lerp(a & 255, b & 255, t));
  return `rgb(${r},${g},${bl})`;
}
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp(Math.round((n >> 16) * f), 0, 255);
  const g = clamp(Math.round(((n >> 8) & 255) * f), 0, 255);
  const b = clamp(Math.round((n & 255) * f), 0, 255);
  return `rgb(${r},${g},${b})`;
}

// ---- Camera ----------------------------------------------------------------

export function makeCamera(s, view) {
  const hdg = deg2rad(s.heading);
  if (view === 'cockpit') {
    return {
      x: s.x + Math.sin(hdg) * 2, y: s.y + Math.cos(hdg) * 2, alt: s.alt + 1.6,
      heading: s.heading, pitch: s.pitch * 0.92, roll: s.roll,
    };
  }
  // Chase: behind and above, looking slightly down the flight path so the
  // aircraft sits low-centre with the valley opening ahead of it.
  const back = s.airborne ? 42 : 46;
  const up = s.airborne ? 11 : 9;
  return {
    x: s.x - Math.sin(hdg) * back,
    y: s.y - Math.cos(hdg) * back,
    alt: Math.max(s.alt + up, cachedHeight(s.x - Math.sin(hdg) * back, s.y - Math.cos(hdg) * back) + 6),
    heading: s.heading,
    pitch: s.pitch * 0.55 - 0.055,
    roll: s.roll * 0.82,
  };
}

class Projector {
  constructor(cam, W, H) {
    this.cam = cam;
    this.cx = W / 2;
    this.cy = H * 0.52;
    this.focal = H * 1.12;
    this.sinH = Math.sin(deg2rad(cam.heading));
    this.cosH = Math.cos(deg2rad(cam.heading));
    this.sinP = Math.sin(cam.pitch);
    this.cosP = Math.cos(cam.pitch);
    this.sinR = Math.sin(cam.roll);
    this.cosR = Math.cos(cam.roll);
  }
  /** Camera-space coordinates: sx right, sy up, depth forward (metres). */
  raw(x, y, alt) {
    const dx = x - this.cam.x;
    const dy = y - this.cam.y;
    const dz = alt - this.cam.alt;
    const fwd = dx * this.sinH + dy * this.cosH;
    const right = dx * this.cosH - dy * this.sinH;
    const depth = fwd * this.cosP + dz * this.sinP;
    const vert = dz * this.cosP - fwd * this.sinP;
    return {
      sx: right * this.cosR - vert * this.sinR,
      sy: right * this.sinR + vert * this.cosR,
      depth,
    };
  }
  toScreen(r) {
    const scale = this.focal / r.depth;
    return { x: this.cx + r.sx * scale, y: this.cy - r.sy * scale, depth: r.depth, scale };
  }
  /** World (x, y, alt) -> {x, y, depth, scale} screen, or null if behind. */
  p(x, y, alt) {
    const r = this.raw(x, y, alt);
    return r.depth < 6 ? null : this.toScreen(r);
  }
  /**
   * Project a world polygon, clipping it against the near plane first so
   * ground quads and the strip fill the foreground instead of vanishing
   * whole when one corner slips behind the camera.
   */
  poly(points) {
    let pts = points.map(([x, y, alt]) => this.raw(x, y, alt));
    const clipped = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if (a.depth >= 6) clipped.push(a);
      if ((a.depth >= 6) !== (b.depth >= 6)) {
        const t = (6 - a.depth) / (b.depth - a.depth);
        clipped.push({
          sx: a.sx + (b.sx - a.sx) * t,
          sy: a.sy + (b.sy - a.sy) * t,
          depth: 6,
        });
      }
    }
    pts = clipped;
    return pts.length >= 3 ? pts.map((r) => this.toScreen(r)) : null;
  }
}

// ---- Sky -------------------------------------------------------------------

function drawSky(ctx, W, H, pal, cam, time) {
  const grad = ctx.createLinearGradient(0, 0, 0, H * 0.72);
  grad.addColorStop(0, pal.skyTop);
  grad.addColorStop(0.45, pal.skyMid);
  grad.addColorStop(0.78, pal.skyLow);
  grad.addColorStop(1, pal.horizon);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  // Base ground wash below the horizon: masks mesh clipping at the frame
  // bottom and reads as hazy valley floor at distance.
  ctx.fillStyle = mix(pal.meadow, pal.snowShade, 0.35);
  ctx.fillRect(0, H * 0.52, W, H * 0.48);

  if (pal.stars) {
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    for (let i = 0; i < pal.stars; i++) {
      const sx = hash2(i, 3, 7) * W;
      const sy = hash2(i, 5, 7) * H * 0.34;
      const tw = 0.5 + 0.5 * Math.sin(time * 2 + i);
      ctx.globalAlpha = 0.35 + 0.5 * tw;
      ctx.fillRect(sx, sy, 1.6, 1.6);
    }
    ctx.globalAlpha = 1;
  }

  // Sun disc + glow, placed by azimuth relative to the camera heading.
  const relAz = angleDiff(pal.sunAz, cam.heading);
  if (Math.abs(relAz) < 95) {
    const sx = W / 2 + Math.tan(deg2rad(relAz)) * H * 1.12;
    const sy = H * 0.52 - Math.tan(deg2rad(pal.sunEl - rad2deg(cam.pitch))) * H * 1.12;
    const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, H * 0.55);
    glow.addColorStop(0, pal.sunGlow);
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = pal.sun;
    ctx.beginPath();
    ctx.arc(sx, sy, H * 0.032, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---- Terrain mesh ----------------------------------------------------------

function quadColour(pal, kind, h, slope, facing) {
  let base;
  switch (kind) {
    case 'snow': base = mix(pal.snowShade, pal.snowLit, clamp(facing, 0, 1)); break;
    case 'rock': base = mix(pal.rockDark, pal.rock, clamp(facing, 0, 1)); break;
    case 'pine': base = mix(pal.pineDark, pal.pine, clamp(facing, 0, 1)); break;
    case 'meadow': base = pal.meadow; break;
    case 'dry': base = pal.meadowDry; break;
    case 'lake': base = pal.lake; break;
    case 'strip': base = '#8b8d90'; break;
    default: base = pal.meadow;
  }
  const light = clamp(0.72 + facing * 0.42 - slope * 0.0016, 0.55, 1.12) * pal.ambient;
  return base.startsWith('#') ? shade(base, light) : base;
}

function drawMesh(ctx, proj, pal, cam, step, radius, skipRadius) {
  const quads = [];
  const gx = Math.round(cam.x / step) * step;
  const gy = Math.round(cam.y / step) * step;
  const n = Math.ceil(radius / step);
  for (let i = -n; i < n; i++) {
    for (let j = -n; j < n; j++) {
      const x0 = gx + i * step;
      const y0 = gy + j * step;
      const cx = x0 + step / 2;
      const cy = y0 + step / 2;
      const distC = Math.hypot(cx - cam.x, cy - cam.y);
      if (distC > radius || distC < skipRadius) continue;
      const h00 = cachedHeight(x0, y0);
      const h10 = cachedHeight(x0 + step, y0);
      const h11 = cachedHeight(x0 + step, y0 + step);
      const h01 = cachedHeight(x0, y0 + step);
      const hc = (h00 + h10 + h11 + h01) / 4;
      const centre = proj.p(cx, cy, hc);
      if (!centre) continue;
      // Facing: east-facing slopes catch morning light, west slopes dusk.
      const slopeX = (h10 + h11 - h00 - h01) / (2 * step);
      const slopeY = (h01 + h11 - h00 - h10) / (2 * step);
      const sunAz = deg2rad(pal.sunAz);
      const facing = clamp(0.55 - (slopeX * Math.sin(sunAz) + slopeY * Math.cos(sunAz)) * 1.15, 0, 1);
      quads.push({
        depth: centre.depth, x0, y0, step, h00, h10, h11, h01, hc,
        slope: Math.abs(h10 - h00) + Math.abs(h01 - h00),
        kind: groundKind(cx, cy, hc), facing,
      });
    }
  }
  quads.sort((a, b) => b.depth - a.depth);
  for (const q of quads) {
    const pts = proj.poly([
      [q.x0, q.y0, q.h00],
      [q.x0 + q.step, q.y0, q.h10],
      [q.x0 + q.step, q.y0 + q.step, q.h11],
      [q.x0, q.y0 + q.step, q.h01],
    ]);
    if (!pts) continue;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < 4; k++) ctx.lineTo(pts[k].x, pts[k].y);
    ctx.closePath();
    ctx.fillStyle = quadColour(pal, q.kind, q.hc, q.slope, q.facing);
    ctx.fill();
    // Fog: blend toward the horizon colour with distance.
    const fogA = clamp(1 - Math.exp(-q.depth * pal.fogDensity * 2.4), 0, 0.82);
    if (fogA > 0.03) {
      ctx.fillStyle = `${pal.fog}${fogA.toFixed(3)})`;
      ctx.fill();
    }
    if (q.kind === 'lake') {
      // Sun glitter path on the glacial water.
      const c = proj.p(q.x0 + q.step / 2, q.y0 + q.step / 2, q.hc);
      if (c && hash2(Math.round(q.x0 / q.step), Math.round(q.y0 / q.step), 9) > 0.55) {
        ctx.fillStyle = pal.lakeShine;
        ctx.globalAlpha = 0.35;
        ctx.fillRect(c.x - q.step * c.scale * 0.22, c.y - 1, q.step * c.scale * 0.44, 2);
        ctx.globalAlpha = 1;
      }
    }
  }
}

// ---- Objects ---------------------------------------------------------------

function drawTree(ctx, pt, size, pal, tone) {
  const h = size * pt.scale;
  if (h < 3) return;
  const w = h * 0.34;
  ctx.fillStyle = tone > 0.5 ? pal.pine : pal.pineDark;
  // Three stacked tiers of pine, snow-dusted at the top.
  for (let tier = 0; tier < 3; tier++) {
    const ty = pt.y - h * (0.18 + tier * 0.27);
    const tw = w * (1 - tier * 0.26);
    ctx.beginPath();
    ctx.moveTo(pt.x - tw, ty);
    ctx.lineTo(pt.x + tw, ty);
    ctx.lineTo(pt.x, ty - h * 0.42);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = pal.snowLit;
  ctx.beginPath();
  ctx.moveTo(pt.x - w * 0.16, pt.y - h * 0.86);
  ctx.lineTo(pt.x + w * 0.16, pt.y - h * 0.86);
  ctx.lineTo(pt.x, pt.y - h * 1.02);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#4a3626';
  ctx.fillRect(pt.x - Math.max(1, w * 0.07), pt.y - h * 0.16, Math.max(2, w * 0.14), h * 0.16);
}

function boxCorners(b) {
  const c = Math.cos(b.rot);
  const sn = Math.sin(b.rot);
  const hw = b.w / 2;
  const hd = b.d / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([lx, ly]) => ({
    x: b.x + lx * c - ly * sn,
    y: b.y + lx * sn + ly * c,
  }));
}

function drawBuilding(ctx, proj, b, pal, dusk) {
  const baseH = cachedHeight(b.x, b.y);
  const corners = boxCorners(b);
  const ground = corners.map((c) => proj.p(c.x, c.y, baseH));
  const roof = corners.map((c) => proj.p(c.x, c.y, baseH + b.h));
  if (ground.some((p) => !p) || roof.some((p) => !p)) return;
  const wall = b.kind === 'hangar' ? '#9aa4ac' : b.kind === 'tower' ? '#cbb99a' : '#8a6642';
  const wallDark = shade(wall, 0.72 * pal.ambient);
  const wallLit = shade(wall, 1.02 * pal.ambient);
  // Walls, far edge first is unnecessary at this size: draw all four, the
  // roof caps the top and hides the seams.
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    ctx.beginPath();
    ctx.moveTo(ground[i].x, ground[i].y);
    ctx.lineTo(ground[j].x, ground[j].y);
    ctx.lineTo(roof[j].x, roof[j].y);
    ctx.lineTo(roof[i].x, roof[i].y);
    ctx.closePath();
    ctx.fillStyle = i % 2 ? wallDark : wallLit;
    ctx.fill();
  }
  // Pitched, snow-loaded roof: ridge along the long axis.
  const ridgeA = proj.p(b.x - Math.cos(b.rot) * b.w * 0.32, b.y - Math.sin(b.rot) * b.w * 0.32, baseH + b.h * 1.45);
  const ridgeB = proj.p(b.x + Math.cos(b.rot) * b.w * 0.32, b.y + Math.sin(b.rot) * b.w * 0.32, baseH + b.h * 1.45);
  if (ridgeA && ridgeB) {
    ctx.fillStyle = mix(pal.snowShade, pal.snowLit, 0.7);
    for (const [r0, r1] of [[roof[0], roof[1]], [roof[2], roof[3]]]) {
      ctx.beginPath();
      ctx.moveTo(r0.x, r0.y);
      ctx.lineTo(r1.x, r1.y);
      ctx.lineTo(ridgeB.x, ridgeB.y);
      ctx.lineTo(ridgeA.x, ridgeA.y);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (b.kind === 'hangar') {
    // Big red rescue cross on the hangar doors.
    const c = proj.p(b.x + b.w * 0.51, b.y, baseH + b.h * 0.55);
    if (c) {
      const s = Math.max(3, b.h * 0.42 * c.scale);
      ctx.fillStyle = '#d63a2e';
      ctx.fillRect(c.x - s * 0.18, c.y - s / 2, s * 0.36, s);
      ctx.fillRect(c.x - s / 2, c.y - s * 0.18, s, s * 0.36);
    }
  }
  if (b.kind === 'tower') {
    const cab = proj.p(b.x, b.y, baseH + b.h + 3);
    if (cab) {
      const w = Math.max(4, 13 * cab.scale);
      ctx.fillStyle = dusk ? '#ffd98a' : '#2c4a66';
      ctx.fillRect(cab.x - w / 2, cab.y - w * 0.32, w, w * 0.64);
      ctx.fillStyle = '#333';
      ctx.fillRect(cab.x - w * 0.62, cab.y - w * 0.5, w * 1.24, w * 0.18);
    }
  }
  // Lit windows at dawn/dusk — the village waking up / settling down.
  if (dusk) {
    ctx.fillStyle = '#ffca7a';
    for (let i = 0; i < 4; i++) {
      const wx = b.x + (hash2(i, Math.round(b.x), 3) - 0.5) * b.w * 0.8;
      const wy = b.y + b.d * 0.52;
      const wp = proj.p(wx, wy, baseH + b.h * (0.35 + hash2(i, Math.round(b.y), 4) * 0.4));
      if (wp) {
        const s = Math.max(1.5, 2.4 * wp.scale);
        ctx.fillRect(wp.x - s / 2, wp.y - s / 2, s, s * 1.3);
      }
    }
  }
}

function drawStrip(ctx, proj, pal, lit, time) {
  const hw = STRIP.width / 2;
  // Asphalt in segments so the near end survives near-plane clipping when
  // the camera sits over the strip itself.
  ctx.fillStyle = shade('#5d6066', pal.ambient);
  for (let y = STRIP.y0; y < STRIP.y1; y += 76) {
    const pts = proj.poly([
      [STRIP.x - hw, y, STRIP.elev], [STRIP.x + hw, y, STRIP.elev],
      [STRIP.x + hw, Math.min(y + 76, STRIP.y1), STRIP.elev],
      [STRIP.x - hw, Math.min(y + 76, STRIP.y1), STRIP.elev],
    ]);
    if (!pts) continue;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    pts.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.closePath();
    ctx.fill();
  }
  // Edge lines.
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 2;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    let started = false;
    for (let y = STRIP.y0; y <= STRIP.y1; y += 46) {
      const p = proj.p(STRIP.x + side * hw, y, STRIP.elev + 0.2);
      if (!p) { started = false; continue; }
      if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
  }
  // Threshold piano keys + centreline dashes + touchdown zone bars.
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  const quad = (x0, y0, x1, y1) => {
    const pts = proj.poly([[x0, y0, STRIP.elev + 0.2], [x1, y0, STRIP.elev + 0.2],
      [x1, y1, STRIP.elev + 0.2], [x0, y1, STRIP.elev + 0.2]]);
    if (!pts) return;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    pts.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.closePath();
    ctx.fill();
  };
  for (let i = 0; i < 6; i++) quad(-hw + 3 + i * 5, 14, -hw + 5.6 + i * 5, 58);
  for (let y = 110; y < STRIP.y1 - 60; y += 90) quad(-1.1, y, 1.1, y + 42);
  quad(-hw + 4, 300, -hw + 9, 390);
  quad(hw - 9, 300, hw - 4, 390);
  // Edge lights, glowing when the light is low.
  for (let y = 0; y <= STRIP.y1; y += 92) {
    for (const side of [-1, 1]) {
      const p = proj.p(STRIP.x + side * (hw + 3), y, STRIP.elev + 0.7);
      if (!p) continue;
      const r = clamp(1.1 * p.scale, 1.2, 5);
      if (lit) {
        const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 4);
        glow.addColorStop(0, 'rgba(255,214,130,0.85)');
        glow.addColorStop(1, 'rgba(255,214,130,0)');
        ctx.fillStyle = glow;
        ctx.beginPath(); ctx.arc(p.x, p.y, r * 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = lit ? '#ffe2a0' : '#e8e8e8';
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    }
  }
  // PAPI: two white, two red beside the touchdown zone.
  for (let i = 0; i < 4; i++) {
    const p = proj.p(STRIP.x - hw - 14 - i * 7, 330, STRIP.elev + 1);
    if (!p) continue;
    ctx.fillStyle = i < 2 ? '#ffffff' : '#ff4a3a';
    ctx.beginPath(); ctx.arc(p.x, p.y, clamp(1.3 * p.scale, 1.4, 6), 0, Math.PI * 2); ctx.fill();
  }
  // Windsock by the station, streaming with the mission wind.
  const sockBase = proj.p(96, 520, STRIP.elev);
  const sockTop = proj.p(96, 520, STRIP.elev + 9);
  if (sockBase && sockTop) {
    ctx.strokeStyle = '#ddd';
    ctx.lineWidth = Math.max(1, 0.4 * sockBase.scale);
    ctx.beginPath(); ctx.moveTo(sockBase.x, sockBase.y); ctx.lineTo(sockTop.x, sockTop.y); ctx.stroke();
    const flutter = Math.sin(time * 6) * 2;
    ctx.fillStyle = '#f2762e';
    ctx.beginPath();
    ctx.moveTo(sockTop.x, sockTop.y);
    ctx.lineTo(sockTop.x + 7 * sockTop.scale, sockTop.y + 1.2 * sockTop.scale + flutter);
    ctx.lineTo(sockTop.x, sockTop.y + 2.4 * sockTop.scale);
    ctx.closePath(); ctx.fill();
  }
}

function drawGate(ctx, proj, gate, index, state, time) {
  // state: 'next' | 'todo' | 'done'
  const c = proj.p(gate.x, gate.y, gate.alt);
  if (!c) return;
  const r = gate.r * c.scale;
  if (r < 4) return;
  // Light beam down to the terrain so the beacon reads from miles away.
  const groundH = cachedHeight(gate.x, gate.y);
  const foot = proj.p(gate.x, gate.y, groundH);
  if (foot && state !== 'done') {
    const grad = ctx.createLinearGradient(c.x, c.y, foot.x, foot.y);
    const col = state === 'next' ? '255,196,64' : '64,220,200';
    grad.addColorStop(0, `rgba(${col},0.5)`);
    grad.addColorStop(1, `rgba(${col},0.02)`);
    ctx.fillStyle = grad;
    const bw = Math.max(2, r * 0.1);
    ctx.beginPath();
    ctx.moveTo(c.x - bw, c.y);
    ctx.lineTo(c.x + bw, c.y);
    ctx.lineTo(foot.x + bw * 0.4, foot.y);
    ctx.lineTo(foot.x - bw * 0.4, foot.y);
    ctx.closePath();
    ctx.fill();
    // Rescue cross marker at the foot of the beam.
    const s = clamp(9 * foot.scale, 3, 26);
    ctx.fillStyle = state === 'next' ? '#ffc440' : '#40dcc8';
    ctx.fillRect(foot.x - s * 0.16, foot.y - s / 2, s * 0.32, s);
    ctx.fillRect(foot.x - s / 2, foot.y - s * 0.16, s, s * 0.32);
  }
  const pulse = state === 'next' ? 1 + Math.sin(time * 4) * 0.045 : 1;
  const rr = r * pulse;
  ctx.lineWidth = clamp(rr * 0.07, 2, 14);
  ctx.strokeStyle = state === 'next' ? '#ffc440' : state === 'done' ? 'rgba(90,220,140,0.55)' : 'rgba(64,220,200,0.9)';
  ctx.shadowColor = state === 'next' ? 'rgba(255,180,40,0.9)' : 'rgba(64,220,200,0.7)';
  ctx.shadowBlur = state === 'done' ? 0 : 18;
  ctx.beginPath();
  ctx.arc(c.x, c.y, rr, 0, Math.PI * 2);
  ctx.stroke();
  ctx.shadowBlur = 0;
  // Chevron ticks around the ring, pointing inward.
  ctx.fillStyle = ctx.strokeStyle;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + time * (state === 'next' ? 0.35 : 0);
    const tx = c.x + Math.cos(a) * rr;
    const ty = c.y + Math.sin(a) * rr;
    ctx.beginPath();
    ctx.arc(tx, ty, clamp(rr * 0.045, 1.6, 7), 0, Math.PI * 2);
    ctx.fill();
  }
  if (rr > 26) {
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${clamp(rr * 0.34, 13, 44)}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 1), c.x, c.y - rr - clamp(rr * 0.22, 10, 30));
    ctx.font = `600 ${clamp(rr * 0.17, 10, 20)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillText(gate.label.toUpperCase(), c.x, c.y + rr + clamp(rr * 0.2, 10, 26));
  }
}

function drawCableCar(ctx, proj, pal, time) {
  const aH = cachedHeight(CABLE.a.x, CABLE.a.y);
  const bH = cachedHeight(CABLE.b.x, CABLE.b.y);
  const topA = { x: CABLE.a.x, y: CABLE.a.y, alt: aH + 26 };
  const topB = { x: CABLE.b.x, y: CABLE.b.y, alt: bH + 26 };
  const pa = proj.p(topA.x, topA.y, topA.alt);
  const pb = proj.p(topB.x, topB.y, topB.alt);
  if (pa && pb) {
    ctx.strokeStyle = 'rgba(30,34,44,0.65)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    // Sagging span.
    ctx.quadraticCurveTo((pa.x + pb.x) / 2, Math.max(pa.y, pb.y) + Math.abs(pb.x - pa.x) * 0.05, pb.x, pb.y);
    ctx.stroke();
  }
  for (const t of CABLE.pylons) {
    const x = lerp(CABLE.a.x, CABLE.b.x, t);
    const y = lerp(CABLE.a.y, CABLE.b.y, t);
    const h = cachedHeight(x, y);
    const base = proj.p(x, y, h);
    const top = proj.p(x, y, h + 30);
    if (!base || !top) continue;
    ctx.strokeStyle = '#3a4150';
    ctx.lineWidth = clamp(0.8 * base.scale, 1, 4);
    ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(top.x, top.y); ctx.stroke();
  }
  // The gondola itself, travelling up and down the line.
  const gt = 0.5 + 0.42 * Math.sin(time * 0.07);
  const gx = lerp(CABLE.a.x, CABLE.b.x, gt);
  const gy = lerp(CABLE.a.y, CABLE.b.y, gt);
  const galt = lerp(topA.alt, topB.alt, gt) - 14;
  const gp = proj.p(gx, gy, galt);
  if (gp) {
    const w = clamp(9 * gp.scale, 2, 42);
    ctx.fillStyle = '#d63a2e';
    ctx.beginPath();
    ctx.roundRect(gp.x - w / 2, gp.y, w, w * 0.85, w * 0.18);
    ctx.fill();
    ctx.fillStyle = '#bfe3f2';
    ctx.fillRect(gp.x - w * 0.38, gp.y + w * 0.14, w * 0.76, w * 0.34);
    ctx.strokeStyle = '#333';
    ctx.lineWidth = Math.max(1, w * 0.06);
    ctx.beginPath(); ctx.moveTo(gp.x, gp.y); ctx.lineTo(gp.x, gp.y - w * 0.7); ctx.stroke();
  }
}

const CLOUDS = cloudField(20261220);
function drawClouds(ctx, proj, pal, time) {
  const drift = (time * 7) % 11000;
  const sorted = CLOUDS.map((c) => {
    let x = c.x + drift;
    if (x > 5600) x -= 11000;
    const p = proj.p(x, c.y, c.alt);
    return { c, x, p };
  }).filter((o) => o.p && o.p.depth > 1900).sort((a, b) => b.p.depth - a.p.depth);
  for (const { c, x, p } of sorted) {
    const r = c.r * p.scale;
    if (r < 8) continue;
    ctx.fillStyle = pal.cloud;
    for (let i = 0; i < c.puffs; i++) {
      const px = p.x + (hash2(i, c.seed, 1) - 0.5) * r * 1.7;
      const py = p.y + (hash2(i, c.seed, 2) - 0.5) * r * 0.3;
      const pr = r * (0.3 + hash2(i, c.seed, 3) * 0.26);
      ctx.globalAlpha = 0.32 + hash2(i, c.seed, 4) * 0.3;
      ctx.beginPath();
      ctx.ellipse(px, py, pr, pr * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    void x;
  }
}

// ---- The aircraft ----------------------------------------------------------

function drawPlaneChase(ctx, W, H, s, time) {
  const shake = s.buffet * 5;
  const cx = W / 2 + Math.sin(time * 47) * shake;
  const cy = H * 0.64 + Math.sin(time * 39) * shake * 0.7 - s.pitch * H * 0.05;
  const u = H / 720; // design unit at 720p
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-s.roll * 0.9);
  ctx.scale(u, u);

  // Soft shadow blob is drawn in world space elsewhere; here the airframe.
  const red = '#d63a2e';
  const redDark = '#a8261d';
  const cream = '#f6f1e6';
  const creamShade = '#ddd2bc';

  // Tailplane + fin (behind the wing from this angle).
  ctx.fillStyle = creamShade;
  ctx.beginPath();
  ctx.moveTo(-118, 34); ctx.lineTo(-30, 20); ctx.lineTo(30, 20); ctx.lineTo(118, 34);
  ctx.lineTo(112, 46); ctx.lineTo(-112, 46); ctx.closePath(); ctx.fill();
  ctx.fillStyle = red;
  ctx.beginPath();
  ctx.moveTo(-7, 30); ctx.lineTo(-4, -52); ctx.quadraticCurveTo(0, -62, 8, -54);
  ctx.lineTo(13, 30); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-2.5, -44, 5, 15);
  ctx.fillRect(-7, -39.5, 14, 5);

  // Main high wing, slight dihedral, red tips and rescue crosses.
  const wingY = -34;
  const wingGrad = ctx.createLinearGradient(-300, 0, 300, 0);
  wingGrad.addColorStop(0, creamShade);
  wingGrad.addColorStop(0.5, cream);
  wingGrad.addColorStop(1, creamShade);
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(-302, wingY + 26);
  ctx.quadraticCurveTo(-160, wingY - 4, -52, wingY - 10);
  ctx.lineTo(52, wingY - 10);
  ctx.quadraticCurveTo(160, wingY - 4, 302, wingY + 26);
  ctx.lineTo(296, wingY + 44);
  ctx.quadraticCurveTo(140, wingY + 16, 0, wingY + 14);
  ctx.quadraticCurveTo(-140, wingY + 16, -296, wingY + 44);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = red;
  ctx.beginPath();
  ctx.moveTo(-302, wingY + 26); ctx.lineTo(-238, wingY + 12); ctx.lineTo(-234, wingY + 34); ctx.lineTo(-296, wingY + 44);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(302, wingY + 26); ctx.lineTo(238, wingY + 12); ctx.lineTo(234, wingY + 34); ctx.lineTo(296, wingY + 44);
  ctx.closePath(); ctx.fill();
  // Wing struts down to the fuselage.
  ctx.strokeStyle = '#8d8574';
  ctx.lineWidth = 5;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 150, wingY + 18);
    ctx.lineTo(side * 34, 42);
    ctx.stroke();
  }
  // Navigation lights: red left, green right, white tail strobe.
  const strobe = (time * 1.4) % 1 < 0.07;
  ctx.fillStyle = '#ff3b30';
  ctx.shadowColor = '#ff3b30'; ctx.shadowBlur = 14;
  ctx.beginPath(); ctx.arc(-300, wingY + 34, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#2ee66b';
  ctx.shadowColor = '#2ee66b';
  ctx.beginPath(); ctx.arc(300, wingY + 34, 5, 0, Math.PI * 2); ctx.fill();
  if (strobe) {
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = '#ffffff'; ctx.shadowBlur = 22;
    ctx.beginPath(); ctx.arc(0, 44, 5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.shadowBlur = 0;

  // Fuselage: cream cabin tapering to the tail, red cheatline.
  const bodyGrad = ctx.createLinearGradient(-58, 0, 58, 0);
  bodyGrad.addColorStop(0, creamShade);
  bodyGrad.addColorStop(0.5, cream);
  bodyGrad.addColorStop(1, creamShade);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(-40, -46);
  ctx.quadraticCurveTo(0, -58, 40, -46);
  ctx.quadraticCurveTo(58, 6, 34, 52);
  ctx.quadraticCurveTo(12, 66, 0, 66);
  ctx.quadraticCurveTo(-12, 66, -34, 52);
  ctx.quadraticCurveTo(-58, 6, -40, -46);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = red;
  ctx.beginPath();
  ctx.moveTo(-52, 22); ctx.quadraticCurveTo(0, 36, 52, 22);
  ctx.lineTo(44, 44); ctx.quadraticCurveTo(0, 56, -44, 44);
  ctx.closePath(); ctx.fill();
  // Cabin windows (rear three-quarter glimpse) + door outline.
  ctx.fillStyle = '#274b66';
  ctx.beginPath();
  ctx.roundRect(-34, -42, 27, 30, 7);
  ctx.roundRect(7, -42, 27, 30, 7);
  ctx.fill();
  ctx.fillStyle = 'rgba(190,230,250,0.75)';
  ctx.beginPath();
  ctx.roundRect(-31, -39, 10, 12, 4);
  ctx.roundRect(10, -39, 10, 12, 4);
  ctx.fill();
  // Rescue cross on the rear fuselage.
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(0, 34, 15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = redDark;
  ctx.fillRect(-3.2, 24, 6.4, 20);
  ctx.fillRect(-10, 30.8, 20, 6.4);

  // Propeller arc above the nose line + spinner hint.
  const propR = 86;
  ctx.strokeStyle = `rgba(40,42,52,${0.1 + s.throttle * 0.16})`;
  ctx.lineWidth = 13;
  ctx.beginPath();
  ctx.arc(0, -58, propR, Math.PI * 1.12, Math.PI * 1.88);
  ctx.stroke();
  ctx.save();
  ctx.translate(0, -58);
  ctx.rotate(s.propAngle);
  ctx.fillStyle = 'rgba(35,37,48,0.55)';
  for (let i = 0; i < 3; i++) {
    ctx.rotate((Math.PI * 2) / 3);
    ctx.beginPath();
    ctx.ellipse(0, -propR * 0.55, 7, propR * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Ski/wheel gear: legs, fairings and long alpine skis, folding with gearT.
  if (s.gearT > 0.03) {
    const drop = s.gearT;
    ctx.globalAlpha = clamp(drop * 1.6, 0, 1);
    ctx.strokeStyle = '#5c6068';
    ctx.lineWidth = 7;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 30, 48);
      ctx.lineTo(side * (52 + 14 * drop), 48 + 58 * drop);
      ctx.stroke();
      // Ski with upturned tip, seen from behind-quarter.
      const sx = side * (52 + 14 * drop);
      const sy = 52 + 62 * drop;
      ctx.fillStyle = redDark;
      ctx.beginPath();
      ctx.moveTo(sx - 34, sy + 8);
      ctx.quadraticCurveTo(sx + 30, sy + 10, sx + 46, sy - 4);
      ctx.lineTo(sx + 42, sy + 4);
      ctx.quadraticCurveTo(sx + 24, sy + 16, sx - 30, sy + 14);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#2c2f38';
      ctx.beginPath();
      ctx.ellipse(sx, sy - 4, 13, 16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c9ccd4';
      ctx.beginPath(); ctx.arc(sx, sy - 4, 5.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawPlaneShadow(ctx, proj, s) {
  const groundH = cachedHeight(s.x, s.y);
  const agl = s.alt - groundH;
  if (agl > 420) return;
  const p = proj.p(s.x, s.y, groundH + 0.5);
  if (!p) return;
  const w = clamp(15 * p.scale, 4, 190);
  ctx.fillStyle = `rgba(20,30,50,${clamp(0.34 - agl / 1400, 0.05, 0.34)})`;
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, w, w * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, w * 0.22, w * 0.5, 0, 0, Math.PI * 2);
  ctx.fill();
}

// ---- Cockpit ---------------------------------------------------------------

function gauge(ctx, x, y, r, label, value, min, max, unit, danger) {
  ctx.fillStyle = '#14181f';
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#3d4656';
  ctx.lineWidth = 2;
  ctx.stroke();
  const a0 = Math.PI * 0.75;
  const a1 = Math.PI * 2.25;
  for (let i = 0; i <= 10; i++) {
    const a = a0 + (a1 - a0) * (i / 10);
    const inner = i % 5 === 0 ? r * 0.74 : r * 0.84;
    ctx.strokeStyle = danger && i >= 8 ? '#ff5a4a' : '#cfd8e6';
    ctx.lineWidth = i % 5 === 0 ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
    ctx.lineTo(x + Math.cos(a) * r * 0.92, y + Math.sin(a) * r * 0.92);
    ctx.stroke();
  }
  const t = clamp((value - min) / (max - min), 0, 1);
  const na = a0 + (a1 - a0) * t;
  ctx.strokeStyle = '#ffb340';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x - Math.cos(na) * r * 0.16, y - Math.sin(na) * r * 0.16);
  ctx.lineTo(x + Math.cos(na) * r * 0.8, y + Math.sin(na) * r * 0.8);
  ctx.stroke();
  ctx.fillStyle = '#e8eef7';
  ctx.beginPath(); ctx.arc(x, y, r * 0.09, 0, Math.PI * 2); ctx.fill();
  ctx.font = `600 ${Math.max(9, r * 0.24)}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9fb2c9';
  ctx.fillText(label, x, y + r * 0.52);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${Math.max(10, r * 0.3)}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(`${Math.round(value)}${unit}`, x, y + r * 0.78);
}

function drawCockpit(ctx, W, H, s, mission, gatesDone) {
  const u = H / 720;
  // Windshield frame + glareshield.
  ctx.fillStyle = '#20242e';
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, H * 0.86);
  ctx.quadraticCurveTo(W * 0.5, H * 0.7, W, H * 0.86);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#2a2f3a';
  ctx.fillRect(0, 0, W * 0.045, H);
  ctx.fillRect(W * 0.955, 0, W * 0.045, H);
  ctx.fillRect(W * 0.494, 0, W * 0.012, H * 0.16);
  // Nose cowl hint at the bottom centre.
  ctx.fillStyle = '#d63a2e';
  ctx.beginPath();
  ctx.ellipse(W / 2, H * 0.79, W * 0.085, H * 0.045, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  const gy = H * 0.885;
  const gr = 52 * u;
  const spacing = 128 * u;
  const startX = W / 2 - spacing * 2.5;
  const knots = s.speed * 1.944;
  const feet = s.alt * 3.281;
  const fpm = s.vspeed * 196.85;
  gauge(ctx, startX, gy, gr, 'AIRSPEED KT', knots, 0, 180, '', true);
  // Attitude indicator: sky/ground ball that rolls and pitches with her.
  const ax = startX + spacing;
  ctx.save();
  ctx.beginPath(); ctx.arc(ax, gy, gr, 0, Math.PI * 2); ctx.clip();
  ctx.translate(ax, gy);
  ctx.rotate(-s.roll);
  ctx.translate(0, s.pitch * gr * 1.6);
  ctx.fillStyle = '#3f7fbf';
  ctx.fillRect(-gr * 1.6, -gr * 1.8, gr * 3.2, gr * 1.8);
  ctx.fillStyle = '#7a5a36';
  ctx.fillRect(-gr * 1.6, 0, gr * 3.2, gr * 1.8);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-gr * 1.6, -1.5, gr * 3.2, 3);
  ctx.restore();
  ctx.strokeStyle = '#ffb340';
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(ax - gr * 0.62, gy); ctx.lineTo(ax - gr * 0.18, gy); ctx.lineTo(ax, gy + gr * 0.16);
  ctx.lineTo(ax + gr * 0.18, gy); ctx.lineTo(ax + gr * 0.62, gy);
  ctx.stroke();
  ctx.strokeStyle = '#3d4656';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(ax, gy, gr, 0, Math.PI * 2); ctx.stroke();
  gauge(ctx, startX + spacing * 2, gy, gr, 'ALTITUDE FT', feet, 0, 12000, '', false);
  gauge(ctx, startX + spacing * 3, gy, gr, 'HEADING', wrapDeg(s.heading), 0, 360, '°', false);
  gauge(ctx, startX + spacing * 4, gy, gr, 'VERT FT/MIN', fpm, -2000, 2000, '', false);
  gauge(ctx, startX + spacing * 5, gy, gr, 'THROTTLE %', s.throttle * 100, 0, 100, '', false);

  // Gear lights + beacon count on the panel.
  const lx = W * 0.085;
  ctx.font = `700 ${15 * u}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#9fb2c9';
  ctx.fillText('SKIS', lx, gy - 34 * u);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = s.gearT > 0.9 ? '#2ee66b' : s.gearT < 0.1 ? '#39424f' : '#ffb340';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = s.gearT > 0.9 ? 10 : 0;
    ctx.beginPath();
    ctx.arc(lx + 12 * u + i * 30 * u, gy - 8 * u, 9 * u, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#9fb2c9';
  ctx.fillText(`BEACONS ${gatesDone}/${mission.gates.length}`, lx, gy + 34 * u);
  // Yoke.
  ctx.strokeStyle = '#11141a';
  ctx.lineWidth = 13 * u;
  ctx.beginPath();
  ctx.arc(W / 2, H * 1.07, 74 * u, Math.PI * 1.15, Math.PI * 1.85);
  ctx.stroke();
}

// ---- HUD -------------------------------------------------------------------

function tape(ctx, x, y, w, h, value, label, unit, step, fmt) {
  ctx.fillStyle = 'rgba(10,18,30,0.62)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(160,200,240,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.clip();
  const pxPerUnit = h / (step * 6);
  const base = Math.floor(value / step) * step;
  ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let v = base - step * 4; v <= base + step * 4; v += step) {
    const ty = y + h / 2 - (v - value) * pxPerUnit;
    if (ty < y + 8 || ty > y + h - 8) continue;
    ctx.fillStyle = 'rgba(220,235,250,0.85)';
    ctx.fillRect(x + w - 14, ty - 0.75, 10, 1.5);
    ctx.fillText(fmt(v), x + w / 2 - 6, ty + 4);
  }
  ctx.restore();
  // Current value box.
  ctx.fillStyle = '#0d2c46';
  ctx.beginPath();
  ctx.roundRect(x - 4, y + h / 2 - 17, w + 8, 34, 6);
  ctx.fill();
  ctx.strokeStyle = '#ffc440';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 19px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${fmt(value)}`, x + w / 2, y + h / 2 + 7);
  ctx.font = '700 10px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#9fc6e8';
  ctx.fillText(`${label} ${unit}`, x + w / 2, y - 7);
}

function drawHud(ctx, W, H, g) {
  const s = g.state;
  const mission = g.mission;
  // Compass tape across the top.
  const cw = Math.min(W * 0.52, 640);
  const cx0 = W / 2 - cw / 2;
  ctx.fillStyle = 'rgba(10,18,30,0.62)';
  ctx.beginPath(); ctx.roundRect(cx0, 14, cw, 40, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(160,200,240,0.35)';
  ctx.stroke();
  ctx.save();
  ctx.beginPath(); ctx.roundRect(cx0, 14, cw, 40, 9); ctx.clip();
  const pxPerDeg = cw / 110;
  ctx.textAlign = 'center';
  for (let d = -70; d <= 70; d += 5) {
    const heading = wrapDeg(Math.round((s.heading + d) / 5) * 5);
    const x = W / 2 + angleDiff(heading, s.heading) * pxPerDeg;
    if (x < cx0 + 6 || x > cx0 + cw - 6) continue;
    const major = heading % 30 === 0;
    ctx.fillStyle = 'rgba(220,235,250,0.9)';
    ctx.fillRect(x - 0.75, 14, 1.5, major ? 13 : 7);
    if (major) {
      const names = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
      ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(names[heading] ?? String(heading / 10).padStart(2, '0'), x, 45);
    }
  }
  // Next-beacon bearing marker on the compass.
  if (g.nextGate) {
    const rel = angleDiff(g.nextGateBearing, s.heading);
    if (Math.abs(rel) < 54) {
      const x = W / 2 + rel * pxPerDeg;
      ctx.fillStyle = '#ffc440';
      ctx.beginPath();
      ctx.moveTo(x, 52); ctx.lineTo(x - 7, 40); ctx.lineTo(x + 7, 40);
      ctx.closePath(); ctx.fill();
    }
  }
  ctx.restore();
  ctx.fillStyle = '#ffc440';
  ctx.beginPath();
  ctx.moveTo(W / 2, 58); ctx.lineTo(W / 2 - 8, 46); ctx.lineTo(W / 2 + 8, 46);
  ctx.closePath(); ctx.fill();
  ctx.font = '800 15px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`${String(Math.round(wrapDeg(s.heading))).padStart(3, '0')}°`, W / 2, 76);

  // Speed + altitude tapes.
  tape(ctx, 22, H * 0.3, 76, H * 0.34, s.speed * 1.944, 'SPEED', 'KT', 10, (v) => String(Math.round(v)));
  tape(ctx, W - 98, H * 0.3, 76, H * 0.34, s.alt * 3.281, 'ALT', 'FT', 200, (v) => String(Math.round(v)));

  // Bottom data blocks are chase-view only; the cockpit panel shows them.
  if (g.view !== 'cockpit') {
  // Left-bottom flight data block.
  const bx = 22;
  const by = H - 118;
  ctx.fillStyle = 'rgba(10,18,30,0.62)';
  ctx.beginPath(); ctx.roundRect(bx, by, 196, 96, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(160,200,240,0.35)'; ctx.stroke();
  ctx.textAlign = 'left';
  ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#9fc6e8';
  ctx.fillText('THROTTLE', bx + 12, by + 22);
  ctx.fillStyle = '#22344c';
  ctx.fillRect(bx + 12, by + 30, 150, 10);
  ctx.fillStyle = s.throttle > 0.92 ? '#ff8a3a' : '#ffc440';
  ctx.fillRect(bx + 12, by + 30, 150 * s.throttle, 10);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 14px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`${Math.round(s.throttle * 100)}%`, bx + 166, by + 40);
  ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = s.gearT > 0.9 ? '#2ee66b' : s.gearT < 0.1 ? '#8fa3ba' : '#ffb340';
  ctx.fillText(s.gearT > 0.9 ? '● SKIS DOWN' : s.gearT < 0.1 ? '○ SKIS UP' : '◐ SKIS MOVING', bx + 12, by + 62);
  ctx.fillStyle = '#dbe9f7';
  const vs = Math.round(s.vspeed * 196.85);
  ctx.fillText(`V/S ${vs > 0 ? '+' : ''}${vs} ft/min`, bx + 12, by + 84);

  // Right-bottom: wind + objective.
  const rx = W - 252;
  ctx.fillStyle = 'rgba(10,18,30,0.62)';
  ctx.beginPath(); ctx.roundRect(rx, by, 230, 96, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(160,200,240,0.35)'; ctx.stroke();
  ctx.fillStyle = '#9fc6e8';
  ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`WIND ${String(mission.windFrom).padStart(3, '0')}° / ${mission.windKt} KT`, rx + 12, by + 22);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 15px "Segoe UI", system-ui, sans-serif';
  if (g.nextGate) {
    ctx.fillText(`BEACON ${g.gatesDone + 1}/${mission.gates.length} · ${g.nextGate.label}`, rx + 12, by + 48);
    ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#ffc440';
    ctx.fillText(`${(g.nextGateDist / 1000).toFixed(1)} km · steer ${String(Math.round(g.nextGateBearing)).padStart(3, '0')}°`, rx + 12, by + 72);
  } else {
    ctx.fillText('ALL BEACONS LIT', rx + 12, by + 48);
    ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#2ee66b';
    ctx.fillText('Land on runway 36 / 18', rx + 12, by + 72);
  }
  ctx.fillStyle = '#dbe9f7';
  ctx.font = '700 12px "Segoe UI", system-ui, sans-serif';
  const mm = String(Math.floor(g.elapsed / 60)).padStart(2, '0');
  const ss = String(Math.floor(g.elapsed % 60)).padStart(2, '0');
  ctx.fillText(`SCORE ${g.score} · ${mm}:${ss}`, rx + 12, by + 90);
  }

  drawMinimap(ctx, W, g);

  // Warnings, centre screen where they cannot be missed.
  ctx.textAlign = 'center';
  if (s.stalled) {
    const blink = Math.sin(g.time * 10) > -0.2;
    if (blink) {
      ctx.fillStyle = 'rgba(190,30,20,0.88)';
      ctx.beginPath(); ctx.roundRect(W / 2 - 130, H * 0.2, 260, 46, 9); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 27px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('⚠ STALL', W / 2, H * 0.2 + 33);
    }
  } else if (s.airborne && !s.gear && s.alt - cachedHeight(s.x, s.y) < 170 && g.gatesDone >= mission.gates.length) {
    ctx.fillStyle = 'rgba(160,100,10,0.88)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 150, H * 0.2, 300, 42, 9); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('SKIS UP — PRESS G', W / 2, H * 0.2 + 30);
  }
  if (g.message && g.time - g.messageT < 2.6) {
    ctx.globalAlpha = clamp(1 - (g.time - g.messageT - 1.9) / 0.7, 0, 1);
    ctx.font = '900 30px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#ffc440';
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 8;
    ctx.fillText(g.message, W / 2, H * 0.3);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }
}

function drawMinimap(ctx, W, g) {
  const size = 148;
  const x0 = W - size - 122; // clear of the altitude tape
  const y0 = 92;
  ctx.fillStyle = 'rgba(10,22,36,0.72)';
  ctx.beginPath(); ctx.roundRect(x0, y0, size, size, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(160,200,240,0.4)';
  ctx.stroke();
  // World window: x -3200..3200, y -900..6400.
  const mapX = (x) => x0 + ((x + 3200) / 6400) * size;
  const mapY = (y) => y0 + size - ((y + 900) / 7300) * size;
  // Lake + strip.
  ctx.fillStyle = '#2e8fa8';
  ctx.beginPath();
  ctx.ellipse(mapX(LAKE.x), mapY(LAKE.y), (LAKE.rx / 6400) * size, (LAKE.ry / 7300) * size, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(mapX(STRIP.x), mapY(STRIP.y0));
  ctx.lineTo(mapX(STRIP.x), mapY(STRIP.y1));
  ctx.stroke();
  // Gates.
  g.mission.gates.forEach((gate, i) => {
    ctx.fillStyle = i < g.gatesDone ? '#2ee66b' : i === g.gatesDone ? '#ffc440' : 'rgba(64,220,200,0.85)';
    ctx.beginPath();
    ctx.arc(mapX(gate.x), mapY(gate.y), i === g.gatesDone ? 5 : 3.4, 0, Math.PI * 2);
    ctx.fill();
  });
  // Aircraft arrow.
  const s = g.state;
  const px = mapX(s.x);
  const py = mapY(s.y);
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(deg2rad(s.heading));
  ctx.fillStyle = '#ff5040';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3.4); ctx.lineTo(-6, 7);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#dbe9f7';
  ctx.font = '800 11px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('N ↑', x0 + 8, y0 + 16);
}

// ---- Panels: title / result ------------------------------------------------

function panel(ctx, W, H, w, h) {
  const x = W / 2 - w / 2;
  const y = H / 2 - h / 2;
  ctx.fillStyle = 'rgba(8,16,30,0.78)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(255,196,64,0.55)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  return { x, y };
}

export function drawTitle(ctx, W, H, g) {
  const u = H / 720;
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${64 * u}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText('ALPINE RESCUE FLIGHT', W / 2, H * 0.16);
  ctx.font = `600 ${21 * u}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = '#ffe2a0';
  ctx.fillText('Snow peaks · canyon beacons · one short mountain strip', W / 2, H * 0.16 + 38 * u);
  ctx.shadowBlur = 0;

  const { x, y } = panel(ctx, W, H, Math.min(W * 0.86, 860 * u + 200), 330 * u + 60);
  const pw = Math.min(W * 0.86, 860 * u + 200);
  ctx.textAlign = 'left';
  g.missions.forEach((m, i) => {
    const rowY = y + 44 * u + i * 74 * u;
    const selected = i === g.missionIndex;
    if (selected) {
      ctx.fillStyle = 'rgba(255,196,64,0.16)';
      ctx.beginPath(); ctx.roundRect(x + 18, rowY - 30 * u, pw - 36, 64 * u, 10); ctx.fill();
      ctx.strokeStyle = '#ffc440';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.fillStyle = selected ? '#ffc440' : '#8fa3ba';
    ctx.font = `900 ${24 * u}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(String(i + 1), x + 38, rowY + 4 * u);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${23 * u}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(m.name, x + 76, rowY - 4 * u);
    ctx.font = `500 ${15.5 * u}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillStyle = '#c4d6ea';
    ctx.fillText(`${m.gates.length} beacons · wind ${m.windKt} kt · ${m.time}`, x + 76, rowY + 22 * u);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${20 * u}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText('Press ENTER to fly · 1/2/3 choose sortie · H help', W / 2, y + 330 * u + 34);
  if (g.showHelp) drawHelp(ctx, W, H);
}

function drawHelp(ctx, W, H) {
  const u = H / 720;
  const { x, y } = panel(ctx, W, H, 560 * u + 80, 420 * u);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffc440';
  ctx.font = `900 ${26 * u}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText('HOW TO FLY', x + 34, y + 48 * u);
  ctx.font = `600 ${17 * u}px "Segoe UI", system-ui, sans-serif`;
  KEYS_HELP.forEach(([key, what], i) => {
    const rowY = y + 92 * u + i * 29 * u;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(key, x + 34, rowY);
    ctx.fillStyle = '#c4d6ea';
    ctx.fillText(what, x + 250 * u, rowY);
  });
}

export function drawResult(ctx, W, H, g) {
  const u = H / 720;
  const s = g.state;
  const td = s.touchdown;
  const { x, y } = panel(ctx, W, H, 620 * u + 80, 440 * u);
  const pw = 620 * u + 80;
  ctx.textAlign = 'center';
  if (s.crashed) {
    ctx.fillStyle = '#ff6a5a';
    ctx.font = `900 ${40 * u}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText('SORTIE LOST', W / 2, y + 66 * u);
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 ${19 * u}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(s.crashed, W / 2, y + 108 * u);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${38 * u}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText('RESCUE COMPLETE', W / 2, y + 62 * u);
    // Grade medallion.
    const mx = W / 2;
    const my = y + 140 * u;
    const grad = ctx.createRadialGradient(mx - 14 * u, my - 16 * u, 6, mx, my, 52 * u);
    grad.addColorStop(0, '#ffe9a8');
    grad.addColorStop(1, '#d99a1e');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(mx, my, 50 * u, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff3cf';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#5a3d05';
    ctx.font = `900 ${56 * u}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(td ? td.grade : '—', mx, my + 20 * u);
  }
  ctx.font = `600 ${18 * u}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = '#dbe9f7';
  const lines = [
    `Beacons lit: ${g.gatesDone} / ${g.mission.gates.length}`,
    td ? `Touchdown sink ${td.sink.toFixed(1)} m/s · centreline ${td.centreline.toFixed(1)} m · ${Math.round(td.speed * 1.944)} kt` : 'No touchdown recorded',
    td ? (td.overStrip ? (td.inZone ? 'In the touchdown zone' : 'On the strip, outside the zone') : 'Off-strip arrival') : '',
    `Sortie score: ${g.score}`,
  ].filter(Boolean);
  lines.forEach((line, i) => ctx.fillText(line, W / 2, y + (232 + i * 34) * u));
  ctx.fillStyle = '#ffc440';
  ctx.font = `800 ${20 * u}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText('ENTER fly again · ESC sortie board', W / 2, y + 404 * u);
  void x; void pw;
}

// ---- Whole frame -----------------------------------------------------------

export function drawFrame(ctx, W, H, g) {
  const pal = PALETTES[g.mission.time];
  const s = g.state;
  const cam = makeCamera(s, g.view);
  const proj = new Projector(cam, W, H);
  const lit = g.mission.time !== 'noon';

  drawSky(ctx, W, H, pal, cam, g.time);
  drawMesh(ctx, proj, pal, cam, 600, 9800, 2500);
  drawMesh(ctx, proj, pal, cam, 150, 2700, 0);

  // Far-to-near object pass.
  const objects = [];
  const add = (x, y, alt, draw) => {
    const p = proj.p(x, y, alt);
    if (p) objects.push({ depth: p.depth, draw: () => draw(p) });
  };
  add(STRIP.x, 460, STRIP.elev, () => drawStrip(ctx, proj, pal, lit, g.time));
  add(-1200, 1700, 1900, () => drawCableCar(ctx, proj, pal, g.time));
  for (const b of BUILDINGS) {
    add(b.x, b.y, cachedHeight(b.x, b.y), () => drawBuilding(ctx, proj, b, pal, lit));
  }
  for (const tree of treesNear(cam.x, cam.y, 2100)) {
    add(tree.x, tree.y, tree.h, (p) => drawTree(ctx, p, tree.size, pal, tree.tone));
  }
  g.mission.gates.forEach((gate, i) => {
    // Only the next three beacons are drawn in the world; the rest live on
    // the minimap, so the valley never fills with overlapping rings.
    if (i < g.gatesDone || i > g.gatesDone + 2) return;
    const state = i === g.gatesDone ? 'next' : 'todo';
    add(gate.x, gate.y, gate.alt, () => drawGate(ctx, proj, gate, i, state, g.time));
  });
  objects.sort((a, b) => b.depth - a.depth);
  for (const o of objects) o.draw();

  drawClouds(ctx, proj, pal, g.time);
  if (g.view === 'chase') {
    drawPlaneShadow(ctx, proj, s);
    drawPlaneChase(ctx, W, H, s, g.time);
  } else {
    drawCockpit(ctx, W, H, s, g.mission, g.gatesDone);
  }

  if (g.phase === 'title') drawTitle(ctx, W, H, g);
  else if (g.phase === 'result') { drawHud(ctx, W, H, g); drawResult(ctx, W, H, g); }
  else drawHud(ctx, W, H, g);
  if (g.phase === 'flying' && g.showHelp) drawHelp(ctx, W, H);
}
