/* Ascent — a small platformer.
   Plain script (no modules) so it runs from file:// with no server. */

const TILE = 32;
const VIEW_W = 800;
const VIEW_H = 450;

const C = {
  tile: 0x1b2028,
  tileTop: 0x333c4d,
  player: 0x5eead4,
  hazard: 0xef4444,
  goal: 0xf5f7fa,
  ink: '#48515f',
  inkDim: '#333b47',
  dots: 0x161c24,
};

// --- feel ------------------------------------------------------------------
const GRAVITY       = 1600;
const RUN_MAX       = 260;
const RUN_ACCEL     = 2800;
const AIR_ACCEL     = 1900;
const GROUND_DRAG   = 2600;
const AIR_DRAG      = 300;
const JUMP_V        = -700;   // ~153px apex = 4.8 tiles
const JUMP_CUT      = 0.42;   // release early => shorter hop
const COYOTE        = 0.10;   // seconds of grace after leaving a ledge
const BUFFER        = 0.12;   // seconds a jump press stays queued
const WALL_SLIDE    = 100;    // max fall speed while sliding
const WALL_JUMP_X   = 300;
const WALL_JUMP_Y   = -640;
const WALL_LOCK     = 0.14;   // no air control right after a wall jump

// --- levels ----------------------------------------------------------------
// '#' solid   '^' spikes   'o' goal   'P' spawn
const LEVELS = [
  {
    name: 'Warm Up',
    map: [
      '..........................',
      '..........................',
      '.......................o..',
      '.....................####.',
      '..........................',
      '...............####.......',
      '..........................',
      '..........................',
      '.........#####............',
      '..........................',
      '..........................',
      '...####...................',
      '..........................',
      '.P......^^......^^........',
      '##########################',
    ],
  },
  {
    name: 'Overhang',
    map: [
      '..........................',
      '..........................',
      '..........................',
      '..................o.......',
      '.................#####....',
      '..........................',
      '..........................',
      '..........#####...........',
      '..........................',
      '..........................',
      '....####..................',
      '..........................',
      '..........................',
      '..........#####...........',
      '..........................',
      '..........................',
      '....####..................',
      '..........................',
      '.P......^^.........^^.....',
      '##########################',
    ],
  },
  {
    name: 'The Climb',
    map: [
      '..........................',
      '..................o.......',
      '.................####.....',
      '..........................',
      '..........................',
      '..........#####...........',
      '..........................',
      '..........................',
      '....####..................',
      '..........................',
      '..........................',
      '..........#####...........',
      '..........................',
      '..........................',
      '..######..................',
      '..........................',
      '..........................',
      '..........####............',
      '..........................',
      '..........................',
      '...#####..................',
      '..........................',
      '..........................',
      '..........#####...........',
      '..........................',
      '..........................',
      '....####..................',
      '..........................',
      '.P......^^.........^^.....',
      '##########################',
    ],
  },
];

// step `cur` toward `target` by at most `step`, without overshooting
function approach(cur, target, step) {
  if (cur < target) return Math.min(cur + step, target);
  if (cur > target) return Math.max(cur - step, target);
  return target;
}

function fmt(ms) {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0');
}

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

// --- text helper -----------------------------------------------------------
function label(scene, x, y, text, size, color, origin) {
  return scene.add
    .text(x, y, text, { fontFamily: MONO, fontSize: size + 'px', color: color })
    .setOrigin(origin === undefined ? 0 : origin, origin === undefined ? 0 : origin)
    .setScrollFactor(0)
    .setDepth(20);
}

// ===========================================================================
class Menu extends Phaser.Scene {
  constructor() { super('menu'); }

  create() {
    this.cameras.main.setBackgroundColor(0x06080a);
    FX.dots(this);

    label(this, VIEW_W / 2, VIEW_H / 2 - 40, 'ASCENT', 52, '#f5f7fa', 0.5);
    label(this, VIEW_W / 2, VIEW_H / 2 + 20, 'reach the light', 13, C.inkDim, 0.5);

    const start = label(this, VIEW_W / 2, VIEW_H / 2 + 80, 'press  space', 14, '#5eead4', 0.5);
    this.tweens.add({ targets: start, alpha: 0.25, duration: 900, yoyo: true, repeat: -1 });

    label(this, VIEW_W / 2, VIEW_H - 34, '\u2190 \u2192  move      space  jump      r  restart', 12, C.inkDim, 0.5);

    const go = () => {
      this.registry.set('deaths', 0);
      this.registry.set('startedAt', Date.now());
      this.scene.start('play', { level: 0 });
    };
    this.input.keyboard.once('keydown-SPACE', go);
    this.input.keyboard.once('keydown-ENTER', go);
    this.input.keyboard.once('keydown-UP', go);
    this.input.once('pointerdown', go);
  }
}

// ===========================================================================
class Play extends Phaser.Scene {
  constructor() { super('play'); }

  init(data) {
    this.levelIndex = (data && data.level) || 0;
    this.dead = false;
    this.done = false;
    this.wallLock = 0;
    this.coyote = 0;
    this.buffer = 0;
    this.jumpHeld = false;
    this.wasGrounded = false;
    this.elapsed = 0;
  }

  create() {
    if (this.registry.get('deaths') === undefined) {
      this.registry.set('deaths', 0);
      this.registry.set('startedAt', Date.now());
    }

    this.physics.world.gravity.y = GRAVITY;
    this.cameras.main.setBackgroundColor(0x06080a);

    this.buildLevel();
    this.buildPlayer();
    this.buildInput();
    this.buildHud();
    this.buildCamera();

    FX.dots(this);
    this.banner('LEVEL ' + (this.levelIndex + 1) + ' \u2014 ' + LEVELS[this.levelIndex].name);

    this.physics.add.collider(this.player, this.solids);
    this.physics.add.overlap(this.player, this.hazards, () => this.die());
    this.physics.add.overlap(this.player, this.goal, () => this.complete());
  }

  // -- construction ---------------------------------------------------------
  buildLevel() {
    const map = LEVELS[this.levelIndex].map;
    this.cols = map[0].length;
    this.rows = map.length;
    this.worldW = this.cols * TILE;
    this.worldH = this.rows * TILE;

    this.solids = this.physics.add.staticGroup();
    this.hazards = this.physics.add.staticGroup();

    for (let ry = 0; ry < this.rows; ry++) {
      const row = map[ry];
      if (row.length !== this.cols) {
        console.warn('row ' + ry + ' is ' + row.length + ' wide, expected ' + this.cols);
      }
      for (let cx = 0; cx < row.length; cx++) {
        const ch = row[cx];
        const x = cx * TILE + TILE / 2;
        const y = ry * TILE + TILE / 2;
        const above = ry > 0 ? map[ry - 1][cx] : '.';

        if (ch === '#') {
          this.add.rectangle(x, y, TILE, TILE, C.tile).setDepth(1);
          if (above !== '#') {
            this.add.rectangle(x, ry * TILE + 2, TILE, 3, C.tileTop).setDepth(2);
          }
          this.solids.add(this.add.rectangle(x, y, TILE, TILE).setVisible(false));
        } else if (ch === '^') {
          for (let k = 0; k < 2; k++) {
            const sx = cx * TILE + k * 16;
            this.add
              .triangle(sx + 8, ry * TILE + TILE, 0, 15, 16, 15, 8, 0, C.hazard)
              .setDepth(2);
          }
          const hz = this.add.rectangle(x, y, TILE, TILE).setVisible(false);
          this.hazards.add(hz);
        } else if (ch === 'o') {
          const ring = this.add
            .rectangle(x, y, 22, 22, C.goal, 0.08)
            .setStrokeStyle(2, C.goal, 0.9)
            .setDepth(3);
          this.tweens.add({
            targets: ring,
            alpha: { from: 0.45, to: 1 },
            duration: 1100,
            yoyo: true,
            repeat: -1,
            ease: 'Sine.InOut',
          });
          this.goal = this.add.rectangle(x, y, 26, 26).setVisible(false);
          this.physics.add.existing(this.goal, true);
        } else if (ch === 'P') {
          this.spawn = { x: x, y: y + 4 };
        }
      }
    }
    if (this.solids.refresh) this.solids.refresh();
    if (!this.spawn) this.spawn = { x: TILE * 1.5, y: TILE * 1.5 };
  }

  buildPlayer() {
    if (!this.textures.exists('playerTex')) {
      const g = this.add.graphics();
      g.fillStyle(C.player, 1);
      g.fillRoundedRect(0, 0, 18, 24, 5);
      g.generateTexture('playerTex', 18, 24);
      g.destroy();
    }
    this.player = this.physics.add.sprite(this.spawn.x, this.spawn.y, 'playerTex').setDepth(5);
    const b = this.player.body;
    b.setCollideWorldBounds(false);
    b.setMaxVelocity(420, 1100);
  }

  buildInput() {
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.input.keyboard.addCapture([K.SPACE, K.UP, K.DOWN, K.LEFT, K.RIGHT]);
    this.keys = this.input.keyboard.addKeys('LEFT,RIGHT,A,D,SPACE,UP,W,R');
  }

  buildCamera() {
    const cam = this.cameras.main;
    cam.setBounds(0, 0, this.worldW, this.worldH);
    cam.startFollow(this.player, true, 0.16, 0.16);
    cam.setFollowOffset(0, -36);
    cam.fadeIn(250, 6, 8, 10);
  }

  buildHud() {
    this.hudLevel = label(this, 16, 14, 'LEVEL ' + (this.levelIndex + 1), 12, C.ink);
    this.hudTime = label(this, VIEW_W - 16, 14, '0:00.0', 12, C.ink, 1);
    this.hudDeaths = label(this, VIEW_W / 2, 14, '', 12, C.inkDim, 0.5);
  }

  banner(text) {
    const t = label(this, VIEW_W / 2, VIEW_H / 2 - 30, text, 18, '#f5f7fa', 0.5);
    t.setAlpha(0);
    this.tweens.add({ targets: t, alpha: 1, duration: 220, ease: 'Quad.Out' });
    this.tweens.add({
      targets: t,
      alpha: 0,
      delay: 900,
      duration: 420,
      onComplete: () => t.destroy(),
    });
  }

  // -- loop -----------------------------------------------------------------
  update(time, delta) {
    const dt = Math.min(delta, 50) / 1000;
    const b = this.player.body;

    // R always restarts the level.
    if (Phaser.Input.Keyboard.JustDown(this.keys.R)) {
      this.scene.restart({ level: this.levelIndex });
      return;
    }

    if (this.done) return;

    if (!this.dead) {
      this.elapsed += delta;
      this.control(dt, b);
    } else {
      b.velocity.x = 0;
    }

    // out of bounds = death
    if (this.player.y > this.worldH + 80) this.die();

    this.hudTime.setText(fmt(this.elapsed));
    this.hudDeaths.setText(this.registry.get('deaths') + ' deaths');
  }

  control(dt, b) {
    const k = this.keys;
    let dir = 0;
    if (k.LEFT.isDown || k.A.isDown) dir -= 1;
    if (k.RIGHT.isDown || k.D.isDown) dir += 1;

    const grounded = b.blocked.down || b.touching.down;

    // jump buffering + coyote time
    const pressed =
      Phaser.Input.Keyboard.JustDown(k.SPACE) ||
      Phaser.Input.Keyboard.JustDown(k.UP) ||
      Phaser.Input.Keyboard.JustDown(k.W);
    if (pressed) this.buffer = BUFFER;
    else this.buffer = Math.max(0, this.buffer - dt);

    this.coyote = grounded ? COYOTE : Math.max(0, this.coyote - dt);

    // wall contact
    const touchingLeft = b.blocked.left || b.touching.left;
    const touchingRight = b.blocked.right || b.touching.right;
    const wallDir = touchingLeft ? -1 : touchingRight ? 1 : 0;
    const pushingIn = (wallDir === -1 && dir === -1) || (wallDir === 1 && dir === 1);
    const sliding = !grounded && wallDir !== 0 && pushingIn && b.velocity.y > 0;

    // horizontal
    this.wallLock = Math.max(0, this.wallLock - dt);
    if (this.wallLock > 0) {
      /* keep the wall-jump launch intact */
    } else if (dir !== 0) {
      const a = grounded ? RUN_ACCEL : AIR_ACCEL;
      b.velocity.x = approach(b.velocity.x, dir * RUN_MAX, a * dt);
    } else {
      const d = grounded ? GROUND_DRAG : AIR_DRAG;
      b.velocity.x = approach(b.velocity.x, 0, d * dt);
    }

    // jump
    if (this.buffer > 0 && this.coyote > 0) {
      b.velocity.y = JUMP_V;
      this.buffer = 0;
      this.coyote = 0;
      this.jumpHeld = true;
      FX.puff(this, this.player.x, this.player.y + 12, 4);
    } else if (this.buffer > 0 && wallDir !== 0 && !grounded) {
      b.velocity.y = WALL_JUMP_Y;
      b.velocity.x = -wallDir * WALL_JUMP_X;
      this.wallLock = WALL_LOCK;
      this.buffer = 0;
      this.jumpHeld = true;
      FX.puff(this, this.player.x + wallDir * 10, this.player.y, 4);
    }

    // variable jump height
    const held = this.keys.SPACE.isDown || this.keys.UP.isDown || this.keys.W.isDown;
    if (this.jumpHeld && !held && b.velocity.y < -80) {
      b.velocity.y *= JUMP_CUT;
      this.jumpHeld = false;
    }
    if (b.velocity.y >= 0) this.jumpHeld = false;

    // wall slide
    if (sliding && b.velocity.y > WALL_SLIDE) b.velocity.y = WALL_SLIDE;

    // landing dust
    if (grounded && !this.wasGrounded && this.lastVy > 260) {
      FX.puff(this, this.player.x, this.player.y + 12, 6);
    }
    this.lastVy = b.velocity.y;
    this.wasGrounded = grounded;
  }

  // -- outcomes -------------------------------------------------------------
  die() {
    if (this.dead || this.done) return;
    this.dead = true;
    this.registry.inc('deaths', 1);
    this.cameras.main.shake(170, 0.006);
    FX.burst(this, this.player.x, this.player.y, C.hazard, 12);
    this.player.setVisible(false);
    this.player.body.enable = false;

    this.time.delayedCall(340, () => {
      if (this.done) return;
      this.player.setPosition(this.spawn.x, this.spawn.y);
      this.player.body.reset(this.spawn.x, this.spawn.y);
      this.player.body.enable = true;
      this.player.setVisible(true);
      this.cameras.main.centerOn(this.spawn.x, this.spawn.y);
      this.dead = false;
      this.wasGrounded = false;
      this.wallLock = 0;
    });
  }

  complete() {
    if (this.done) return;
    this.done = true;
    this.player.body.enable = false;
    this.player.setVisible(false);
    this.cameras.main.flash(220, 245, 247, 250, false);
    FX.burst(this, this.player.x, this.player.y, C.goal, 16);

    const last = this.levelIndex + 1 >= LEVELS.length;
    this.time.delayedCall(last ? 520 : 380, () => {
      if (last) {
        this.registry.set('finishedAt', Date.now());
        this.scene.start('win');
      } else {
        this.scene.restart({ level: this.levelIndex + 1 });
      }
    });
  }
}

// ===========================================================================
class Win extends Phaser.Scene {
  constructor() { super('win'); }

  create() {
    this.cameras.main.setBackgroundColor(0x06080a);
    this.cameras.main.fadeIn(400, 6, 8, 10);
    FX.dots(this);

    const total = Date.now() - (this.registry.get('startedAt') || Date.now());
    const deaths = this.registry.get('deaths') || 0;

    label(this, VIEW_W / 2, VIEW_H / 2 - 50, 'YOU CLIMBED IT', 30, '#f5f7fa', 0.5);
    label(this, VIEW_W / 2, VIEW_H / 2 + 4, fmt(total), 34, '#5eead4', 0.5);
    label(this, VIEW_W / 2, VIEW_H / 2 + 48, deaths + (deaths === 1 ? ' death' : ' deaths'), 13, C.ink, 0.5);

    const again = label(this, VIEW_W / 2, VIEW_H / 2 + 104, 'press  r  to go again', 13, C.inkDim, 0.5);
    this.tweens.add({ targets: again, alpha: 0.3, duration: 900, yoyo: true, repeat: -1 });

    this.input.keyboard.once('keydown-R', () => {
      this.registry.set('deaths', 0);
      this.registry.set('startedAt', Date.now());
      this.scene.start('play', { level: 0 });
    });
  }
}

// --- tiny juice helpers ----------------------------------------------------
const FX = {
  dots(scene) {
    if (!scene.textures.exists('dots')) {
      const g = scene.add.graphics();
      g.fillStyle(C.dots, 1);
      g.fillRect(0, 0, 2, 2);
      g.generateTexture('dots', 36, 36);
      g.destroy();
    }
    const ts = scene.add.tileSprite(0, 0, VIEW_W, VIEW_H, 'dots').setOrigin(0).setDepth(0);
    ts.setScrollFactor(0);
    scene.parallax = ts;
    scene.events.on('update', () => {
      const cam = scene.cameras.main;
      ts.tilePositionX = cam.scrollX * 0.45;
      ts.tilePositionY = cam.scrollY * 0.45;
    });
  },

  puff(scene, x, y, n) {
    for (let i = 0; i < n; i++) {
      const s = 3 + Math.random() * 3;
      const p = scene.add.rectangle(x, y, s, s, 0x2f3846).setDepth(4);
      scene.tweens.add({
        targets: p,
        x: x + (Math.random() - 0.5) * 26,
        y: y + (Math.random() - 0.8) * 14,
        alpha: 0,
        scale: 0.4,
        duration: 260 + Math.random() * 200,
        ease: 'Quad.Out',
        onComplete: () => p.destroy(),
      });
    }
  },

  burst(scene, x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const sp = 60 + Math.random() * 130;
      const s = 2 + Math.random() * 3;
      const p = scene.add.rectangle(x, y, s, s, color).setDepth(6);
      scene.tweens.add({
        targets: p,
        x: x + Math.cos(a) * sp,
        y: y + Math.sin(a) * sp,
        alpha: 0,
        scale: 0.2,
        duration: 340 + Math.random() * 220,
        ease: 'Quad.Out',
        onComplete: () => p.destroy(),
      });
    }
  },
};

// ===========================================================================
window.ascent = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: VIEW_W,
  height: VIEW_H,
  backgroundColor: '#06080a',
  pixelArt: false,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  physics: {
    default: 'arcade',
    arcade: { gravity: { y: GRAVITY }, debug: false },
  },
  scene: [Menu, Play, Win],
});
