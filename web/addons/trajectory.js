// A generation trajectory, played back live: one or more designs side by side, each a panel, on one clock, with the
// fixed targets drawn once as cartoons and the binder taking shape frame by frame. Data from
// tools/prep_rfd3_trajectory.py (RFdiffusion3 runs written with dump_trajectories=True).
//
//   Deck.slide('my-trajectory', {
//     steps: 2, interactive: true,
//     mount(frame, { data, esc }) {
//       frame.innerHTML = `<h2 class="deck-heading reveal-in in">${esc('How a binder forms')}</h2>`;
//       return Deck.trajectory(frame, data.my_traj, { top: 15, height: 60 });
//     },
//   });
//
// Steps: 1 the first frame (noise beside the targets), the controls off · 2 it plays to the end, then Play / Pause /
// Replay, the scrubber and the Cartoon / Cα toggle are the presenter's. Drag turns every panel together, the wheel
// zooms, a double-click resets the view. Under each panel, the residue pairs with each target at the frame shown.
// Options: top / height (percent of the frame), frameMs (per frame while playing), binderColour, targetColours,
// hotspotColour, contacts (false hides the counts), note (a line of small print under the controls), playStep (the
// step that plays, default 2: steps after it hold the last frame, for a slide that says something about the end).
// It appends itself to the frame, so a slide can draw its own heading and captions first.
(function () {
  'use strict';

  function trajectory(frame, data, opts = {}) {
    const M = window.ManimWeb, T = M.THREE, P = window.Deck.palette, esc = window.Deck.esc;
    const { top = 15, height = 58, frameMs = 70, contacts: showContacts = true, note = '', playStep = 2 } = opts;
    const binderColour = opts.binderColour || P.accent;
    const targetColours = opts.targetColours || [P.neutral, P.series[0]];
    const hotspotColour = opts.hotspotColour || P.series[1];
    const N = data.frames, last = N - 1;
    const panels = data.panels.map((p) => {
      const bytes = Uint8Array.from(atob(p.coords), (c) => c.charCodeAt(0));
      if (bytes.length !== N * p.residues * 3 * 2) throw new Error(`trajectory ${p.label}: bad coordinate length`);
      const view = new DataView(bytes.buffer), xyz = new Float32Array(bytes.length / 2);
      for (let i = 0; i < xyz.length; i++) xyz[i] = view.getInt16(2 * i, true) * data.quant;
      return { ...p, xyz };
    });

    window.Deck.css(`
      .tj { position: absolute; left: 4.2%; right: 4.2%; display: flex; gap: calc(1.2 * var(--u)); }
      .tj-panel { position: relative; flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; }
      .tj-label { font-size: var(--t-small); font-weight: 600; text-align: center; }
      .tj-scene { position: relative; flex: 1 1 auto; min-height: 0; touch-action: none; cursor: grab; }
      .tj-scene:active { cursor: grabbing; }
      .tj-count { text-align: center; font-size: var(--t-micro); color: var(--muted); font-variant-numeric: tabular-nums; }
      .tj-count b { color: var(--fg); font-weight: 600; }
      .tj-bar { position: absolute; left: 12%; right: 12%; display: flex; align-items: center; gap: calc(1 * var(--u)); }
      .tj-bar button { font: 600 var(--t-micro) Lato, sans-serif; color: var(--fg); background: transparent;
        border: 1px solid var(--muted); border-radius: calc(.4 * var(--u)); padding: calc(.25 * var(--u)) calc(.8 * var(--u));
        cursor: pointer; }
      .tj-bar button.tj-play { min-width: calc(6.5 * var(--u)); }
      .tj-bar button[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); }
      .tj-bar button:disabled, .tj-bar input:disabled { cursor: default; opacity: .45; }
      .tj-bar input { flex: 1; min-width: 0; accent-color: var(--accent); cursor: pointer; }
      .tj-step { font-size: var(--t-micro); color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
      .tj-note { position: absolute; left: 4.2%; right: 4.2%; text-align: center; font-size: var(--t-micro); color: var(--detail); }
    `);
    const box = Object.assign(document.createElement('div'), { className: 'tj' });
    box.style.top = `${top}%`;
    box.style.height = `${height}%`;
    box.innerHTML = panels.map((p, k) => `<div class="tj-panel">
        <div class="tj-label">${esc(p.label)}</div>
        <div class="tj-scene" role="img" aria-label="${esc(p.label)}: generation trajectory; drag to turn, scroll to zoom, double-click to reset"></div>
        ${showContacts ? `<div class="tj-count" data-k="${k}"></div>` : ''}
      </div>`).join('');
    const bar = Object.assign(document.createElement('div'), { className: 'tj-bar' });
    bar.style.top = `${top + height + 2}%`;
    bar.innerHTML = `<button type="button" class="tj-play" disabled>Play</button>
      <input type="range" min="0" max="${last}" value="0" step="1" aria-label="Step" disabled>
      <span class="tj-step">Step <b>0</b> / ${last}</span>
      <button type="button" data-view="cartoon" aria-pressed="true">Cartoon</button>
      <button type="button" data-view="beads" aria-pressed="false">Cα</button>`;
    frame.append(box, bar);
    if (note) {
      const n = Object.assign(document.createElement('div'), { className: 'tj-note', textContent: note });
      n.style.top = `${top + height + 7}%`;
      frame.append(n);
    }
    const playButton = bar.querySelector('.tj-play'), slider = bar.querySelector('input'), stepText = bar.querySelector('.tj-step b');
    const counts = [...box.querySelectorAll('.tj-count')];

    // one scale for every panel: the targets and every binder's final frame fit the scene
    const ext = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    const grow = (x, y, z) => { ext[0] = Math.min(ext[0], x); ext[1] = Math.max(ext[1], x); ext[2] = Math.min(ext[2], y);
      ext[3] = Math.max(ext[3], y); ext[4] = Math.min(ext[4], z); ext[5] = Math.max(ext[5], z); };
    data.targets.forEach((t) => t.ca.forEach(([x, y, z]) => grow(x, y, z)));
    panels.forEach((p) => { for (let i = 0; i < p.residues; i++) { const k = (last * p.residues + i) * 3; grow(p.xyz[k], p.xyz[k + 1], p.xyz[k + 2]); } });
    const half = Math.max(ext[1] - ext[0], ext[3] - ext[2], ext[5] - ext[4]) / 2;
    const mid = [(ext[0] + ext[1]) / 2, (ext[2] + ext[3]) / 2, (ext[4] + ext[5]) / 2];
    const distance = 4.5 / Math.tan(Math.PI / 12), scale = 4.6 / half;   // Å to scene units

    const shared = { rx: 0, rz: 0, zoom: 1 };   // the view every panel shares
    let cartoon = true, current = 0, step = 0, active = false, dead = false, playing = false, raf = 0, previous = 0, resolvePlay = null;
    const views = panels.map((p, k) => {
      const host = box.querySelectorAll('.tj-scene')[k];
      const scene = new M.ThreeDScene(host, { backgroundOpacity: 0, phi: Math.PI / 2, theta: -Math.PI / 2, distance, fov: 30,
        enableOrbitControls: false });
      window.Deck.molstar(scene, { scale, fog: [distance - 3, distance + 5] });
      const turn = new T.Group(), model = new T.Group();
      model.rotation.x = Math.PI / 2;                  // data: x right, y up, z toward the viewer
      model.scale.setScalar(scale);
      model.position.set(-mid[0] * scale, mid[2] * scale, -mid[1] * scale);   // the data's middle at the origin, after the turn
      turn.add(model);
      scene.threeScene.add(turn);
      const owned = [];
      // the targets, once
      data.targets.forEach((t, ti) => {
        const toon = window.Deck.cartoon({ ca: t.ca, ss: t.ss, dir: t.dir }, { color: targetColours[ti % targetColours.length] });
        model.add(toon.mesh);
        owned.push(toon);
      });
      const marked = p.hotspots || data.hotspots;   // a panel's own hotspots, or the run's
      if (marked.length) {
        const pts = marked.map(([ti, i]) => data.targets[ti].ca[i]);
        const hs = window.Deck.ballStick(pts, pts.map(() => new T.Color(hotspotColour)), [], { atom: 1.8, bond: 0.1 });
        model.add(hs.group);
        owned.push(hs);
      }
      // the binder: Cα beads (and sticks between neighbours), or a cartoon rebuilt when its shape changes
      const L = p.residues;
      const beadGeo = new T.SphereGeometry(1, 16, 12), stickGeo = new T.CylinderGeometry(1, 1, 1, 10, 1, true);
      const beadMat = new T.MeshStandardMaterial({ color: new T.Color(binderColour) });
      const beads = new T.InstancedMesh(beadGeo, beadMat, L), sticks = new T.InstancedMesh(stickGeo, beadMat, Math.max(1, L - 1));
      beads.frustumCulled = sticks.frustumCulled = false;
      model.add(beads, sticks);
      owned.push(beadGeo, stickGeo, beadMat);
      let toons = [], toonKey = '';
      const clearToons = () => { toons.forEach((s) => { model.remove(s.toon.mesh); s.toon.dispose(); }); toons = []; toonKey = ''; };
      const m4 = new T.Matrix4(), q = new T.Quaternion(), up = new T.Vector3(0, 1, 0), a = new T.Vector3(), b = new T.Vector3();
      const caAt = (f) => Array.from({ length: L }, (_, i) => { const k = (f * L + i) * 3; return [p.xyz[k], p.xyz[k + 1], p.xyz[k + 2]]; });
      function show(f) {
        const ca = caAt(f);
        // runs of residues with Cα–Cα under 4.5 Å: a cartoon cannot follow a chain that is still a cloud
        const runs = [];
        let s = 0;
        for (let i = 1; i <= L; i++) {
          if (i === L || Math.hypot(ca[i][0] - ca[i - 1][0], ca[i][1] - ca[i - 1][1], ca[i][2] - ca[i - 1][2]) > 4.5) {
            if (i - s >= 4) runs.push([s, i]);
            s = i;
          }
        }
        const covered = new Uint8Array(L);
        if (cartoon) {
          const key = p.ss[f] + JSON.stringify(runs);
          if (key !== toonKey) {
            clearToons();
            toonKey = key;
            for (const [lo, hi] of runs) {
              const toon = window.Deck.cartoon({ ca: ca.slice(lo, hi), ss: p.ss[f].slice(lo, hi),
                dir: Array.from({ length: hi - lo }, () => [0, 0, 1]) }, { color: binderColour });
              model.add(toon.mesh);
              toons.push({ lo, hi, toon });
            }
          } else {
            toons.forEach((s) => s.toon.update(ca.slice(s.lo, s.hi)));
          }
          runs.forEach(([lo, hi]) => covered.fill(1, lo, hi));
        } else {
          clearToons();
        }
        // beads where there is no cartoon (all of them in Cα mode); sticks only between beads that are both shown
        for (let i = 0; i < L; i++) {
          const r = covered[i] ? 0 : 0.75;
          m4.makeScale(r, r, r).setPosition(ca[i][0], ca[i][1], ca[i][2]);
          beads.setMatrixAt(i, m4);
        }
        for (let i = 0; i < L - 1; i++) {
          a.set(...ca[i]); b.set(...ca[i + 1]);
          const d = b.clone().sub(a), len = d.length();
          const on = !covered[i] && !covered[i + 1] && len < 4.5 && len > 1e-6;
          q.setFromUnitVectors(up, d.normalize());
          m4.compose(a.clone().add(b).multiplyScalar(0.5), q, on ? new T.Vector3(0.28, len, 0.28) : new T.Vector3(0, 0, 0));
          sticks.setMatrixAt(i, m4);
        }
        beads.instanceMatrix.needsUpdate = sticks.instanceMatrix.needsUpdate = true;
      }
      const camera = scene.camera3D.getCamera();
      function render() {
        if (dead) return;
        turn.rotation.set(shared.rx, 0, shared.rz);
        camera.zoom = shared.zoom;
        camera.updateProjectionMatrix();
        scene.render();
      }
      host.addEventListener('wheel', (e) => {
        e.preventDefault(); e.stopPropagation();
        shared.zoom = Math.max(0.5, Math.min(6, shared.zoom * Math.exp(-Math.max(-500, Math.min(500, e.deltaY)) * 0.0014)));
        renderAll();
      }, { passive: false });
      host.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); Object.assign(shared, { rx: 0, rz: 0, zoom: 1 }); renderAll(); });
      let drag = null;
      host.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; host.setPointerCapture(e.pointerId); });
      host.addEventListener('pointermove', (e) => {
        if (!drag) return;
        shared.rz += (e.clientX - drag.x) * 0.007; shared.rx += (e.clientY - drag.y) * 0.007;
        drag = { x: e.clientX, y: e.clientY }; renderAll();
      });
      const release = () => { drag = null; };
      host.addEventListener('pointerup', release);
      host.addEventListener('pointercancel', release);
      return { show, render, dispose() { clearToons(); owned.forEach((o) => o.dispose()); scene.dispose(); } };
    });
    function renderAll() { views.forEach((v) => v.render()); }

    function setFrame(f) {
      current = Math.max(0, Math.min(last, Math.round(f)));
      views.forEach((v) => v.show(current));
      slider.value = String(current);
      stepText.textContent = String(current);
      counts.forEach((el, k) => {
        el.innerHTML = data.targets.map((t) => `${esc(t.label)} <b>${panels[k].contacts[t.chain][current]}</b>`).join(' · ')
          + ' residue pairs';
      });
      frame.dataset.trajectoryFrame = String(current);
      renderAll();
    }
    const settle = () => { if (resolvePlay) { const done = resolvePlay; resolvePlay = null; done(); } };
    function stop() {
      playing = false; cancelAnimationFrame(raf); raf = 0;
      playButton.textContent = current === last ? 'Replay' : 'Play';
      settle();
    }
    function tick(now) {
      if (dead || !active || !playing) return;
      if (now - previous >= frameMs) {
        previous = now;
        setFrame(current + 1);
        if (current === last) { stop(); return; }
      }
      raf = requestAnimationFrame(tick);
    }
    function play(fromStart) {
      stop();
      if (fromStart || current === last) setFrame(0);
      playing = true; playButton.textContent = 'Pause'; previous = performance.now();
      const done = new Promise((resolve) => { resolvePlay = resolve; });
      raf = requestAnimationFrame(tick);
      return done;
    }
    playButton.addEventListener('click', (e) => { e.stopPropagation(); playButton.blur(); if (playing) stop(); else play(false); });
    slider.addEventListener('input', () => { stop(); setFrame(Number(slider.value)); });
    bar.querySelectorAll('[data-view]').forEach((btn) => btn.addEventListener('click', (e) => {
      e.stopPropagation(); btn.blur();
      cartoon = btn.dataset.view === 'cartoon';
      bar.querySelectorAll('[data-view]').forEach((v) => v.setAttribute('aria-pressed', String(v === btn)));
      setFrame(current);
    }));
    bar.addEventListener('keydown', (e) => e.stopPropagation());   // arrow keys on the scrubber stay with it
    const resize = new ResizeObserver(() => { if (active) renderAll(); });
    resize.observe(box);
    setFrame(0);

    return {
      enter(target, animate) {
        stop(); active = true; step = target;
        playButton.disabled = slider.disabled = target < playStep;
        if (target < playStep) { setFrame(0); return undefined; }
        if (target > playStep || !animate) { setFrame(last); playButton.textContent = 'Replay'; return undefined; }
        return play(true);
      },
      leave() { active = false; stop(); },
      freeze: renderAll,
      destroy() { active = false; stop(); dead = true; resize.disconnect(); views.forEach((v) => v.dispose()); },
      get frameIndex() { return current; },
      get playing() { return playing; },
    };
  }

  window.Deck.trajectory = trajectory;
})();
