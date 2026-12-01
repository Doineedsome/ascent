# Ascent

A small, minimalist climb-the-tower platformer. Three levels, no assets, no build step.

Run, jump, and wall-jump your way to the goal ring.

## Play it

Open `index.html` in a browser. That's it — no server, no install, no npm.

If you'd rather serve it (needed if you ever add real image/audio assets):

```
python3 -m http.server 8000
# then visit http://localhost:8000
```

### Controls

| Key | |
|---|---|
| `←` `→` | move |
| `Space` | jump (hold for higher) |
| `R` | restart level |

Momentum into a wall while falling to slide, then jump to kick off it. Short taps give
short hops — the jump height is variable, so holding `Space` matters.

## How it's built

One HTML file, one JS file, plus [Phaser 3.90](https://phaser.io) vendored into
`vendor/phaser.min.js`. Everything on screen is drawn procedurally at runtime (rounded
rects, triangles, a dot grid), so there are no image files to load and no build step to
run. WebGL or Canvas — Phaser picks.

```
index.html          page shell + styling
game.js             all the game: scenes, physics, level data
tools/verify.js     level playability checker (see below)
vendor/phaser.min.js
```

### Game feel

The physics constants sit at the top of `game.js` under `--- feel ---`. The jump is
deliberately generous: a **153px apex** (4.8 tiles) and **260px/s** top speed. On top of
that:

- **Variable jump height** — release `Space` early and the ascent is cut to 42%.
- **Coyote time** (100ms) — you can still jump just after walking off a ledge.
- **Jump buffering** (120ms) — pressing jump slightly before landing still counts.
- **Wall slide + wall jump** — 100px/s slide, 300px/s kick-away.

These four are the difference between "controls feel sloppy" and "controls feel good".
Tune the constants and it changes the whole game.

### Levels

Levels are ASCII maps in `LEVELS` in `game.js`:

```
#  solid tile        ^  spikes (kill)
o  goal              P  spawn point
.  empty
```

Each row must be the same length, and the map should be at least 26 tiles wide and 14
tall so the camera has something to scroll. A tile is 32px.

## Editing levels? Read this first

There's a trap in tile-based platformers that cost me three level rewrites, so it's
worth 30 seconds:

> A platform one **3 tiles above** another and **horizontally adjacent** to it is
> unreachable in practice. Your character's head hits its underside.

The gap between the lower surface and the ceiling is only 96px, and the character is
24px tall — so you have ~40px of head clearance and you bonk. You can only get up by
approaching the step from *outside* the platform's footprint, which needs room.

The rule this game is built on:

| vertical step | minimum horizontal gap (edge to edge) |
|---|---|
| 3 tiles (96px) | 64px — 2 tiles |
| 2 tiles (64px) | 0px is fine, but 64px feels better |

All current levels use 3-tile steps with exactly 64px gaps. It plays comfortably and
every hop has 13-27 valid jump timings out of 77 tested.

### Check your level is actually beatable

`tools/verify.js` drives the real game physics and proves every jump works. Open the
game, open the browser console, paste the whole file in, then:

```js
await verifyLevels()              // all levels
await verifyLevels({ only: 2 })   // just level 3 (0-indexed)
```

It reads the platform surfaces straight out of the running scene, so it needs no
configuration. It takes over the game loop and stubs rendering to step thousands of
frames per second, then restores everything. Output looks like:

```
LEVEL 3 "The Climb"   PASS   (goal reachable: true)
    928 -> 832   R    27/77 timings
    832 -> 736   R    26/77 timings
    736 -> 640   L    26/77 timings          <- L/R is the direction of the hop
    ...
```

A hop with `0/77` is unreachable — usually the bonking-your-head problem above. Full
report takes about two seconds.

`window.ascent` is the live `Phaser.Game` instance, so you can poke at it from the
console (`window.ascent.scene.getScenes(true)[0].player`) while tuning the feel.

## Adding a level

1. Add a `{ name, map }` entry to `LEVELS`.
2. Keep every row the same length.
3. Run `await verifyLevels({ only: <index> })`.
