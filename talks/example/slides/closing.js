// The last slide: crisp 2x2 quickstart grid for making your own talk, with a quiet repo + credits footer.
//
// Steps:
//   1. Four-step quickstart grid, GitHub repo link, and open-source credits.
{
Deck.slide('closing', {
  steps: 1,
  notes: 'Copy talks/example to talks/<your talk>, delete the slides you do not need, and edit. AGENTS.md has '
    + 'the conventions for coding agents working in this repo.',
  mount(frame, { css, esc }) {
    const REPO = 'https://github.com/ramithuh/protein-design-interactive-slides';
    const GH_ICON = `<svg class="cl-gh" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>`;
    const STEPS = [
      {
        num: '01',
        title: 'Get the template',
        cmd: `git clone ${REPO}`,
        note: 'Offline, zero build step — works straight from disk.',
      },
      {
        num: '02',
        title: 'Copy & add slides',
        cmd: 'cp -r talks/example talks/my_talk',
        note: 'One JS module per slide in slides/, ordered in index.html.',
      },
      {
        num: '03',
        title: 'Edit live or present',
        cmd: 'python tools/edit_server.py',
        note: 'Press E on any slide to tweak layout & text, or open index.html directly.',
      },
      {
        num: '04',
        title: 'Check both themes',
        cmd: 'python tools/check_deck.py talks/my_talk',
        note: 'Steps through every slide in light & dark mode and saves screenshots.',
      },
    ];

    frame.innerHTML = `
      <h2 class="deck-heading">${esc('Make your own')}</h2>

      <div class="cl-grid">
        ${STEPS.map((s) => `
          <div class="cl-card">
            <div class="cl-card-head">
              <span class="cl-num">${esc(s.num)}</span>
              <h3 class="cl-title">${esc(s.title)}</h3>
            </div>
            <div class="cl-cmd"><span class="cl-prompt" aria-hidden="true">$</span><code>${esc(s.cmd)}</code></div>
            <p class="cl-note">${esc(s.note)}</p>
          </div>`).join('')}
      </div>

      <footer class="cl-foot">
        <a class="cl-repo" href="${esc(REPO)}">${GH_ICON}<span>${esc(REPO.replace(/^https:\/\//, ''))}</span></a>
        <p class="cl-credits deck-detail">Built with <a href="https://github.com/maloyan/manim-web">manim-web</a>,
          <a href="https://threejs.org">three.js</a> &amp; <a href="https://revealjs.com">Reveal.js</a> · look after
          <a href="https://molstar.org">Mol*</a> · <a href="https://www.rcsb.org">PDB</a> (1UBQ, 1OS7) via
          <a href="https://gemmi.readthedocs.io">gemmi</a> · <a href="https://www.rdkit.org">RDKit</a></p>
      </footer>`;

    css(`
      .cl-grid {
        position: absolute;
        left: 4.2%;
        right: 4.2%;
        top: 19%;
        bottom: 18%;
        display: grid;
        grid-template-columns: 1fr 1fr;
        grid-template-rows: 1fr 1fr;
        gap: calc(2.2 * var(--u)) calc(2.4 * var(--u));
        align-content: center;
      }
      .cl-card {
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: calc(0.85 * var(--u));
        padding: calc(1.7 * var(--u)) calc(2.0 * var(--u));
        border-radius: calc(0.75 * var(--u));
        border: 1px solid color-mix(in srgb, var(--fg) 10%, transparent);
        background: color-mix(in srgb, var(--fg) 2.2%, var(--bg));
        min-width: 0;
        box-sizing: border-box;
      }
      .cl-card-head {
        display: flex;
        align-items: baseline;
        gap: calc(0.72 * var(--u));
      }
      .cl-num {
        font-size: calc(1.35 * var(--u));
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        color: var(--accent);
        letter-spacing: 0.02em;
      }
      .cl-title {
        margin: 0;
        font-size: calc(2.05 * var(--u));
        font-weight: 700;
        letter-spacing: -0.012em;
        color: var(--fg);
        line-height: 1.2;
      }
      .cl-cmd {
        display: flex;
        align-items: baseline;
        gap: calc(0.48 * var(--u));
        padding: calc(0.58 * var(--u)) calc(0.76 * var(--u));
        border-radius: calc(0.42 * var(--u));
        background: color-mix(in srgb, var(--fg) 5.5%, transparent);
        border: 1px solid color-mix(in srgb, var(--fg) 8%, transparent);
        font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
        font-size: calc(0.90 * var(--u));
        line-height: 1.35;
        color: var(--fg);
        min-width: 0;
      }
      .cl-cmd code {
        font: inherit;
        color: inherit;
        background: none;
        padding: 0;
        white-space: nowrap;
      }
      .cl-prompt {
        color: var(--accent);
        font-weight: 600;
        user-select: none;
        flex: none;
      }
      .cl-note {
        margin: 0;
        font-size: calc(1.26 * var(--u));
        color: var(--muted);
        line-height: 1.4;
      }
      .cl-foot {
        position: absolute;
        left: 4.2%;
        right: 4.2%;
        bottom: 6%;
        padding-top: calc(1.1 * var(--u));
        border-top: 1px solid color-mix(in srgb, var(--fg) 10%, transparent);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: calc(1.5 * var(--u));
      }
      .cl-repo {
        display: inline-flex;
        align-items: center;
        gap: .45em;
        font-size: calc(1.32 * var(--u));
        font-weight: 600;
        color: var(--accent);
        text-decoration: none;
        white-space: nowrap;
      }
      .cl-repo:hover { text-decoration: underline; }
      .cl-gh {
        width: 1.15em;
        height: 1.15em;
        flex: none;
      }
      .cl-credits {
        margin: 0;
        font-size: calc(1.12 * var(--u));
        text-align: right;
        white-space: nowrap;
      }
      .cl-credits a {
        color: inherit;
        text-decoration: underline;
        text-decoration-color: color-mix(in srgb, currentColor 38%, transparent);
      }
      .cl-credits a:hover { color: var(--fg); }
    `);

    return { enter: (step, animate) => Deck.show(frame, step, animate) };
  },
});
}
