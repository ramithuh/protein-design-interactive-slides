// A generation trajectory, played live (web/addons/trajectory.js): two designs side by side on one clock, the fixed
// targets drawn once, the binder taking shape frame by frame, and the residue pairs it makes with each target counted
// at every frame. Data: tools/prep_rfd3_trajectory.py, here run on tools/demo_rfd3_run.py's SYNTHETIC run (a designed
// protein placed by hand, with noise settling onto it); point it at a real RFdiffusion3 run for a real trajectory.
//
// Steps: 1 the first frame · 2 it plays, then the presenter has Play / Pause / Replay, the scrubber and Cartoon / Cα.
Deck.slide('trajectory', {
  steps: 2,
  interactive: true,
  notes: 'The trajectory player. Step 2 plays all 100 frames; afterwards Play, the scrubber and the Cartoon / Cα toggle '
    + 'are live, drag turns both panels together, scroll zooms, double-click resets. The counts are binder-target residue '
    + 'pairs within 5 Å at the frame shown. THIS EXAMPLE IS SYNTHETIC: the binder is alpha3D (PDB 2A3D) placed by hand '
    + 'against CDK2 and Cyclin A (PDB 1FIN), and the frames are noise settling onto it, not a model\'s output. For a real '
    + 'run: python tools/prep_rfd3_trajectory.py out.json --panel RUN_DIR DESIGN LABEL ...',
  mount(frame, { data, esc }) {
    frame.innerHTML = `<h2 class="deck-heading reveal-in in">${esc('A trajectory, played live')}</h2>`;
    return Deck.trajectory(frame, data.demo_trajectory, {
      top: 14, height: 62,
      note: 'Synthetic demo: alpha3D (2A3D) placed by hand against CDK2 and Cyclin A (1FIN), noise settling onto it. Not a model\'s output.',
    });
  },
});
