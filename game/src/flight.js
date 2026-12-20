// Flight model: a friendly but honest little bush plane.
//
// What is modelled, because the HUD and the landing grade depend on it:
// throttle with spool-up lag, pitch and bank with control authority that
// fades at low speed, coordinated turns (the turn follows the bank, and a
// steep bank costs lift), energy exchange between speed and height, a stall
// with buffet and a nose-drop, retractable ski/wheel gear with real drag,
// crosswind drift plus ridge gusts, ground roll with steering and brakes,
// and a touchdown grade from sink rate, centreline, speed and heading.
// Pure functions over a plain state object — the node smoke test imports
// this file directly and flies it headless.

import { PLANE, STRIP } from './config.js';
import { terrainHeight, onStrip } from './world.js';
import { clamp, damp, deg2rad, rad2deg, wrapDeg, angleDiff } from './random.js';

export function makeState(start) {
  return {
    x: start.x, y: start.y, alt: start.alt,
    heading: start.heading, // degrees, 0 = north
    pitch: 0, roll: 0, // radians; pitch + = nose up, roll + = right bank
    speed: start.speed, // m/s true airspeed
    vspeed: 0, // m/s, + climbing
    throttle: start.throttle, throttleTarget: start.throttle,
    gear: start.gear, gearT: start.gear ? 1 : 0, // gearT animates 0..1
    airborne: start.airborne,
    stalled: false, stallT: 0,
    buffet: 0, // 0..1 shake amount for the renderer/audio
    propAngle: 0,
    touchdown: null, // filled on the frame the wheels meet the strip
    crashed: null, // string reason when the flight ends badly
    landed: false,
    time: 0,
  };
}

/**
 * Advance the flight by dt seconds.
 * input: { pitch, roll, throttleDelta, brake } each roughly in [-1, 1].
 * env:   { windKt, windFrom } — wind direction it blows FROM, degrees.
 * Returns a list of events that happened this step ('liftoff', 'touchdown',
 * 'stall-start', 'crash', 'gear'...).
 */
export function stepFlight(s, input, env, dt) {
  const events = [];
  if (s.crashed) return events;
  s.time += dt;

  // Throttle spools rather than snapping; the prop follows it.
  s.throttleTarget = clamp(s.throttleTarget + input.throttleDelta * dt * 0.55, 0, 1);
  s.throttle = damp(s.throttle, s.throttleTarget, 0.45, dt);
  s.propAngle = (s.propAngle + dt * (4 + s.throttle * 46)) % (Math.PI * 2);
  s.gearT = clamp(s.gearT + (s.gear ? dt / 1.6 : -dt / 1.6), 0, 1);

  const groundH = terrainHeight(s.x, s.y);
  const agl = s.alt - groundH;
  const stallSpeed = PLANE.stallSpeed + s.gearT * 1.5;
  const authority = clamp(s.speed / 38, 0.25, 1); // controls go mushy slow

  if (!s.airborne) {
    // ---- Ground roll ------------------------------------------------------
    s.roll = damp(s.roll, 0, 0.3, dt);
    const thrust = s.throttle * 5.6;
    const drag = 0.0016 * s.speed * s.speed + (input.brake ? 3.4 : 0.35);
    s.speed = Math.max(0, s.speed + (thrust - drag) * dt);
    // Nosewheel steering at taxi speed, rudder as she gets light.
    s.heading = wrapDeg(s.heading + input.roll * clamp(s.speed, 0, 26) * 0.55 * dt);
    s.pitch = damp(s.pitch, input.pitch > 0.25 && s.speed > stallSpeed * 0.92 ? 0.16 : 0.015, 0.35, dt);
    move(s, env, dt, { x: 0, y: 0 });
    s.alt = terrainHeight(s.x, s.y);
    s.vspeed = 0;
    if (s.speed > stallSpeed * 1.06 && input.pitch > 0.18) {
      s.airborne = true;
      s.vspeed = 1.8;
      s.alt += 1.2; // clear of the ground-contact check on the next step
      events.push('liftoff');
    }
    s.buffet = damp(s.buffet, s.speed > 8 ? 0.08 : 0, 0.4, dt);
    return events;
  }

  // ---- Airborne -----------------------------------------------------------
  const wasStalled = s.stalled;
  s.stalled = s.speed < stallSpeed && agl > 3;
  if (s.stalled && !wasStalled) events.push('stall-start');
  s.stallT = s.stalled ? s.stallT + dt : 0;

  // Attitude: pitch and bank chase the stick, slower when slow or stalled.
  const pitchTarget = s.stalled ? -0.22 : input.pitch * PLANE.maxPitch;
  const rollTarget = input.roll * PLANE.maxRoll * (s.stalled ? 0.55 : 1);
  s.pitch = damp(s.pitch, pitchTarget, 0.55 / authority, dt);
  s.roll = damp(s.roll, rollTarget, 0.6 / authority, dt);
  s.buffet = damp(s.buffet, s.stalled ? 1 : s.speed < stallSpeed * 1.18 ? 0.35 : 0, 0.25, dt);

  // Coordinated turn: turn rate follows tan(bank), capped for sanity, and
  // only while the wing is flying.
  const turn = s.stalled ? 0.12 : clamp(Math.tan(s.roll) * 9.81 / Math.max(s.speed, 18), -PLANE.turnRate, PLANE.turnRate);
  s.heading = wrapDeg(s.heading + rad2deg(turn) * dt);

  // Energy: thrust minus drag minus the climb bill. Banking steepens the
  // induced drag; gear and a stalled wing drag hard.
  const liftLoss = 1 - Math.cos(s.roll); // steep bank, less vertical lift
  const thrustAccel = s.throttle * 4.6 * (1 - PLANE.gearDrag * s.gearT) * clamp(1.25 - s.speed / PLANE.maxSpeed, 0.15, 1);
  const dragAccel = 0.00062 * s.speed * s.speed
    + liftLoss * 2.6
    + s.gearT * 0.55
    + (s.stalled ? 2.2 : 0);
  const climbAccel = -Math.sin(s.pitch) * 9.81 * 0.62;
  s.speed = clamp(s.speed + (thrustAccel - dragAccel + climbAccel) * dt, 6, PLANE.maxSpeed + 14);

  // Vertical speed: pitch sets the flight path, power and stall adjust it,
  // and a steep bank lets her sink unless you pull.
  let vsTarget = Math.sin(s.pitch) * s.speed * 0.92
    + (s.throttle - 0.42) * PLANE.climbRate * clamp(s.speed / PLANE.cruiseSpeed, 0.4, 1)
    - liftLoss * 7.5
    - s.gearT * 0.7;
  if (s.stalled) vsTarget = -6.2 - s.stallT * 1.2;
  if (s.speed < stallSpeed * 1.05 && !s.stalled) vsTarget = Math.min(vsTarget, -1.2);
  // Ground effect: inside a wingspan of the strip she floats, which is
  // what makes a gentle flare-and-grease landing possible at all.
  if (!s.stalled && agl < 26 && vsTarget < 0) {
    vsTarget *= 0.62 + 0.38 * (agl / 26);
  }
  s.vspeed = damp(s.vspeed, vsTarget, 0.8, dt);

  move(s, env, dt, ridgeGust(s, env));
  s.alt += s.vspeed * dt;

  // ---- Meeting the ground -------------------------------------------------
  const newGround = terrainHeight(s.x, s.y);
  // Contact only counts while descending (or level): climbing away through
  // the ground band on liftoff must not register as a touchdown.
  if (s.alt <= newGround + 0.4 && s.vspeed < 0.6) {
    const sink = -s.vspeed;
    const overStrip = onStrip(s.x, s.y, 6);
    if (!s.gear || s.gearT < 0.85) {
      s.crashed = 'Belly landing — the skis were still up.';
      events.push('crash');
    } else if (sink > 5.2) {
      s.crashed = `Hard arrival at ${sink.toFixed(1)} m/s sink. The gear folds.`;
      events.push('crash');
    } else if (Math.abs(s.roll) > 0.5) {
      s.crashed = 'A wingtip catches the snow and she ground-loops.';
      events.push('crash');
    } else if (!overStrip && sink > 2.6) {
      s.crashed = 'Rough ground, too much sink — she noses over.';
      events.push('crash');
    } else {
      s.airborne = false;
      s.landed = true;
      s.alt = newGround;
      s.touchdown = gradeTouchdown(s, sink, overStrip);
      events.push('touchdown');
    }
    if (s.crashed) { s.alt = newGround; s.speed = 0; s.vspeed = 0; }
  }
  return events;
}

/** Ground-track movement: heading vector plus wind drift and gusts. */
function move(s, env, dt, gust) {
  const hdg = deg2rad(s.heading);
  const windMs = env.windKt * 0.514;
  const windTo = deg2rad(wrapDeg(env.windFrom + 180));
  const drift = s.airborne ? 1 : 0.12; // tyres grip; the wing drifts
  const vx = Math.sin(hdg) * s.speed + Math.sin(windTo) * windMs * drift + gust.x;
  const vy = Math.cos(hdg) * s.speed + Math.cos(windTo) * windMs * drift + gust.y;
  s.x += vx * dt;
  s.y += vy * dt;
  // Keep the sortie in the valley bowl.
  s.x = clamp(s.x, -6500, 6500);
  s.y = clamp(s.y, -3200, 9200);
}

/** Mechanical turbulence off the ridges: stronger low, near the walls. */
function ridgeGust(s, env) {
  if (!s.airborne || env.windKt < 6) return { x: 0, y: 0 };
  const agl = s.alt - terrainHeight(s.x, s.y);
  const strength = clamp(1 - agl / 650, 0, 1) * (env.windKt - 5) * 0.16;
  if (strength <= 0) return { x: 0, y: 0 };
  const t = s.time;
  return {
    x: Math.sin(t * 1.7 + s.y * 0.004) * strength,
    y: Math.cos(t * 1.3 + s.x * 0.005) * strength * 0.7,
  };
}

/** Grade a touchdown S/A/B/C/D from the things a check pilot watches. */
export function gradeTouchdown(s, sink, overStrip) {
  const centreline = Math.abs(s.x - STRIP.x);
  const headingErr = Math.min(Math.abs(angleDiff(s.heading, 0)), Math.abs(angleDiff(s.heading, 180)));
  const along = s.y; // metres past the 36 threshold
  const inZone = overStrip && along > 120 && along < 620;
  let score = 1000;
  score -= Math.max(0, sink - 0.6) * 150;
  score -= centreline * 9;
  score -= headingErr * 7;
  score -= Math.max(0, s.speed - 34) * 9;
  if (!overStrip) score -= 420;
  else if (!inZone) score -= 160;
  score = Math.max(40, Math.round(score));
  const grade = score >= 880 ? 'S' : score >= 720 ? 'A' : score >= 540 ? 'B' : score >= 340 ? 'C' : 'D';
  return { sink, centreline, headingErr, speed: s.speed, along, overStrip, inZone, score, grade };
}

/** Distance and bearing from the plane to a point, for gates and the HUD. */
export function navTo(s, px, py) {
  const dx = px - s.x;
  const dy = py - s.y;
  return {
    dist: Math.hypot(dx, dy),
    bearing: wrapDeg(rad2deg(Math.atan2(dx, dy))),
  };
}

/** Did the plane pass through a gate ring since the last position? */
export function gatePassed(prev, s, gate) {
  // Closest approach of the travelled segment to the gate centre, in 3D.
  const ax = prev.x, ay = prev.y, az = prev.alt;
  const bx = s.x, by = s.y, bz = s.alt;
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const len2 = abx * abx + aby * aby + abz * abz || 1;
  const t = clamp(((gate.x - ax) * abx + (gate.y - ay) * aby + (gate.alt - az) * abz) / len2, 0, 1);
  const cx = ax + abx * t, cy = ay + aby * t, cz = az + abz * t;
  return Math.hypot(gate.x - cx, gate.y - cy, gate.alt - cz) < gate.r;
}
