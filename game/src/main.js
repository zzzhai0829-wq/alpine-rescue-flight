// Alpine Rescue Flight — game orchestration.
//
// Three rescue sorties over one snow-peak valley: take off (or start
// airborne), thread the numbered rescue beacons in order, then land back on
// the bench strip for a graded touchdown. This module owns the phase machine
// (title / flying / result), scoring, event wiring between the flight model,
// renderer, input and synth audio, and the deterministic ?shot= scenes the
// entry screenshots are taken from — real renders of this same code, frozen
// at hand-picked moments so every screenshot is reproducible.

import { MISSIONS } from './config.js';
import { makeState, stepFlight, navTo, gatePassed } from './flight.js';
import { drawFrame } from './render.js';
import { Input } from './input.js';
import { FlightAudio } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const audio = new FlightAudio();

const game = {
  missions: MISSIONS,
  missionIndex: 0,
  mission: MISSIONS[0],
  state: makeState(MISSIONS[0].start),
  phase: 'title', // title | flying | result
  view: 'chase', // chase | cockpit
  gatesDone: 0,
  score: 0,
  elapsed: 0,
  time: 0,
  message: '',
  messageT: -10,
  showHelp: false,
  nextGate: null,
  nextGateDist: 0,
  nextGateBearing: 0,
  stallHornT: 0,
  finishedAt: 0,
};

function say(text) {
  if (statusEl) statusEl.textContent = text;
}

function loadMission(index, phase = 'flying') {
  game.missionIndex = index;
  game.mission = MISSIONS[index];
  game.state = makeState(game.mission.start);
  game.phase = phase;
  game.gatesDone = 0;
  game.score = 0;
  game.elapsed = 0;
  game.message = '';
  game.view = 'chase';
  updateNav();
  say(`${game.mission.name}. ${game.mission.brief}`);
}

function updateNav() {
  const gate = game.mission.gates[game.gatesDone] ?? null;
  game.nextGate = gate;
  if (gate) {
    const nav = navTo(game.state, gate.x, gate.y);
    game.nextGateDist = nav.dist;
    game.nextGateBearing = nav.bearing;
  }
}

function flash(message) {
  game.message = message;
  game.messageT = game.time;
}

function finishSortie() {
  const s = game.state;
  if (s.touchdown) {
    game.score += s.touchdown.score;
    const timeBonus = Math.max(0, Math.round((game.mission.parSeconds - game.elapsed) * 1.5));
    if (game.gatesDone >= game.mission.gates.length) game.score += timeBonus;
    audio.fanfare(s.touchdown.grade);
    say(`Landed. Grade ${s.touchdown.grade}. Score ${game.score}.`);
  } else if (s.crashed) {
    audio.crashNoise();
    say(`Sortie lost. ${s.crashed}`);
  }
  game.phase = 'result';
  game.finishedAt = game.time;
}

function handleEvents(events) {
  const s = game.state;
  for (const ev of events) {
    if (ev === 'liftoff') flash('AIRBORNE — CLIMB OUT');
    if (ev === 'stall-start') flash('STALL — NOSE DOWN');
    if (ev === 'touchdown') {
      audio.touchdownThump(s.touchdown.sink);
      if (game.gatesDone >= game.mission.gates.length || s.time > 20) finishSortie();
      else flash('TOUCHDOWN — ROLL OUT OR GO AROUND');
    }
    if (ev === 'crash') finishSortie();
  }
}

function handleDiscrete(events) {
  for (const ev of events) {
    if (ev.startsWith('mission')) {
      loadMission(Number(ev.slice(7)), game.phase === 'title' ? 'title' : 'flying');
      if (game.phase === 'title') game.state = makeState(game.mission.start);
    } else if (ev === 'confirm') {
      if (game.phase === 'title') loadMission(game.missionIndex, 'flying');
      else if (game.phase === 'result') loadMission(game.missionIndex, 'flying');
    } else if (ev === 'restart') {
      loadMission(game.missionIndex, 'flying');
    } else if (ev === 'menu') {
      loadMission(game.missionIndex, 'title');
    } else if (ev === 'gear' && game.phase === 'flying') {
      game.state.gear = !game.state.gear;
      audio.gearClunk();
      flash(game.state.gear ? 'SKIS COMING DOWN' : 'SKIS COMING UP');
    } else if (ev === 'camera') {
      game.view = game.view === 'chase' ? 'cockpit' : 'chase';
      flash(game.view === 'cockpit' ? 'COCKPIT VIEW' : 'CHASE VIEW');
    } else if (ev === 'mute') {
      audio.setMuted(!audio.muted);
      flash(audio.muted ? 'SOUND OFF' : 'SOUND ON');
    } else if (ev === 'help') {
      game.showHelp = !game.showHelp;
    }
  }
}

const input = new Input(canvas, () => audio.ensure());

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

// ---- Deterministic screenshot scenes ---------------------------------------
// ?shot=takeoff|canyon|cockpit|landing freezes the sim at a composed moment
// of real gameplay (same state objects, same renderer) for the entry's
// screenshots. Normal play never takes this path.

function setupShot(name) {
  if (name === 'takeoff') {
    loadMission(0, 'flying');
    Object.assign(game.state, {
      x: 0, y: 430, alt: 1450 + 16, heading: 2, pitch: 0.13, roll: 0.04,
      speed: 33, vspeed: 3.4, throttle: 1, throttleTarget: 1,
      gear: true, gearT: 1, airborne: true, time: 14,
    });
    game.elapsed = 14;
    game.score = 0;
    game.time = 12.4;
  } else if (name === 'canyon') {
    loadMission(1, 'flying');
    game.gatesDone = 0;
    Object.assign(game.state, {
      x: -260, y: 1980, alt: 1960, heading: 17, pitch: 0.05, roll: 0.38,
      speed: 54, vspeed: 1.8, throttle: 0.78, throttleTarget: 0.78,
      gear: false, gearT: 0, airborne: true, time: 42,
    });
    game.elapsed = 42;
    game.score = 0;
    game.time = 40.2;
  } else if (name === 'cockpit') {
    loadMission(2, 'flying');
    game.gatesDone = 3;
    game.view = 'cockpit';
    Object.assign(game.state, {
      x: 30, y: 2160, alt: 1695, heading: 183, pitch: -0.06, roll: -0.05,
      speed: 34, vspeed: -3.1, throttle: 0.34, throttleTarget: 0.34,
      gear: true, gearT: 1, airborne: true, time: 150,
    });
    game.elapsed = 150;
    game.score = 750;
    game.time = 88.6;
  } else if (name === 'landing') {
    loadMission(0, 'result');
    game.gatesDone = 6;
    Object.assign(game.state, {
      x: 1.2, y: 392, alt: 1450, heading: 1, pitch: 0.02, roll: 0,
      speed: 13, vspeed: 0, throttle: 0.08, throttleTarget: 0.08,
      gear: true, gearT: 1, airborne: false, landed: true, time: 238,
      touchdown: {
        sink: 0.7, centreline: 1.2, headingErr: 1, speed: 29,
        along: 392, overStrip: true, inZone: true, score: 941, grade: 'S',
      },
    });
    game.elapsed = 238;
    game.score = 1500 + 941 + 93;
    game.time = 130.5;
  } else if (name === 'title') {
    loadMission(0, 'title');
    Object.assign(game.state, {
      x: -260, y: 1750, alt: 1930, heading: 24, pitch: 0.04, roll: 0.3,
      speed: 52, vspeed: 1.2, throttle: 0.74, throttleTarget: 0.74,
      gear: false, gearT: 0, airborne: true, time: 30,
    });
    game.time = 20.0;
  } else {
    return false;
  }
  updateNav();
  return true;
}

const shotName = new URLSearchParams(window.location.search).get('shot');
const shotMode = shotName ? setupShot(shotName) : false;

// ---- Main loop --------------------------------------------------------------

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (!shotMode) {
    game.time += dt;
    handleDiscrete(input.drainEvents());
    if (game.phase === 'flying') {
      game.elapsed += dt;
      const prev = { x: game.state.x, y: game.state.y, alt: game.state.alt };
      const events = stepFlight(game.state, input.sample(), game.mission, dt);
      handleEvents(events);
      // Beacon threading.
      const gate = game.mission.gates[game.gatesDone];
      if (gate && game.state.airborne && gatePassed(prev, game.state, gate)) {
        game.gatesDone += 1;
        game.score += 250;
        audio.gateChime(game.gatesDone);
        flash(game.gatesDone >= game.mission.gates.length
          ? 'ALL BEACONS LIT — LAND ON THE STRIP'
          : `BEACON ${game.gatesDone} LIT  +250`);
        say(`Beacon ${game.gatesDone} of ${game.mission.gates.length} lit.`);
      }
      if (game.state.stalled && game.time - game.stallHornT > 0.9) {
        game.stallHornT = game.time;
        audio.stallHorn();
      }
      updateNav();
    } else if (game.phase === 'title') {
      // Attract mode: the rescue plane cruises the valley behind the board.
      const s = game.state;
      s.heading = (s.heading + dt * 2.2) % 360;
      s.roll = Math.sin(game.time * 0.35) * 0.32;
      s.pitch = Math.sin(game.time * 0.5) * 0.05;
      const hdg = (s.heading * Math.PI) / 180;
      s.x += Math.sin(hdg) * s.speed * dt;
      s.y += Math.cos(hdg) * s.speed * dt;
      if (s.y > 5200 || Math.abs(s.x) > 2600) loadMission(game.missionIndex, 'title');
      updateNav();
    }
    audio.update(game.state);
  }

  drawFrame(ctx, canvas.width, canvas.height, game);
}
requestAnimationFrame(frame);
say('Alpine Rescue Flight. Press Enter to fly the Dawn Valley Checkride, or 1, 2, 3 to choose a sortie.');
