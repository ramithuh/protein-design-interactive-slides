// The title slide: no section, so no footer. Clean, airy layout with the GitHub link on its own line
// and a single quiet key strip along the bottom.
//
// Steps:
//   1. Title, subtitle, byline, GitHub repo link, and keyboard shortcuts strip.
{
Deck.slide('title', {
  steps: 1,
  notes: 'Title slide. Press S for speaker notes, O for overview, T to switch theme, L for laser pointer, '
    + 'and E to drag, resize, restyle, or double-click text directly on any slide.',
  mount(frame, { theme, css, esc }) {
    const TITLE = {
      title: 'Interactive Scientific Slides',
      subtitle: 'Every slide drawn live in the browser, a click at a time',
      name: 'Your Name',
      place: 'Your lab · Your institution · Date',
      repo: 'https://github.com/ramithuh/protein-design-interactive-slides',
    };
    const GH_ICON = `<svg class="ti-gh" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>`;
    const KEYS = [
      ['→', 'step'], ['F', 'fullscreen'], ['L', 'laser'], ['O', 'overview'],
      ['S', 'notes'], ['T', theme === 'dark' ? 'light' : 'dark'], ['E', 'edit'],
    ];

    frame.innerHTML = `
      <h1 class="deck-title ti-title">${esc(TITLE.title)}</h1>
      <p class="deck-subtitle ti-sub">${esc(TITLE.subtitle)}</p>
      <div class="deck-byline ti-byline">
        ${esc(TITLE.name)}
        <span>${esc(TITLE.place)}</span>
      </div>
      <p class="ti-repo-line">
        <a class="ti-repo" href="${esc(TITLE.repo)}">${GH_ICON}<span>${esc(TITLE.repo.replace(/^https:\/\//, ''))}</span></a>
      </p>
      <p class="ti-keys deck-detail">${KEYS.map(([k, what]) => (k === 'E'
        ? `<span class="ti-key-new"><kbd>${esc(k)}</kbd>${esc(what)}<b>new</b></span>`
        : `<span><kbd>${esc(k)}</kbd>${esc(what)}</span>`)).join('')}</p>`;

    css(`
      .deck-frame .ti-title { top: 26%; }
      .deck-frame .ti-sub { top: 41%; }
      .deck-frame .ti-byline { top: 56%; }
      .ti-repo-line {
        position: absolute;
        left: 8%;
        top: 73.5%;
        margin: 0;
        font-size: var(--t-small);
      }
      .ti-repo {
        display: inline-flex;
        align-items: center;
        gap: .45em;
        color: var(--accent);
        text-decoration: none;
        white-space: nowrap;
      }
      .ti-repo:hover { text-decoration: underline; }
      .ti-gh {
        width: 1.05em;
        height: 1.05em;
        flex: none;
      }
      .ti-keys {
        position: absolute;
        left: 8%;
        right: 5%;
        bottom: 6.5%;
        margin: 0;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .4em .85em;
        font-size: var(--t-micro);
      }
      .ti-keys kbd { margin-right: .35em; }
      .ti-key-new {
        display: inline-flex;
        align-items: center;
        padding: .18em .54em .18em .4em;
        margin: -.18em 0;
        border-radius: .45em;
        border: 1.5px solid color-mix(in srgb, var(--accent) 55%, transparent);
        background: color-mix(in srgb, var(--accent) 10%, transparent);
        color: var(--fg);
        font-weight: 600;
      }
      .ti-key-new kbd {
        border-color: color-mix(in srgb, var(--accent) 50%, transparent);
        color: var(--accent);
      }
      .ti-key-new b {
        margin-left: .48em;
        padding: .12em .42em;
        border-radius: 999px;
        background: var(--accent);
        color: var(--bg);
        font-size: .7em;
        font-weight: 700;
        letter-spacing: .06em;
        text-transform: uppercase;
        line-height: 1.2;
      }
    `);

    return { enter: (step, animate) => Deck.show(frame, step, animate) };
  },
});
}
