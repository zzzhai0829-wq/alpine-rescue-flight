// Keyboard and mouse flight controls.
//
// Stick convention, like a real aeroplane: pull (S / Down) raises the nose,
// push (W / Up) lowers it, A/D bank. The mouse works the same way when
// dragged — pull down to climb. Throttle is Shift/Ctrl or the wheel, held
// keys ramp it. Discrete actions (gear, camera, restart, mission choice)
// are queued as events the main loop drains, so a keypress is never lost
// between frames and screenshot scenes can inject the same events.

export class Input {
  constructor(canvas, onGesture) {
    this.keys = new Set();
    this.events = [];
    this.mouseStick = null; // {pitch, roll} while dragging, else null
    this.wheelThrottle = 0;
    this.canvas = canvas;
    this.onGesture = onGesture;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      this.keys.add(k);
      this.onGesture();
      const discrete = {
        g: 'gear', c: 'camera', r: 'restart', m: 'mute',
        enter: 'confirm', ' ': 'confirm',
        1: 'mission0', 2: 'mission1', 3: 'mission2',
        h: 'help', escape: 'menu',
      };
      if (discrete[k]) this.events.push(discrete[k]);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouseStick = null; });

    let drag = null;
    canvas.addEventListener('pointerdown', (e) => {
      this.onGesture();
      drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = (e.clientX - drag.x) / 220;
      const dy = (e.clientY - drag.y) / 220;
      // Pull down (dy > 0) = nose up, exactly like a stick.
      this.mouseStick = {
        roll: clampInput(dx),
        pitch: clampInput(dy),
      };
    });
    const endDrag = () => { drag = null; this.mouseStick = null; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.onGesture();
      this.wheelThrottle += e.deltaY < 0 ? 0.09 : -0.09;
    }, { passive: false });
  }

  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Current stick + throttle command for the flight model. */
  sample() {
    const k = this.keys;
    let pitch = 0;
    let roll = 0;
    if (k.has('s') || k.has('arrowdown')) pitch += 1;
    if (k.has('w') || k.has('arrowup')) pitch -= 1;
    if (k.has('d') || k.has('arrowright')) roll += 1;
    if (k.has('a') || k.has('arrowleft')) roll -= 1;
    if (this.mouseStick) {
      pitch = this.mouseStick.pitch;
      roll = this.mouseStick.roll;
    }
    let throttleDelta = this.wheelThrottle;
    this.wheelThrottle = 0;
    if (k.has('shift')) throttleDelta += 1;
    if (k.has('control')) throttleDelta -= 1;
    return {
      pitch,
      roll,
      throttleDelta,
      brake: k.has('b'),
    };
  }
}

function clampInput(v) {
  return v < -1 ? -1 : v > 1 ? 1 : v;
}
