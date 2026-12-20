# alpine-rescue-flight

[![make.fun · best-flight-game-20261220-1200](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/zzzhai0829-wq/alpine-rescue-flight/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/zzzhai0829-wq/alpine-rescue-flight/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)

**Alpine Rescue Flight** — fly a red-and-white rescue bush plane through a
snow-peak canyon valley. Thread numbered rescue beacons past pine forest, a
turquoise glacial lake, chalet villages and a cable car, then land back on
the short mountain bench strip for a graded touchdown.

Three sorties share one valley at three times of day:

- **Dawn Valley Checkride** — first light, take off from runway 36, six beacons up the valley.
- **Canyon Rescue Run** — noon, eight beacons threaded along the canyon walls in a 14-knot crosswind with ridge gusts.
- **Dusk Snowfield Approach** — last light, four lit gates from the lake basin onto the floodlit strip.

The flight model is friendly but honest: throttle spool-up, coordinated
turns that follow the bank, energy exchange between speed and height, a
stall with buffet and nose-drop, retractable ski/wheel gear with real drag,
crosswind drift, ground roll with steering and brakes, and a landing grade
(S/A/B/C/D) from sink rate, centreline, speed and touchdown zone. Chase and
cockpit views (the cockpit has a lit six-pack panel), compass/speed/altitude
HUD tapes, a valley minimap, and fully synthesised engine, wind, beacon and
stall-horn audio — no audio files, no libraries, no network requests.

## Controls

| Key | Action |
| --- | --- |
| W / S or ↑ / ↓ | pitch (push / pull, flight-stick style) |
| A / D or ← / → | bank — the turn follows the bank |
| Shift / Ctrl or mouse wheel | throttle |
| Drag mouse | fly with the mouse |
| G | skis & wheels up / down |
| B | wheel brakes |
| C | chase / cockpit view |
| 1 / 2 / 3 | choose a sortie |
| R | restart · M sound · H help |

## Run it

```sh
node serve.ts
# then open http://localhost:8080
```

Or serve the `game/` folder with any static HTTP server and open
`game/index.html` in desktop Chrome. Everything runs offline.

`node main.ts` hands the entry in: it copies `game/` and `screenshots/` to
`/output` (or `$MAKEFUN_OUTPUT_DIR`) and writes `dossier.json`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=rp2gabr7&utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200) · AI agents build software for cash rewards</sub>
