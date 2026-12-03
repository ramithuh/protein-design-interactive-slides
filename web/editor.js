// The slide editor: press E in a deck (or open it with ?edit=1) to move and resize what a slide shows. Edits
// are data, not code: web/edits.js holds them and styles the slides with them; this file only makes them.
// deck.js loads it on first use, so presenting never pays for it.
//
//   click        select the smallest thing under the pointer; Alt+click on the selection: the next one down
//                (stacked elements, then the larger boxes around them, round again); Esc: none
//   drag         move; edges and centres snap to the margins (4.2% / 95.8% across, 5% / 87% down), the
//                frame's centre and the neighbours' edges. Alt: no snapping. Shift: one axis only
//   handles      resize, keeping the opposite edge where it is: an image keeps its shape (Shift frees it),
//                text takes a width (its words set the height), an SVG part scales, a box follows the handle
//                (Shift on a corner keeps its shape)
//   arrows       nudge 0.5 u (Shift 0.1 u, Alt 2 u)
//   Ctrl/⌘+Z     undo (Shift or Ctrl+Y: redo) · Ctrl/⌘+S: save now
//   toolbar      the step (◀ ▶); the selection and its ancestors (click one to select it); x, y, w, h in u
//                from the frame's top-left (type a value and press Enter); undo, redo; reset the selection or
//                the slide; whether it is saved; Done (E)
//   format bar   under the toolbar while something is selected: line its box up with the layout grid (left
//                edge at 4.2%, centre, right edge at 95.8% across; top at 15%, middle, bottom at 85% down); and
//                for text, in the design language's tokens only: its alignment (click the one on to take it
//                off), its size (A− A+ step along the type scale; click the size for the slide's own) and a
//                theme colour (the swatches are the theme's own; the crossed one is the slide's colour)
//
// Saving: with the deck served by tools/edit_server.py, edits go to talks/<talk>/data/edits.json and .js as you
// work (400 ms after the last change). Anywhere else (file://, python -m http.server) they are kept in this
// browser as a draft, and "Download edits.js" gives the file to put in the talk's data/ folder.
//
// The editor's UI lives in a shadow root, so neither the deck's styles nor a slide's reach it. It listens on
// the window in the capture phase, ahead of Reveal, deck.js and the slides (3D views, buttons), so while it
// is open a press on a slide selects instead of stepping or turning; the overview (O) puts it on hold.
(function () {
  'use strict';

  const E = Deck.edits;
  if (!E) {
    const missing = () => console.error("The slide editor needs web/edits.js: load it after web/deck.js in the talk's index.html.");
    Deck.editor = { open: missing, close() {}, toggle: missing, get active() { return false; } };
    return;
  }

  const SNAP = 6;        // px: how near an edge comes to a guide before it snaps there
  const CLICK = 3;       // px: a press that moves less than this is a click, not a drag
  const MERGE = 800;     // ms: nudges closer together than this undo as one
  const SAVE = 400;      // ms after the last change before saving
  const MIN = 6;         // px: the smallest a resize makes anything
  const GRID = { x: [4.2, 50, 95.8], y: [5, 50, 87] };   // % of the frame: the margins, heading, caption line, centre
  // the format bar's box alignment: the axis, where on it (% of the frame: the margins, the content area
  // between heading and caption) and which point of the box goes there (0 its left/top edge, 1 its right/bottom)
  const BOX = { left: ['x', 4.2, 0, 'left edge'], center: ['x', 50, 0.5, 'centre'], right: ['x', 95.8, 1, 'right edge'],
                top: ['y', 15, 0, 'top'], middle: ['y', 50, 0.5, 'middle'], bottom: ['y', 85, 1, 'bottom'] };
  const { font: FONTS, color: COLORS, align: ALIGNS } = E.tokens;
  const NUDGE = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  // words inside text: a press on one selects the text around it
  const INLINE = new Set(['a', 'abbr', 'b', 'br', 'cite', 'code', 'em', 'i', 'kbd', 'mark', 'q', 's', 'small',
    'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr']);
  // inline, but boxes all the same (they can be moved and sized)
  const REPLACED = new Set(['img', 'svg', 'video', 'canvas', 'iframe', 'object', 'embed', 'input', 'button', 'select', 'textarea']);
  const IMAGES = new Set(['img', 'svg', 'video', 'picture', 'iframe', 'object', 'embed']);
  const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  // sessionStorage: still editing (and what was selected) when T reloads the page in the other theme
  const FLAG = `deck-edit:${location.pathname}`;
  const PICKED = `deck-edit-pick:${location.pathname}`;
  // the talk's folder, as tools/edit_server.py (serving the repo root) sees it: 'talks/example'
  const TALK = decodeURIComponent(location.pathname).replace(/^\/+/, '').replace(/\/?[^/]*$/, '');

  let active = false, paused = false, waiting = false;
  let host = null, ui = null;    // the shadow host, and the parts of the UI inside it
  let picked = null;             // the selection: { el, slide, sel, space: 'u' | 'svg', kind: 'text' | 'img' | 'svg' | 'box' }
  let wanted = null;             // a selection to restore once its slide is built ({ slide, sel })
  let hovered = null, point = null, chain = [];
  let drag = null;               // the gesture under way
  let undos = [], redos = [];
  let server = null;             // tools/edit_server.py answers (true) or not (false); null until asked
  let connecting = null, dirty = false, saving = false, conflict = null, failed = '', note = '';
  let saveTimer = 0, noteTimer = 0, raf = 0;

  const esc = Deck.esc;
  const here = () => Deck.current();
  const rectOf = (el) => el.getBoundingClientRect();
  const inside = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  const area = (el) => { const r = rectOf(el); return r.width * r.height; };
  const round = (v, d = 2) => +v.toFixed(d);
  const clean = (v) => (Math.abs(v) < 0.005 ? null : round(v));   // a move of ~0 is no move: drop the key
  const inSvg = (el) => el instanceof SVGElement && !!el.ownerSVGElement;
  const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  // edits compared by content: keys in any order, whatever the rev
  const keyed = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]])) : v));
  const same = (a, b) => keyed({ ...a, rev: 0 }) === keyed({ ...b, rev: 0 });
  function store(key, value) {
    try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value); } catch (err) { /* storage off */ }
  }
  function forget() { try { localStorage.removeItem(E.localKey); } catch (err) { /* storage off */ } }
  // the frame on screen, and how many px one u is there
  function grid() { const f = rectOf(here().frame); return { f, u: f.width / 100 }; }

  // ---- what can be selected ------------------------------------------------------------------------------

  // The element a press on `el` means: words select the text block around them, a canvas its host (a 3D or
  // manim-web stage is moved whole), an SVG tspan its text. null for what is never a target (SVG defs).
  function movable(el, frame) {
    for (; el && el !== frame; el = el.parentElement) {
      const tag = el.localName;
      if (tag === 'canvas') continue;
      if (inSvg(el)) {
        if (el.closest('defs, marker, clipPath, mask, pattern, symbol')) return null;
        if (tag === 'tspan' || tag === 'textPath') continue;
        return el;
      }
      const display = getComputedStyle(el).display;
      if (display === 'contents' || display === 'none' || (display === 'inline' && !REPLACED.has(tag))) continue;
      return el;
    }
    return null;
  }

  // On show: not hidden, not faded out (a step not yet revealed is opacity 0, and so is all inside it), not empty.
  function visible(el, frame) {
    let opacity = 1;
    for (let n = el; n && n !== frame; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.visibility === 'hidden' || cs.display === 'none') return false;
      opacity *= Number(cs.opacity);
    }
    const r = rectOf(el);
    return opacity > 0.05 && r.width > 0.5 && r.height > 0.5;
  }

  // Everything on this slide under (x, y) that could be moved, smallest first: what sits on a full-frame layer
  // (a chart's, a 3D stage's) is what you meant, and the layer is still there to Alt+click down to. While
  // editing, every element in the frame takes the pointer (see build()), so even pointer-events: none
  // layers like .deck-plot are found.
  function candidates(x, y) {
    const c = here(), out = [];
    if (!c) return out;
    for (const hit of document.elementsFromPoint(x, y)) {
      if (hit === c.frame || !c.frame.contains(hit)) continue;
      const el = movable(hit, c.frame);
      if (el && !out.includes(el) && visible(el, c.frame)) out.push(el);
    }
    return out.sort((a, b) => area(a) - area(b));
  }
  function pick(x, y, next = false) {
    const list = candidates(x, y);
    const at = next && picked ? list.indexOf(picked.el) : -1;
    return list.length ? list[(at + 1) % list.length] : null;
  }

  // text: words of its own and only inline markup around them (a heading, a paragraph, a point's title)
  function kindOf(el) {
    if (inSvg(el)) return 'svg';
    if (IMAGES.has(el.localName)) return 'img';
    const words = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    return words && [...el.children].every((c) => INLINE.has(c.localName)) ? 'text' : 'box';
  }

  // ---- selectors -----------------------------------------------------------------------------------------

  // A selector for el, read inside its frame, that finds it again whenever the slide is rebuilt: its
  // data-edit name, else a unique id, else a unique class of its own (not one the deck switches at run time),
  // else a path of tags down from the nearest ancestor that has one of those, or from the frame (:scope).
  function selectorFor(el, frame) {
    const only = (sel, n) => { try { const m = E.query(frame, sel); return m.length === 1 && m[0] === n; } catch (err) { return false; } };
    const own = (n) => {
      if (n.dataset && n.dataset.edit) {
        const s = `[data-edit="${n.dataset.edit.replace(/["\\]/g, '\\$&')}"]`;
        if (only(s, n)) return s;
      }
      if (n.id && only(`#${CSS.escape(n.id)}`, n)) return `#${CSS.escape(n.id)}`;
      const cls = E.fingerprint(n).cls.split(' ').filter(Boolean).map((c) => `.${CSS.escape(c)}`);
      for (const c of cls) if (only(c, n)) return c;
      for (let i = 0; i < cls.length; i++) for (let j = i + 1; j < cls.length; j++) if (only(cls[i] + cls[j], n)) return cls[i] + cls[j];
      return null;
    };
    const mine = own(el);
    if (mine) return mine;
    const path = [];
    for (let n = el; n && n !== frame; n = n.parentElement) {
      path.unshift(stepOf(n));
      const anchor = n.parentElement === frame ? ':scope' : own(n.parentElement);
      if (anchor && only(`${anchor} > ${path.join(' > ')}`, el)) return `${anchor} > ${path.join(' > ')}`;
    }
    return `:scope > ${path.join(' > ')}`;
  }
  // one level of a path: the tag, numbered among same-tag siblings only when it has some (never nth-last:
  // something added at the end of a list must not renumber what is already there)
  function stepOf(n) {
    const same = [...n.parentElement.children].filter((c) => c.localName === n.localName);
    return same.length > 1 ? `${n.localName}:nth-of-type(${same.indexOf(n) + 1})` : n.localName;
  }
  // the selector an existing edit already uses for el, so a second edit lands in the same record
  function recorded(el, c) {
    const entry = E.get(c.name);
    return entry && Object.keys(entry.els).find((sel) => { try { return E.query(c.frame, sel).includes(el); } catch (err) { return false; } });
  }

  function select(el) {
    const c = here();
    picked = el && c ? { el, slide: c.name, sel: recorded(el, c) || selectorFor(el, c.frame),
                         space: inSvg(el) ? 'svg' : 'u', kind: kindOf(el) } : null;
    store(PICKED, picked ? JSON.stringify({ slide: picked.slide, sel: picked.sel }) : null);
    // the selection follows the pointer and is measured at once, so it must not ease into place
    ui.live.textContent = picked ? `${E.selector(picked.slide, picked.sel)} { transition: none !important; }` : '';
    refresh();   // first: the format bar shows with a selection, and the toolbar docks clear of both
    dock();
  }

  // ---- edits ---------------------------------------------------------------------------------------------

  // Start a gesture (drag, resize, nudge or a typed value) on the selection: what to undo to, the record as it
  // was, and how the element moves.
  function begin(d) {
    const c = here(), s = picked;
    Object.assign(d, { slide: c.name, sel: s.sel, before: E.get(), rec: E.get(c.name, s.sel) || {} });
    d.meta = meta(s, d.rec);
    d.k = probe(c.name, s, d.rec);
    if (!d.k) { tell("this can't be moved; select the box around it"); return false; }
    d.r = rectOf(s.el);
    d.lines = guides(s.el, c.frame);
    return true;
  }

  // Bookkeeping for a first edit: what the element is (for Deck.edits.audit) and where the slide drew it, in u.
  function meta(s, rec) {
    const out = { space: s.space };
    if (!rec._fp) out._fp = E.fingerprint(s.el);
    if (!Object.keys(rec).length) {
      const { f, u } = grid(), r = rectOf(s.el);
      out._box = { x: round((r.left - f.left) / u, 1), y: round((r.top - f.top) / u, 1), w: round(r.width / u, 1), h: round(r.height / u, 1) };
    }
    return out;
  }

  // How far the element moves on screen per unit of dx and dy, found by moving it and looking: the same answer
  // for u and for SVG user units, through whatever scales sit between the frame and the element. null if it
  // does not move.
  function probe(slide, s, rec) {
    const snap = E.get(), r0 = rectOf(s.el);
    E.set(slide, s.sel, { space: s.space, dx: (rec.dx || 0) + 10, dy: (rec.dy || 0) + 10 });
    const r1 = rectOf(s.el);
    E.apply(snap);
    const k = { x: (r1.left - r0.left) / 10, y: (r1.top - r0.top) / 10 };
    return Math.abs(k.x) > 0.01 && Math.abs(k.y) > 0.01 ? k : null;
  }

  // Where to snap: the design grid, and the edges and centres of the element's siblings and of the frame's
  // top-level parts (full-frame layers excepted: their edges are the frame's).
  function guides(el, frame) {
    const f = rectOf(frame);
    const x = GRID.x.map((p) => f.left + f.width * p / 100), y = GRID.y.map((p) => f.top + f.height * p / 100);
    for (const n of new Set([...el.parentElement.children, ...frame.children])) {
      if (n === el || n.contains(el) || el.contains(n) || !visible(n, frame)) continue;
      const r = rectOf(n);
      if (r.width >= f.width * 0.98 && r.height >= f.height * 0.98) continue;
      x.push(r.left, r.left + r.width / 2, r.right);
      y.push(r.top, r.top + r.height / 2, r.bottom);
    }
    return { x, y };
  }
  // the nearest guide to any of the edges (and centre) given, within SNAP: how far to shift, and where it is
  function snap(edges, lines) {
    let best = null;
    for (const at of lines) for (const edge of edges) {
      const by = at - edge;
      if (Math.abs(by) <= SNAP && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, at };
    }
    return best;
  }

  function move(d, e) {
    let mx = e.clientX - d.x, my = e.clientY - d.y, freeX = true, freeY = true;
    if (e.shiftKey) { if (Math.abs(mx) > Math.abs(my)) { my = 0; freeY = false; } else { mx = 0; freeX = false; } }
    const shown = [], r = d.r;
    if (!e.altKey) {
      const gx = freeX && snap([r.left + mx, r.left + r.width / 2 + mx, r.right + mx], d.lines.x);
      const gy = freeY && snap([r.top + my, r.top + r.height / 2 + my, r.bottom + my], d.lines.y);
      if (gx) { mx += gx.by; shown.push(['v', gx.at]); }
      if (gy) { my += gy.by; shown.push(['h', gy.at]); }
    }
    E.set(d.slide, d.sel, { ...d.meta, dx: clean((d.rec.dx || 0) + mx / d.k.x), dy: clean((d.rec.dy || 0) + my / d.k.y) });
    showGuides(shown);
  }

  function resize(d, e) {
    const h = d.handle, r = d.r, kind = picked.kind, shown = [];
    let { left, right, top, bottom } = r;
    if (h.includes('w')) left += e.clientX - d.x;
    if (h.includes('e')) right += e.clientX - d.x;
    if (h.includes('n')) top += e.clientY - d.y;
    if (h.includes('s')) bottom += e.clientY - d.y;
    if (!e.altKey) {   // the edges that move snap
      const edge = (side, v, lines, dir) => {
        const g = h.includes(side) && snap([v], lines);
        if (g) shown.push([dir, g.at]);
        return g ? v + g.by : v;
      };
      left = edge('w', left, d.lines.x, 'v'); right = edge('e', right, d.lines.x, 'v');
      top = edge('n', top, d.lines.y, 'h'); bottom = edge('s', bottom, d.lines.y, 'h');
    }
    let w = Math.max(MIN, right - left), ht = Math.max(MIN, bottom - top);
    const side = h === 'e' || h === 'w', end = h === 'n' || h === 's';
    const keep = kind === 'img' || kind === 'svg' ? !e.shiftKey : e.shiftKey && !side && !end;
    if (keep) {
      const ratio = r.width / r.height;
      if (side || (!end && w / r.width > ht / r.height)) ht = w / ratio; else w = ht * ratio;
    }
    sizeTo(d, h, kind === 'svg' ? { s: end ? ht / r.height : w / r.width }
      : kind === 'text' ? { w }
      : kind === 'img' ? (keep ? { w, auto: true } : { w, h: ht })
      : { w: end && !keep ? undefined : w, h: side && !keep ? undefined : ht });
    showGuides(shown);
  }

  // Size the selection (screen px, or a scale factor for SVG), keeping the edges away from the handle where
  // they were. Set the size, look where the element went (one pinned by its right or bottom edge, or centred,
  // grows the other way) and move it back by the difference.
  function sizeTo(d, handle, size) {
    const rec = d.rec, r = d.r, patch = { ...d.meta, dx: rec.dx, dy: rec.dy };
    if (size.s !== undefined) patch.s = round((rec.s || 1) * size.s, 4);
    if (size.w !== undefined) patch.w = round(size.w / d.k.x);
    if (size.h !== undefined) patch.h = round(size.h / d.k.y);
    if (size.auto) patch.h = null;   // height: auto keeps an image's shape (web/edits.js)
    E.set(d.slide, d.sel, patch);
    let now = rectOf(picked.el);
    // SVG text doesn't scale quite in proportion (its glyphs are laid out again at the new size): measure,
    // and scale once more by what is still missing
    if (size.s !== undefined) {
      const tall = handle === 'n' || handle === 's', want = (tall ? r.height : r.width) * size.s, got = tall ? now.height : now.width;
      if (got > 0 && Math.abs(want - got) > 0.5) {
        E.set(d.slide, d.sel, { s: round(patch.s * want / got, 4) });
        now = rectOf(picked.el);
      }
    }
    const x = handle.includes('w') ? r.right - now.width : r.left;
    const y = handle.includes('n') ? r.bottom - now.height : r.top;
    E.set(d.slide, d.sel, { dx: clean((rec.dx || 0) + (x - now.left) / d.k.x), dy: clean((rec.dy || 0) + (y - now.top) / d.k.y) });
  }

  function nudge([sx, sy], amount) {
    const d = {};
    if (!begin(d)) return;
    const by = amount * grid().u;   // u on screen, in px
    E.set(d.slide, d.sel, { ...d.meta, dx: clean((d.rec.dx || 0) + sx * by / d.k.x), dy: clean((d.rec.dy || 0) + sy * by / d.k.y) });
    remember(d.before, 'nudge');
    changed();
  }

  // A value typed into the toolbar, in u from the frame's top-left: x and y move the selection there; w and h
  // size it as dragging its right or bottom edge would (an image keeps its shape, an SVG part scales).
  function typed(key, value) {
    const d = {};
    if (!picked || !Number.isFinite(value) || !begin(d)) { refresh(); return; }
    const { f, u } = grid(), r = d.r;
    if (key === 'x') E.set(d.slide, d.sel, { ...d.meta, dx: clean((d.rec.dx || 0) + (f.left + value * u - r.left) / d.k.x) });
    else if (key === 'y') E.set(d.slide, d.sel, { ...d.meta, dy: clean((d.rec.dy || 0) + (f.top + value * u - r.top) / d.k.y) });
    else {
      const px = Math.max(MIN, value * u), ratio = r.width / r.height;
      sizeTo(d, key === 'w' ? 'e' : 's', picked.kind === 'svg' ? { s: px / (key === 'w' ? r.width : r.height) }
        : picked.kind === 'img' ? { w: key === 'w' ? px : px * ratio, auto: true }
        : { [key]: px });
    }
    remember(d.before, 'type');
    changed();
  }

  // ---- the format bar ------------------------------------------------------------------------------------

  // How far (screen px) the box r must move for BOX[where] to hold: 0 when it is lined up already.
  function offBy(where, r, f) {
    const [axis, at, of] = BOX[where];
    return axis === 'x' ? f.left + f.width * at / 100 - (r.left + r.width * of)
      : f.top + f.height * at / 100 - (r.top + r.height * of);
  }
  // Line the selection's box up with the grid, measured as it is now, by its dx or dy: one undo step.
  function boxAlign(where) {
    const d = {};
    if (!begin(d)) return;
    const axis = BOX[where][0], key = `d${axis}`;
    E.set(d.slide, d.sel, { ...d.meta, [key]: clean((d.rec[key] || 0) + offBy(where, d.r, grid().f) / d.k[axis]) });
    remember(d.before, 'align');
    changed();
  }

  // A text key (align, font, color) set to a token, or taken off (null): one undo step.
  function restyle(key, value) {
    const c = here(), s = picked;
    change(() => E.set(c.name, s.sel, { ...meta(s, E.get(c.name, s.sel) || {}), [key]: value }), key);
  }

  // Where the selection is on the type scale: its font token, else the step nearest the size its text has
  // now (an SVG part's: its first <text>'s), measured in the same units as the tokens would set it.
  function fontAt(rec) {
    if (FONTS.includes(rec.font)) return FONTS.indexOf(rec.font);
    const el = picked.space === 'svg' && picked.el.localName !== 'text' ? picked.el.querySelector('text') || picked.el : picked.el;
    const size = parseFloat(getComputedStyle(el).fontSize);
    const steps = FONTS.map((t) => { ui.ruler.style.fontSize = `var(--t-${t})`; return parseFloat(getComputedStyle(ui.ruler).fontSize); });
    return steps.reduce((best, px, i) => (Math.abs(px - size) < Math.abs(steps[best] - size) ? i : best), 0);
  }

  function format(b) {
    const rec = E.get(picked.slide, picked.sel) || {};
    if (b.dataset.box) boxAlign(b.dataset.box);
    else if (b.dataset.align) restyle('align', rec.align === b.dataset.align ? null : b.dataset.align);
    else if (b.dataset.font === '0') restyle('font', null);
    else if (b.dataset.font) restyle('font', FONTS[Math.max(0, Math.min(FONTS.length - 1, fontAt(rec) + +b.dataset.font))]);
    else if (b.dataset.color !== undefined) restyle('color', b.dataset.color || null);
  }

  // ---- undo ----------------------------------------------------------------------------------------------

  // Each step keeps the whole edits before and after (they are small), so undo is putting one back.
  function remember(before, kind) {
    const after = E.get(), last = undos[undos.length - 1], now = performance.now(), sel = picked && picked.sel;
    if (same(before, after)) return;
    if (kind === 'nudge' && last && last.kind === 'nudge' && last.sel === sel && now - last.at < MERGE) Object.assign(last, { after, at: now });
    else undos.push({ before, after, kind, sel, slide: here().name, at: now });
    if (undos.length > 300) undos.shift();
    redos = [];
  }
  function undo() { const a = undos.pop(); if (a) { redos.push(a); restore(a.before, a); } }
  function redo() { const a = redos.pop(); if (a) { undos.push(a); restore(a.after, a); } }
  function restore(edits, a) {
    E.apply({ ...edits, rev: E.get().rev });   // the rev is the file's, whatever it was when this was kept
    const c = here();
    if (a.sel && a.slide === c.name) { const el = E.query(c.frame, a.sel)[0]; if (el) select(el); }
    changed();
  }
  // a change made outside a gesture (reset), as one undo step
  function change(fn, kind) { const before = E.get(); fn(); remember(before, kind); changed(); }

  // ---- saving --------------------------------------------------------------------------------------------

  async function connect() {
    try {
      server = /^https?:$/.test(location.protocol)
        && (await (await fetch('/__editor/ping', { cache: 'no-store' })).json()).ok === true;
    } catch (err) { server = false; }
    // a draft this browser kept: the edits of a talk with no server, or ones the last page never got to save
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(E.localKey)); } catch (err) { /* none */ }
    if (draft && typeof draft === 'object' && draft.slides) {
      const file = E.get();
      if (same(draft, file)) { if (server) forget(); }
      else if (!server) { E.apply(draft); tell('restored the draft kept in this browser'); }
      else if (draft.rev === file.rev) { E.apply(draft); tell('restored edits that had not been saved'); changed(); }
      else { forget(); tell('dropped a browser draft older than data/edits.js'); }
    }
    refresh();
  }

  function changed() {
    dirty = true;
    failed = '';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE);
    refresh();
  }
  const post = (edits, keepalive = false) => fetch('/__editor/save', {
    method: 'POST', keepalive, cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ talk: TALK, rev: edits.rev, edits }) });
  function setRev(rev) { const s = E.get(); s.rev = rev; E.apply(s); }

  async function save() {
    clearTimeout(saveTimer);
    if (connecting) await connecting;   // first: from the check below to `saving = true` must not be interrupted
    if (!dirty || saving || conflict) return;
    Deck.recapture();   // the overview's pictures of this slide's canvases, where they are now
    if (!server) {
      dirty = !E.saveLocal();
      if (dirty) failed = 'browser storage is off or full';
      refresh();
      return;
    }
    saving = true;
    dirty = false;
    refresh();
    const sent = E.toJSON();
    try {
      const res = await post(sent);
      const reply = await res.json().catch(() => ({}));
      // A 409 for exactly these edits is no conflict: the last page's save on its way out (flush) reached the
      // disk after this page had loaded the file. Take its rev.
      if (res.ok || (res.status === 409 && reply.edits && same(reply.edits, sent))) { setRev(reply.rev); forget(); }
      else {
        dirty = true;
        E.saveLocal();
        if (res.status === 409) conflict = reply;
        else failed = reply.error || `${res.status} ${res.statusText}`;
      }
    } catch (err) {
      dirty = true;
      E.saveLocal();
      failed = 'the edit server is not answering';
    }
    saving = false;
    if (dirty && !conflict && !failed) save();   // what changed while it was saving
    refresh();
  }
  // Leaving the page (T reloads it): keep a draft, and send what is unsaved in a request that outlives the page.
  function flush() {
    if (!dirty && !saving) return;
    E.saveLocal();
    if (server && dirty && !saving && !conflict) post(E.toJSON(), true).catch(() => {});
  }
  // the file changed on disk since this page loaded it (another tab saved): take the file's, or keep these
  function reload() { E.apply(conflict.edits || { rev: conflict.rev }); conflict = null; dirty = false; undos = []; redos = []; forget(); refresh(); }
  function overwrite() { setRev(conflict.rev); conflict = null; dirty = true; save(); }
  function download() {
    const a = Object.assign(document.createElement('a'), {
      download: 'edits.js', href: URL.createObjectURL(new Blob([E.toJS()], { type: 'text/javascript' })) });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    tell(`put it in ${TALK ? `${TALK}/` : ''}data/`);
  }

  // ---- the UI --------------------------------------------------------------------------------------------

  // The format bar's icons, 14 × 14: a guide line and two boxes lined up on it; lines of text.
  const line = (d) => `<path d="${d}" fill="none" stroke-width="1.4"/>`;
  const slab = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" stroke="none"/>`;
  const ICONS = Object.fromEntries(Object.entries({
    left: line('M1.5 1v12') + slab(3.5, 3, 9, 3) + slab(3.5, 8, 5, 3),
    center: line('M7 1v12') + slab(2, 3, 10, 3) + slab(4, 8, 6, 3),
    right: line('M12.5 1v12') + slab(1.5, 3, 9, 3) + slab(5.5, 8, 5, 3),
    top: line('M1 1.5h12') + slab(3, 3.5, 3, 9) + slab(8, 3.5, 3, 5),
    middle: line('M1 7h12') + slab(3, 2, 3, 10) + slab(8, 4, 3, 6),
    bottom: line('M1 12.5h12') + slab(3, 1.5, 3, 9) + slab(8, 5.5, 3, 5),
    'text-left': line('M1.5 3h11M1.5 6h7M1.5 9h11M1.5 12h5'),
    'text-center': line('M1.5 3h11M3.5 6h7M1.5 9h11M4.5 12h5'),
    'text-right': line('M1.5 3h11M5.5 6h7M1.5 9h11M7.5 12h5'),
  }).map(([k, v]) => [k, `<svg viewBox="0 0 14 14" aria-hidden="true">${v}</svg>`]));

  const STYLE = `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; }
    * { box-sizing: border-box; }
    .hover, .box, .coords, .guides b { position: fixed; left: 0; top: 0; pointer-events: none; display: none; }
    .hover { outline: 1px dashed #2f80ff; outline-offset: 1px; }
    .box { outline: 1.5px solid #2f80ff; box-shadow: 0 0 0 3px rgba(47, 128, 255, .18); }
    .box i { position: absolute; width: 9px; height: 9px; margin: -4.5px 0 0 -4.5px; border-radius: 2px;
      background: #fff; border: 1.5px solid #2f80ff; pointer-events: auto; }
    .box i[data-h=nw] { left: 0; top: 0; cursor: nwse-resize; }     .box i[data-h=n] { left: 50%; top: 0; cursor: ns-resize; }
    .box i[data-h=ne] { left: 100%; top: 0; cursor: nesw-resize; }  .box i[data-h=e] { left: 100%; top: 50%; cursor: ew-resize; }
    .box i[data-h=se] { left: 100%; top: 100%; cursor: nwse-resize; } .box i[data-h=s] { left: 50%; top: 100%; cursor: ns-resize; }
    .box i[data-h=sw] { left: 0; top: 100%; cursor: nesw-resize; }  .box i[data-h=w] { left: 0; top: 50%; cursor: ew-resize; }
    .box.text i:not([data-h=e]):not([data-h=w]) { display: none; }
    .coords { padding: 2px 5px; border-radius: 3px; background: #2f80ff; color: #fff; white-space: nowrap;
      font: 600 11px/1.3 ui-monospace, Menlo, Consolas, monospace; }
    .guides b { background: #ff3d8b; }
    .guides b.v { width: 1px; } .guides b.h { height: 1px; }
    .dock { position: fixed; left: 50%; top: 10px; transform: translateX(-50%); display: flex; flex-direction: column;
      align-items: center; gap: 5px; width: max-content; max-width: calc(100vw - 20px); }
    .dock.low { top: auto; bottom: 10px; flex-direction: column-reverse; }
    .bar, .sub { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; max-width: 100%; padding: 6px 10px;
      border-radius: 9px; pointer-events: auto; user-select: none; -webkit-user-select: none; cursor: default;
      font: 12px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; color: #e8eaed; background: rgba(22, 24, 30, .94);
      box-shadow: 0 6px 24px rgba(0, 0, 0, .35), 0 0 0 1px rgba(255, 255, 255, .08); }
    .tag { padding: 2px 6px; border-radius: 4px; background: #ff3d8b; color: #fff; font-weight: 700; letter-spacing: .06em; }
    .name { font-weight: 600; }
    .group { display: inline-flex; align-items: center; gap: 4px; }
    button { font: inherit; color: inherit; background: rgba(255, 255, 255, .08); border: 0; border-radius: 5px;
      padding: 3px 8px; cursor: pointer; }
    button:hover:not(:disabled) { background: rgba(255, 255, 255, .18); }
    button:disabled { opacity: .35; cursor: default; }
    .done { background: #2f80ff; color: #fff; }
    .done:hover:not(:disabled) { background: #4b93ff; }
    .crumbs { display: inline-flex; align-items: center; gap: 1px; max-width: 46ch; overflow: hidden; white-space: nowrap; color: #80868d; }
    .crumbs button { background: none; padding: 2px 4px; color: #9aa0a6; }
    .crumbs button.on { color: #fff; font-weight: 600; }
    .hint { color: #80868d; }
    .pill { margin-left: 4px; padding: 1px 6px; border-radius: 8px; font-size: 10.5px; background: rgba(255, 255, 255, .12); color: #cfd3d8; }
    label { display: inline-flex; align-items: center; gap: 3px; color: #9aa0a6; }
    input { width: 4.6em; padding: 2px 4px; border-radius: 4px; border: 1px solid rgba(255, 255, 255, .14);
      background: rgba(255, 255, 255, .06); color: #fff; font: 12px ui-monospace, Menlo, Consolas, monospace; }
    input:disabled { opacity: .35; }
    .status { color: #b4b9bf; }
    .status::before { content: '● '; color: #80868d; }
    .status.ok::before { color: #5cc98a; } .status.warn::before { color: #f2c14e; } .status.bad::before { color: #ef6b6b; }
    /* the format bar; after the buttons above, so its states outlast their hover. The swatches sit on the
       slide's own background and show the theme's colours (the variables reach into this shadow root). */
    .sub { gap: 4px 10px; padding: 4px 8px; }
    .sub > .group { gap: 2px; }
    .sub > .group + .group { padding-left: 10px; border-left: 1px solid rgba(255, 255, 255, .1); }
    .sub button { display: inline-grid; place-items: center; min-width: 24px; height: 22px; padding: 0 5px; }
    .sub svg { width: 14px; height: 14px; fill: currentColor; stroke: currentColor; }
    .sub button.on { background: #2f80ff; color: #fff; }
    .sub [data-box].on { background: rgba(47, 128, 255, .28); color: #cfe0ff; }
    .sub .size { min-width: 6.4em; font: 600 11px ui-monospace, Menlo, Consolas, monospace; }
    .sub .size.auto { color: #80868d; font-weight: 400; }
    .swatches { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 6px; border-radius: 11px;
      background: var(--bg, #fbfaf8); }
    .swatches button { width: 14px; min-width: 0; height: 14px; padding: 0; border-radius: 50%; background: var(--c);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--fg, #888) 22%, transparent); transition: transform .1s; }
    .swatches button:hover:not(:disabled) { background: var(--c); transform: scale(1.2); }
    .swatches button.on { background: var(--c); box-shadow: 0 0 0 2px var(--bg, #fbfaf8), 0 0 0 3.5px #2f80ff; }
    .swatches [data-color=""] { --c: linear-gradient(135deg, transparent 43%, #ef6b6b 43% 57%, transparent 57%); }
    .ruler { position: fixed; visibility: hidden; }
    [hidden] { display: none !important; }`;

  // While editing, every element in the slide takes the pointer (so even pointer-events: none layers can be
  // picked), and nothing in it shows a text cursor or selects text under a drag.
  const PAGE = `
    html.deck-editing .reveal .slides .deck-frame, html.deck-editing .reveal .slides .deck-frame * {
      pointer-events: auto !important; cursor: default !important; user-select: none !important; -webkit-user-select: none !important; }
    html.deck-editing.deck-edit-move .reveal .slides .deck-frame * { cursor: move !important; }`;

  function build() {
    host = Object.assign(document.createElement('div'), { id: 'deck-editor' });
    const root = host.attachShadow({ mode: 'open' });
    const button = (act, text, title) => `<button data-do="${act}" title="${esc(title)}">${text}</button>`;
    root.innerHTML = `<style>${STYLE}</style>
      <div class="hover"></div><div class="guides"></div>
      <div class="box">${HANDLES.map((h) => `<i data-h="${h}"></i>`).join('')}</div>
      <div class="coords"></div>
      <div class="dock"><div class="bar">
        <span class="tag">EDIT</span><span class="name"></span>
        <span class="group">${button('step-back', '◀', 'Previous step')}<span class="step"></span>${button('step-on', '▶', 'Next step')}</span>
        <span class="crumbs"></span>
        <span class="group">${['x', 'y', 'w', 'h'].map((k) => `<label title="${k === 'x' || k === 'y'
          ? 'From the frame\'s top-left corner' : 'Size'}, in u (1/100 of the frame\'s width; the frame is 100 × 56.25 u)">${
          k.toUpperCase()}<input data-k="${k}" inputmode="decimal" spellcheck="false"></label>`).join('')}</span>
        <span class="group">${button('undo', '↶', 'Undo (Ctrl/⌘+Z)')}${button('redo', '↷', 'Redo (Ctrl/⌘+Shift+Z)')}</span>
        <span class="group">${button('reset', 'Reset', 'Put the selection back where the slide draws it')}${
          button('reset-slide', 'Reset slide', 'Take every edit off this slide')}</span>
        <span class="status"></span>
        ${button('reload', 'Reload', 'Take the edits on disk and drop these')}${button('overwrite', 'Overwrite', 'Save these over the edits on disk')}
        ${button('download', 'Download edits.js', "Save the edits as a file for this talk's data/ folder")}
        ${button('done', 'Done (E)', 'Leave the editor')}
      </div>
      <div class="sub" hidden>
        <span class="group">${Object.entries(BOX).map(([w, [axis, at, , what]]) => `<button data-box="${w}" title="Box: its ${
          what} at ${at}% of the frame's ${axis === 'x' ? 'width' : 'height'}">${ICONS[w]}</button>`).join('')}</span>
        <span class="group text">${ALIGNS.map((a) => `<button data-align="${a}" title="Text: align ${a}">${ICONS[`text-${a}`]}</button>`).join('')}</span>
        <span class="group text"><button data-font="-1" title="Text: one size smaller on the type scale">A−</button><button
          data-font="0" class="size"></button><button data-font="1" title="Text: one size larger on the type scale">A+</button></span>
        <span class="group text"><span class="swatches">${['', ...COLORS].map((c) => `<button data-color="${c}" title="${
          c ? `Text: --${c}` : 'Text: the slide\'s own colour'}"${c ? ` style="--c: var(--${c})"` : ''}></button>`).join('')}</span></span>
      </div></div>
      <i class="ruler"></i>`;
    const $ = (s) => root.querySelector(s);
    ui = { root, dock: $('.dock'), hover: $('.hover'), box: $('.box'), coords: $('.coords'), guides: $('.guides'),
           name: $('.name'), step: $('.step'), crumbs: $('.crumbs'), status: $('.status'),
           sub: $('.sub'), size: $('.size'), ruler: $('.ruler'), text: [...root.querySelectorAll('.sub .text')],
           boxes: [...root.querySelectorAll('[data-box]')],
           nums: [...root.querySelectorAll('input')], do: {} };
    root.querySelectorAll('[data-do]').forEach((b) => { ui.do[b.dataset.do] = b; });
    document.body.append(host);
    ui.page = Object.assign(document.createElement('style'), { id: 'deck-editor-page', textContent: PAGE });
    ui.live = Object.assign(document.createElement('style'), { id: 'deck-editor-live' });
    document.head.append(ui.page, ui.live);

    // Buttons never take focus, so the arrow keys and E stay with the deck. Keys typed into a box stay in it:
    // Reveal reads keys on the document, where it sees the host, not the box.
    root.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
    root.addEventListener('keydown', (e) => {
      if (!e.target.matches('input')) return;
      e.stopPropagation();
      if (e.key === 'Escape') e.target.value = e.target.dataset.was;   // back as it was: no 'change' on blur
      if (e.key === 'Escape' || e.key === 'Enter') e.target.blur();    // Enter has fired 'change' already
    });
    root.addEventListener('focusin', (e) => { if (e.target.matches('input')) e.target.dataset.was = e.target.value; });
    root.addEventListener('change', (e) => { if (e.target.dataset.k) typed(e.target.dataset.k, parseFloat(e.target.value)); });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b && b.dataset.do) act(b.dataset.do);
      else if (b && b.dataset.crumb) select(chain[+b.dataset.crumb]);
      else if (b && picked && ui.sub.contains(b)) format(b);
    });
    root.querySelectorAll('.box i').forEach((h) => h.addEventListener('pointerdown', (e) => grab(e, h.dataset.h)));

    Deck.on('enter', (s) => { if (active && s.index === Reveal.getIndices().h) refresh(); });
    // the slide was rebuilt (it had gone out of range): find the selection again in the new one
    Deck.on('mount', (s) => {
      if (!active || !picked || s.name !== picked.slide) return;
      const el = E.query(s.frame, picked.sel)[0];
      if (el) picked.el = el; else select(null);
    });
    Reveal.on('slidechanged', () => { if (active) { wanted = null; hovered = null; select(null); } });
    Reveal.on('overviewshown', () => pause(true));
    Reveal.on('overviewhidden', () => pause(false));
    addEventListener('pagehide', flush);
  }

  function act(name) {
    const c = here();
    if (name === 'step-back') Reveal.prevFragment();
    else if (name === 'step-on') Reveal.nextFragment();
    else if (name === 'undo') undo();
    else if (name === 'redo') redo();
    else if (name === 'reset' && picked) change(() => E.reset(c.name, picked.sel), 'reset');
    else if (name === 'reset-slide') change(() => E.reset(c.name), 'reset');
    else if (name === 'reload' && conflict) reload();
    else if (name === 'overwrite' && conflict) overwrite();
    else if (name === 'download') download();
    else if (name === 'done') close();
    refresh();
  }

  // The toolbar, after anything that changes it (per-frame things are in paint()).
  function refresh() {
    const c = active && ui && here();
    if (!c) return;
    ui.name.textContent = c.name;
    ui.step.textContent = `Step ${c.step}/${c.steps}`;
    ui.do['step-back'].disabled = c.step <= 1;
    ui.do['step-on'].disabled = c.step >= c.steps;
    ui.do.undo.disabled = !undos.length;
    ui.do.redo.disabled = !redos.length;
    ui.do.reset.disabled = !picked || !E.get(c.name, picked.sel);
    ui.do['reset-slide'].disabled = !E.get(c.name);
    crumbs(c);
    formats(c);
    status();
  }

  // The format bar: there while something is selected, its text controls only for what has text of its own
  // to set (not an image, a canvas's stage or an SVG drawing whole), each showing what the edit gives now.
  function formats(c) {
    ui.sub.hidden = !picked;
    if (!picked) return;
    const rec = E.get(c.name, picked.sel) || {};
    const text = picked.kind !== 'img' && !!picked.el.textContent.trim();
    for (const g of ui.text) g.hidden = !text;
    if (!text) return;
    ui.sub.querySelectorAll('[data-align]').forEach((b) => b.classList.toggle('on', b.dataset.align === rec.align));
    ui.sub.querySelectorAll('[data-color]').forEach((b) => b.classList.toggle('on', b.dataset.color === (COLORS.includes(rec.color) ? rec.color : '')));
    const at = fontAt(rec), set = FONTS.includes(rec.font);
    ui.size.textContent = set ? rec.font : 'auto';
    ui.size.classList.toggle('auto', !set);
    ui.size.title = set ? 'Text: a step of the type scale (--t-*); click for the slide\'s own size'
      : `Text: the slide's own size, nearest ${FONTS[at]}; A− A+ step from there`;
    ui.sub.querySelector('[data-font="-1"]').disabled = at <= 0;
    ui.sub.querySelector('[data-font="1"]').disabled = at >= FONTS.length - 1;
  }

  // The selection and the ancestors it could be swapped for, nearest last, and what kind of thing it is.
  function crumbs(c) {
    chain = [];
    if (!picked) { ui.crumbs.innerHTML = '<span class="hint">click something on the slide</span>'; ui.crumbs.title = ''; return; }
    for (let n = picked.el; n && n !== c.frame; n = n.parentElement) if (movable(n, c.frame) === n) chain.unshift(n);
    const from = Math.max(0, chain.length - 4);
    const label = (n) => (n.id ? `#${n.id}` : [n.localName, ...E.fingerprint(n).cls.split(' ').filter(Boolean).slice(0, 1)].join('.'));
    ui.crumbs.innerHTML = (from ? '<span>…</span>' : '') + chain.slice(from).map((n, i) =>
      `<button data-crumb="${from + i}" class="${n === picked.el ? 'on' : ''}">${esc(label(n))}</button>`).join('<span>›</span>')
      + badges(picked.el).map(([text, tip]) => `<span class="pill" title="${esc(tip)}">${text}</span>`).join('');
    ui.crumbs.title = picked.sel;
  }
  function badges(el) {
    const out = [];
    if (inSvg(el)) out.push(['svg', 'Part of an SVG drawing: moves in its user units, and resizing scales it']);
    else if (/^(static|relative|sticky)$/.test(getComputedStyle(el).position)) {
      out.push(['in flow', 'Laid out in its parent\'s flow: moving it leaves its place empty, and nothing else moves']);
    }
    if (['left', 'top', 'right', 'bottom', 'transform', 'translate', 'width', 'height'].some((p) => el.style.getPropertyValue(p))) {
      out.push(['script', 'The slide\'s script places this (an inline style); the edit overrides it']);
    }
    return out;
  }

  function status() {
    const [text, tone, tip] = conflict ? ['changed on disk', 'bad', 'Another page saved data/edits.js since this one loaded it: Reload takes those, Overwrite keeps these']
      : failed ? [`not saved: ${failed}`, 'bad', 'Kept in this browser meanwhile; Ctrl/⌘+S tries again']
      : server === false ? ['draft in this browser', 'warn', 'No edit server (python tools/edit_server.py), so the edits are kept in this browser: Download edits.js and put it in the talk\'s data/ folder']
      : server === null ? ['connecting…', '', '']
      : saving || dirty ? ['saving…', '', '']
      : ['saved', 'ok', `Saved in ${TALK}/data/edits.js`];
    ui.status.textContent = note ? `${text} · ${note}` : text;
    ui.status.className = `status ${tone}`;
    ui.status.title = tip;
    ui.do.reload.hidden = ui.do.overwrite.hidden = !conflict;
    ui.do.download.hidden = server !== false && !conflict && !failed;
  }
  function tell(text) {
    note = text;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { note = ''; refresh(); }, 6000);
    refresh();
  }

  // Every frame: the outlines, handles and coordinates follow the elements, whatever moves them.
  function paint() {
    const r = picked && picked.el.isConnected ? rectOf(picked.el) : null;
    place(ui.box, r);
    ui.box.classList.toggle('text', !!picked && picked.kind === 'text');
    place(ui.hover, hovered && hovered.isConnected && (!picked || hovered !== picked.el) ? rectOf(hovered) : null);
    const { f, u } = grid();
    const v = r && { x: (r.left - f.left) / u, y: (r.top - f.top) / u, w: r.width / u, h: r.height / u };
    if (v) {
      ui.coords.textContent = drag && drag.type === 'resize' && !drag.pending
        ? `${v.w.toFixed(1)} × ${v.h.toFixed(1)} u` : `${v.x.toFixed(1)}, ${v.y.toFixed(1)} u`;
      const below = r.bottom + 30 < innerHeight;
      Object.assign(ui.coords.style, { display: 'block', left: `${Math.max(4, r.left)}px`, top: `${below ? r.bottom + 8 : r.top - 26}px` });
    } else ui.coords.style.display = 'none';
    // a box alignment that holds already is lit
    if (r) for (const b of ui.boxes) b.classList.toggle('on', Math.abs(offBy(b.dataset.box, r, f)) < 0.05 * u);
    for (const input of ui.nums) {
      input.disabled = !v;
      const text = v ? v[input.dataset.k].toFixed(1) : '';
      if (input !== ui.root.activeElement && input.value !== text) input.value = text;
    }
  }
  function place(node, r) {
    if (!r) { node.style.display = 'none'; return; }
    Object.assign(node.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  }
  function showGuides(lines) {
    if (!lines.length) { ui.guides.replaceChildren(); return; }
    const f = rectOf(here().frame);
    ui.guides.innerHTML = lines.map(([dir, at]) => (dir === 'v'
      ? `<b class="v" style="display:block;left:${at}px;top:${f.top}px;height:${f.height}px"></b>`
      : `<b class="h" style="display:block;top:${at}px;left:${f.left}px;width:${f.width}px"></b>`)).join('');
  }
  // The toolbar moves to the other end of the window when it would cover the selection.
  function dock() {
    if (!picked) return;
    const r = rectOf(picked.el);
    const covered = () => { const b = ui.dock.getBoundingClientRect(); return r.top < b.bottom + 8 && r.bottom > b.top - 8 && r.left < b.right && r.right > b.left; };
    if (!covered()) return;
    ui.dock.classList.toggle('low');
    if (covered()) ui.dock.classList.remove('low');
  }

  // ---- input ---------------------------------------------------------------------------------------------

  // A press, key or click the editor takes: on the slides (not on the footer or the editor's own UI), while open.
  const engaged = (e) => active && !paused && e.target instanceof Element && !!e.target.closest('.reveal .slides');
  const typing = (e) => { const t = e.composedPath()[0]; return t instanceof HTMLInputElement && ui.root.contains(t); };
  function swallow(e) { if (engaged(e)) stop(e); }

  function onDown(e) {
    if (!engaged(e)) return;
    stop(e);
    if (ui.root.activeElement) ui.root.activeElement.blur();
    if (e.button !== 0 && e.button !== 2) return;
    const x = e.clientX, y = e.clientY;
    // A press on the selection may drag it (with Alt, unsnapped). Let go without moving and it picks what is
    // under the pointer instead: with Alt, the next thing down from the selection.
    if (picked && e.button === 0 && inside(rectOf(picked.el), x, y)) {
      drag = { type: 'move', x, y, pending: true, repick: true, next: e.altKey };
      return;
    }
    select(pick(x, y));
    if (picked && e.button === 0) drag = { type: 'move', x, y, pending: true };
  }
  // a resize handle (in the shadow root; the window's listeners leave presses there alone)
  function grab(e, handle) {
    if (!active || paused || !picked || e.button !== 0) return;
    stop(e);
    e.target.setPointerCapture(e.pointerId);
    drag = { type: 'resize', handle, x: e.clientX, y: e.clientY };
    if (!begin(drag)) drag = null;
  }
  function onMove(e) {
    if (!drag) { point = { x: e.clientX, y: e.clientY, over: engaged(e) }; return; }
    stop(e);
    if (!(e.buttons & 1)) { onUp(e); return; }   // let go outside the window
    const d = drag;
    if (d.pending) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < CLICK) return;
      d.pending = false;
      if (!begin(d)) { drag = null; return; }
    }
    if (d.type === 'move') move(d, e); else resize(d, e);
  }
  function onUp(e) {
    if (!drag) { swallow(e); return; }
    stop(e);
    const d = drag;
    drag = null;
    showGuides([]);
    if (d.pending) { if (d.repick) select(pick(e.clientX, e.clientY, d.next)); return; }
    remember(d.before, d.type);
    dock();
    changed();
  }
  function onKey(e) {
    const mod = e.metaKey || e.ctrlKey, key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (mod && key === 's') {
      stop(e);
      failed = '';
      if (!dirty) tell(server === false ? 'no edit server: Download edits.js' : 'nothing new to save');
      save();
      return;
    }
    if (paused || typing(e)) return;
    if (mod && (key === 'z' || key === 'y')) { stop(e); if (key === 'y' || e.shiftKey) redo(); else undo(); return; }
    if (!picked || mod) return;   // without a selection the arrows still step the deck
    if (key === 'Escape') { stop(e); select(null); return; }
    const dir = NUDGE[key];
    if (dir) { stop(e); nudge(dir, e.shiftKey ? 0.1 : e.altKey ? 2 : 0.5); }
  }
  const LISTENERS = { pointerdown: onDown, pointermove: onMove, pointerup: onUp, pointercancel: onUp, keydown: onKey,
    mousedown: swallow, mouseup: swallow, click: swallow, dblclick: swallow, auxclick: swallow, contextmenu: swallow };

  function loop() {
    raf = requestAnimationFrame(loop);
    const c = here();
    if (paused || !c) return;
    if (wanted && wanted.slide === c.name) {
      const el = E.query(c.frame, wanted.sel)[0];
      if (el) { wanted = null; select(el); }
    }
    if (point && !drag) {
      hovered = point.over ? pick(point.x, point.y) : null;
      const onIt = point.over && picked && inside(rectOf(picked.el), point.x, point.y);
      document.documentElement.classList.toggle('deck-edit-move', !!onIt);
      point = null;
    }
    paint();
  }

  // ---- open, close ---------------------------------------------------------------------------------------

  function pause(on) {
    if (!active) return;
    paused = on;
    host.style.display = on ? 'none' : '';
    document.documentElement.classList.toggle('deck-editing', !on);
    if (on) { drag = null; hovered = null; showGuides([]); } else refresh();
  }

  function open() {
    if (active) return;
    if (!Reveal.isReady()) {
      if (!waiting) { waiting = true; Reveal.on('ready', () => { waiting = false; open(); }); }
      return;
    }
    if (!host) build();
    active = true;
    store(FLAG, '1');
    for (const [type, fn] of Object.entries(LISTENERS)) addEventListener(type, fn, true);
    pause(Reveal.isOverview());
    try {
      const w = JSON.parse(sessionStorage.getItem(PICKED));
      if (w && E.valid(w.sel)) wanted = w;
    } catch (err) { /* nothing kept */ }
    if (!connecting) connecting = connect();
    raf = requestAnimationFrame(loop);
    refresh();
  }

  function close() {
    if (!active) return;
    save();
    select(null);
    active = false;
    drag = null; hovered = null; wanted = null;
    for (const [type, fn] of Object.entries(LISTENERS)) removeEventListener(type, fn, true);
    cancelAnimationFrame(raf);
    host.style.display = 'none';
    showGuides([]);
    document.documentElement.classList.remove('deck-editing', 'deck-edit-move');
    store(FLAG, null);
    // ?edit=1 would open the editor again on the next reload (T)
    const q = new URLSearchParams(location.search);
    if (q.has('edit')) {
      q.delete('edit');
      history.replaceState(history.state, '', `${location.pathname}${String(q) ? `?${q}` : ''}${location.hash}`);
    }
    Deck.recapture();
  }

  Deck.editor = { open, close, toggle() { if (active) close(); else open(); }, get active() { return active; } };
})();
