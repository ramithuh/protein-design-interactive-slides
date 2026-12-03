// The title slide: no section, so no footer. The title is there on arrival; the byline joins on the second
// click (drop `steps` and the data-from to show everything at once).
Deck.slide('title', {
  steps: 2,
  notes: 'Title slide. Press S for the speaker view (these notes, a timer and the next slide), O for the '
    + 'overview, T to switch theme, L for a laser pointer. A click also steps forward, a right-click back.',
  mount(frame, { theme, css, esc }) {
    const TITLE = {
      title: 'Live slides with manim-web',
      subtitle: 'A template: every slide drawn in the browser, a click at a time',
      name: 'Your Name',
      place: 'Your lab · Your institution · Date',
      repo: 'https://github.com/ramithuh/protein-design-interactive-slides',   // in your own talk: your repo or project page, or drop it
    };
    const KEYS = [
      ['→', 'next'], ['←', 'back'], ['F', 'fullscreen'], ['L', 'laser'], ['O', 'overview'], ['S', 'speaker notes'],
      ['T', theme === 'dark' ? 'light mode' : 'dark mode'], ['E', 'edit'],
    ];
    frame.innerHTML = `
      <h1 class="deck-title reveal-in" data-from="1">${esc(TITLE.title)}</h1>
      <p class="deck-subtitle reveal-in" data-from="1" style="--i:1">${esc(TITLE.subtitle)}</p>
      <p class="ti-repo reveal-in" data-from="1" style="--i:2"><a href="${esc(TITLE.repo)}">${esc(TITLE.repo.replace(/^https:\/\//, ''))}</a></p>
      <div class="deck-byline reveal-in" data-from="2">${esc(TITLE.name)}<span>${esc(TITLE.place)}</span></div>
      <p class="ti-edit deck-muted reveal-in" data-from="1" style="--i:3">Press <kbd>E</kbd> on any slide to drag, resize, restyle or double-click text (live demo — changes reset on refresh).</p>
      <p class="ti-keys deck-detail reveal-in" data-from="1" style="--i:4">${KEYS.map(([k, what]) => (k === 'E'
        ? `<span class="ti-key-new"><kbd>${esc(k)}</kbd>${esc(what)}<b>new</b></span>`
        : `<span><kbd>${esc(k)}</kbd>${esc(what)}</span>`)).join('')}</p>`;
    // the keys, for whoever opens the deck: not part of the talk, so they sit low and quiet
    css(`.ti-repo { position: absolute; left: 8%; top: 59.5%; margin: 0; font-size: var(--t-body); }
      .ti-repo a { color: var(--accent); text-decoration: none; }
      .ti-edit { position: absolute; left: 8%; right: 4.2%; top: 81.5%; margin: 0; font-size: var(--t-caption); }
      .ti-edit kbd { margin: 0 .25em; }
      .ti-keys { position: absolute; left: 8%; right: 2.5%; top: 87%; margin: 0; display: flex; flex-wrap: wrap;
        align-items: center; gap: .4em .75em; font-size: var(--t-caption); }
      .ti-keys kbd { margin-right: .35em; }
      .ti-key-new { display: inline-flex; align-items: center; padding: .18em .55em .18em .4em; margin: -.18em 0;
        border-radius: .45em; border: 1.5px solid color-mix(in srgb, var(--accent) 55%, transparent);
        background: color-mix(in srgb, var(--accent) 10%, transparent); color: var(--fg); font-weight: 600; }
      .ti-key-new kbd { border-color: color-mix(in srgb, var(--accent) 50%, transparent); color: var(--accent); }
      .ti-key-new b { margin-left: .5em; padding: .12em .42em; border-radius: 999px; background: var(--accent);
        color: var(--bg); font-size: .68em; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; line-height: 1.2; }`);
    return { enter: (step, animate) => Deck.show(frame, step, animate) };
  },
});
