// Alpine Rescue Flight — missions, palettes and tuning constants.
//
// The valley runs north from the mountain strip at the origin. Coordinates are
// metres: +x east, +y north, altitude above sea level. The strip sits on a
// bench at 1,450 m; the snow peaks either side rise past 3,200 m, a turquoise
// glacial lake fills the basin to the north-east, and pine forest clothes
// everything below the snowline. Three rescue sorties share that one valley
// at three times of day, so the light — not the map — is what changes.

export const STRIP = {
  // Runway 36/18 on the bench: threshold at y=0, far end at y=920.
  x: 0,
  y0: 0,
  y1: 920,
  width: 34,
  elev: 1450, // metres AMSL
  heading: 0, // degrees, runway 36
};

export const LAKE = { x: 2350, y: 4300, rx: 1250, ry: 820, elev: 1478 };

export const PLANE = {
  stallSpeed: 21, // m/s, clean; gear down adds a little
  cruiseSpeed: 58,
  maxSpeed: 86,
  maxRoll: 1.05, // rad, about 60 degrees of bank
  maxPitch: 0.42,
  turnRate: 0.62, // rad/s at full coordinated bank
  climbRate: 11, // m/s at full power, best climb speed
  sinkRate: 4.2, // m/s power-off glide sink at best glide
  gearDrag: 0.16, // fraction of thrust eaten by the skis/wheels
};

export const MISSIONS = [
  {
    id: 'dawn-checkride',
    name: 'Dawn Valley Checkride',
    brief: 'First light on the peaks. Roll down runway 36, climb out over the pine flats and thread six rescue beacons up the valley, then bring her back to the bench.',
    time: 'dawn',
    windKt: 4,
    windFrom: 320,
    start: { x: 0, y: 90, alt: STRIP.elev, heading: 0, speed: 0, throttle: 0, gear: true, airborne: false },
    gates: [
      { x: 0, y: 1500, alt: 1620, r: 95, label: 'Climb-out' },
      { x: -650, y: 2450, alt: 1780, r: 95, label: 'Pine flats' },
      { x: -1250, y: 3450, alt: 1960, r: 100, label: 'West wall' },
      { x: -500, y: 4450, alt: 2050, r: 100, label: 'Glacier gate' },
      { x: 700, y: 4200, alt: 1980, r: 100, label: 'Lake turn' },
      { x: 450, y: 2600, alt: 1800, r: 95, label: 'Downwind' },
    ],
    parSeconds: 300,
  },
  {
    id: 'canyon-rescue',
    name: 'Canyon Rescue Run',
    brief: 'A climber is signalling from the east wall. Eight beacons thread the canyon in a 14-knot crosswind — stay off the rock, mind the gusts off the ridge, and land back on the bench.',
    time: 'noon',
    windKt: 14,
    windFrom: 250,
    start: { x: -300, y: 1900, alt: 1900, heading: 18, speed: 52, throttle: 0.72, gear: false, airborne: true },
    gates: [
      { x: 350, y: 2750, alt: 1920, r: 90, label: 'Canyon mouth' },
      { x: 1150, y: 3400, alt: 2010, r: 90, label: 'East wall' },
      { x: 1750, y: 4150, alt: 2120, r: 95, label: 'Signal mirror' },
      { x: 1050, y: 4850, alt: 2240, r: 95, label: 'High cirque' },
      { x: -150, y: 5050, alt: 2280, r: 100, label: 'Col crossing' },
      { x: -1150, y: 4400, alt: 2140, r: 95, label: 'West shoulder' },
      { x: -1050, y: 3300, alt: 1960, r: 90, label: 'Timberline' },
      { x: -350, y: 2250, alt: 1820, r: 90, label: 'Homeward' },
    ],
    parSeconds: 360,
  },
  {
    id: 'dusk-approach',
    name: 'Dusk Snowfield Approach',
    brief: 'Last light, snow starting to fall. Four lit gates line you up from the lake basin onto the floodlit bench strip. Gear down early, watch the sink, grease it on.',
    time: 'dusk',
    windKt: 7,
    windFrom: 350,
    start: { x: 650, y: 4700, alt: 2150, heading: 196, speed: 50, throttle: 0.55, gear: false, airborne: true },
    gates: [
      { x: 420, y: 3850, alt: 1980, r: 95, label: 'Lake gate' },
      { x: 180, y: 3050, alt: 1840, r: 90, label: 'Pine gate' },
      { x: 60, y: 2280, alt: 1710, r: 85, label: 'Bench gate' },
      { x: 0, y: 1620, alt: 1605, r: 80, label: 'Final gate' },
    ],
    parSeconds: 240,
  },
];

// Sky / light palettes per time of day. The renderer lerps nothing — each
// mission is one fixed, postcard moment, which keeps screenshots honest.
export const PALETTES = {
  dawn: {
    skyTop: '#2e4a7a', skyMid: '#7fa6cf', skyLow: '#f6c98b', horizon: '#ffd9a3',
    sun: '#fff3cf', sunGlow: 'rgba(255,190,110,0.55)', sunAz: 78, sunEl: 9,
    fog: 'rgba(238,205,175,', fogDensity: 0.000038,
    snowLit: '#ffffff', snowShade: '#aec6e6', rock: '#7d828e', rockDark: '#565b68',
    pine: '#234d3a', pineDark: '#17382a', meadow: '#74955c', meadowDry: '#93a468',
    lake: '#2e8fa8', lakeShine: '#bfeaf2', cloud: 'rgba(255,240,225,0.85)',
    ambient: 0.92, stars: 0,
  },
  noon: {
    skyTop: '#1f5fa8', skyMid: '#4f97d6', skyLow: '#bfe0f2', horizon: '#e3f2fa',
    sun: '#ffffff', sunGlow: 'rgba(255,255,230,0.5)', sunAz: 168, sunEl: 52,
    fog: 'rgba(205,228,244,', fogDensity: 0.00004,
    snowLit: '#ffffff', snowShade: '#d3e2f2', rock: '#868c99', rockDark: '#5f6572',
    pine: '#1f5c3d', pineDark: '#143f2a', meadow: '#639c50', meadowDry: '#8aa45e',
    lake: '#1d87a8', lakeShine: '#d6f4fa', cloud: 'rgba(255,255,255,0.92)',
    ambient: 1.0, stars: 0,
  },
  dusk: {
    skyTop: '#1b2450', skyMid: '#4a4a86', skyLow: '#c96a7a', horizon: '#f2a56b',
    sun: '#ffb37a', sunGlow: 'rgba(255,140,90,0.6)', sunAz: 272, sunEl: 3,
    fog: 'rgba(150,110,140,', fogDensity: 0.00007,
    snowLit: '#f4e9f2', snowShade: '#9aa3cc', rock: '#625e7c', rockDark: '#44415c',
    pine: '#1c3d33', pineDark: '#122a24', meadow: '#567550', meadowDry: '#75855c',
    lake: '#2a6d94', lakeShine: '#f2b98a', cloud: 'rgba(240,200,210,0.8)',
    ambient: 0.78, stars: 90,
  },
};

export const KEYS_HELP = [
  ['W / S or ↑ / ↓', 'pitch (nose down / up, flight-stick style)'],
  ['A / D or ← / →', 'bank left / right — the turn follows the bank'],
  ['Shift / Ctrl', 'throttle up / down (or mouse wheel)'],
  ['G', 'skis & wheels up / down'],
  ['B', 'wheel brakes on the ground'],
  ['C', 'chase view / cockpit view'],
  ['Drag mouse', 'fly with the mouse — push, pull, bank'],
  ['1 / 2 / 3', 'choose a sortie'],
  ['R', 'restart the sortie'],
  ['M', 'sound on / off'],
  ['Enter', 'take off / fly the selected sortie'],
];
