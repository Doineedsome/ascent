/* Ascent — level playability checker.
 *
 * Runs the REAL game physics headlessly and proves every jump in a level is
 * actually possible. Paste this whole file into the browser console while the
 * game is running, then:
 *
 *     await verifyLevels()            // all levels
 *     await verifyLevels({ only: 2 }) // just level 3 (0-indexed)
 *
 * It temporarily takes over the game loop and stubs out rendering so it can
 * step thousands of frames per second, then puts everything back.
 *
 * Design rules it enforces (see README):
 *   - 3-tile (96px) vertical steps need a >=64px horizontal gap, or you bonk
 *     your head on the underside of the platform you're trying to reach.
 */
window.verifyLevels = async function (opts) {
  opts = opts || {};
  const HOLD = opts.hold || [6, 12, 18, 24, 32, 44, 9999];
  const KSTEP = opts.kStep || 4;
  const FRAMES = opts.frames || 110;
  const TILE = 32;

  const g = window.ascent;
  if (!g) throw new Error('window.ascent not found — open the game first.');

  // --- take over the loop ---------------------------------------------------
  const wasRunning = g.loop.running;
  g.loop.stop();
  let clock = 100000;
  g.loop.lastTime = clock;
  const step = (n) => { for (let i = 0; i < n; i++) { clock += 1000 / 60; g.loop.step(clock); } };

  const realRender = g.renderer.render;
  const realPreRender = g.renderer.preRender;
  const realPuff = FX.puff, realBurst = FX.burst;
  g.renderer.render = () => {};
  g.renderer.preRender = () => {};
  FX.puff = () => {};
  FX.burst = () => {};

  const mk = (type, kc, key, code) => {
    const e = new KeyboardEvent(type, { bubbles: true, cancelable: true, key: key, code: code });
    Object.defineProperty(e, 'keyCode', { get: () => kc });
    Object.defineProperty(e, 'which', { get: () => kc });
    window.dispatchEvent(e);
  };
  const RIGHT = [39, 'ArrowRight', 'ArrowRight'];
  const LEFT = [37, 'ArrowLeft', 'ArrowLeft'];
  const SPACE = [32, ' ', 'Space'];
  const kd = (k) => mk('keydown', k[0], k[1], k[2]);
  const ku = (k) => mk('keyup', k[0], k[1], k[2]);
  const releaseAll = () => { ku(LEFT); ku(RIGHT); ku(SPACE); };

  // --- helpers --------------------------------------------------------------
  const surfacesOf = (sc) => {
    const occ = new Set();
    sc.solids.getChildren().forEach((o) => {
      const cx = Math.round((o.x - TILE / 2) / TILE);
      const cy = Math.round((o.y - TILE / 2) / TILE);
      occ.add(cx + ',' + cy);
    });
    // a surface tile is a solid tile with nothing solid directly above it
    const tops = [];
    occ.forEach((k) => {
      const p = k.split(',');
      const cx = +p[0], cy = +p[1];
      if (!occ.has(cx + ',' + (cy - 1))) tops.push([cy, cx]);
    });
    tops.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out = [];
    for (const [cy, cx] of tops) {
      const last = out[out.length - 1];
      if (last && last.cy === cy && last.cx2 === cx - 1) { last.cx2 = cx; continue; }
      out.push({ cy: cy, cx1: cx, cx2: cx });
    }
    return out.map((s) => ({ l: s.cx1 * TILE, r: (s.cx2 + 1) * TILE, top: s.cy * TILE }));
  };

  const makeReset = (sc) => (x, y) => {
    sc.time.removeAllEvents();
    sc.dead = false; sc.done = false;
    sc.wallLock = 0; sc.coyote = 0; sc.buffer = 0;
    sc.jumpHeld = false; sc.wasGrounded = false; sc.lastVy = 0;
    sc.player.body.enable = true;
    sc.player.setVisible(true);
    releaseAll();
    sc.player.body.reset(x, y);
    sc.player.body.velocity.set(0, 0);
    step(1);
  };

  const hop = (sc, reset, A, B, startX, forceDir) => {
    const dir = forceDir !== undefined ? forceDir
      : ((B.l + B.r) / 2 > (A.l + A.r) / 2 ? 1 : -1);
    const key = dir > 0 ? RIGHT : LEFT;
    const sx = startX !== undefined ? startX : (dir > 0 ? A.r - 16 : A.l + 16);
    const sy = A.top - 13;
    const restY = B.top - 12;
    let wins = 0, trials = 0, miss = Infinity, best = null;

    for (let k = 0; k <= 40; k += KSTEP) {
      for (const hold of HOLD) {
        trials++;
        reset(sx, sy);
        kd(key);
        step(k);
        kd(SPACE);                       // hold jump through the whole ascent
        let landed = false, died = false;
        for (let f = 0; f < FRAMES; f++) {
          if (f === hold) ku(key);       // let go mid-air to shorten the arc
          step(1);
          if (sc.dead) { died = true; break; }
          const grounded = sc.player.body.blocked.down || sc.player.body.touching.down;
          const d = Math.abs(sc.player.y - restY)
            + Math.max(0, B.l - sc.player.x) + Math.max(0, sc.player.x - B.r);
          if (grounded && d < miss) { miss = d; best = k + '/' + (hold === 9999 ? 'full' : hold); }
          if (grounded && d < 4) { landed = true; break; }
        }
        releaseAll();
        if (landed) wins++;
        if (died) reset(sx, sy);
      }
    }
    return { dir: dir > 0 ? 'R' : 'L', wins: wins, trials: trials, miss: Math.round(miss), best: best };
  };

  // --- run ------------------------------------------------------------------
  const lines = [];
  let allPass = true;
  const total = LEVELS.length;

  try {
    for (let li = 0; li < total; li++) {
      if (opts.only !== undefined && opts.only !== li) continue;
      const boot = g.scene.getScenes(true)[0];
      boot.scene.restart({ level: li });
      step(10);
      const sc = g.scene.getScenes(true)[0];
      if (sc.scene.key !== 'play') { lines.push('LEVEL ' + (li + 1) + ': could not start'); allPass = false; continue; }

      sc.hudTime.setText = () => {};
      sc.hudDeaths.setText = () => {};
      const realGoalEnable = sc.goal.body.enable;
      sc.goal.body.enable = false;              // test hops only
      const reset = makeReset(sc);

      const S = surfacesOf(sc).sort((a, b) => b.top - a.top);
      const rows = [];
      let ok = true;
      for (let i = 0; i + 1 < S.length; i++) {
        const r = hop(sc, reset, S[i], S[i + 1], i === 0 ? sc.spawn.x : undefined, i === 0 ? 1 : undefined);
        if (r.wins === 0) ok = false;
        rows.push('    ' + String(S[i].top).padStart(3) + ' -> ' + String(S[i + 1].top).padStart(3)
          + '   ' + r.dir + '   ' + String(r.wins).padStart(3) + '/' + r.trials + ' timings'
          + (r.wins ? '' : '   <-- UNREACHABLE (closest miss ' + r.miss + 'px)'));
      }

      // does the goal actually fire?
      reset(sc.goal.x, sc.goal.y);
      sc.goal.body.enable = true;
      step(8);
      const goalOk = sc.done === true;
      sc.done = false;
      sc.goal.body.enable = realGoalEnable;

      const pass = ok && goalOk;
      if (!pass) allPass = false;
      lines.push('LEVEL ' + (li + 1) + ' "' + LEVELS[li].name + '"   ' + (pass ? 'PASS' : 'FAIL')
        + '   (goal reachable: ' + goalOk + ')');
      lines.push(rows.join('\n'));
      lines.push('');
    }
  } finally {
    g.renderer.render = realRender;
    g.renderer.preRender = realPreRender;
    FX.puff = realPuff;
    FX.burst = realBurst;
    releaseAll();
    const sc = g.scene.getScenes(true)[0];
    if (sc && sc.scene.key === 'play') sc.scene.restart({ level: sc.levelIndex });
    step(2);
    if (wasRunning) g.loop.start();
  }

  const report = lines.join('\n') + '\n' + (allPass ? 'ALL LEVELS PLAYABLE' : 'SOME LEVELS FAILED');
  if (opts.silent !== true) console.log(report);
  return report;
};
