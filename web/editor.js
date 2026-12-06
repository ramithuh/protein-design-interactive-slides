// The slide editor: press E in a deck (or open it with ?edit=1) to move and resize what a slide shows. Edits
// are data, not code: web/edits.js holds them and styles the slides with them; this file only makes them.
// deck.js loads it on first use, so presenting never pays for it.
//
//   click        select the smallest thing under the pointer; Alt+click on the selection: the next one down
//                (stacked elements, then the larger boxes around them, round again); Ctrl/⌘+click (or
//                Shift+click): add/remove elements to move, nudge or format them together; Esc: none
//   drag         move; edges and centres snap to the margins (4.2% / 95.8% across, 5% / 87% down), the
//                frame's centre and the neighbours' edges. Alt: no snapping. Shift: one axis only
//   handles      resize, keeping the opposite edge where it is: an image keeps its shape (Shift frees it),
//                text takes a width (its words set the height), an SVG part scales, a box follows the handle
//                (Shift on a corner keeps its shape)
//   arrows       nudge 0.5 u (Shift 0.1 u, Alt 2 u)
//   double-click type into text where it is on the slide (a heading, a paragraph, a point's title or sub-line:
//                words with only inline markup around them). Enter keeps it (Ctrl/⌘+Enter where the text keeps
//                its line breaks), and so does a click elsewhere, as one undo step; Shift+Enter breaks the line
//                there (kept as \n, drawn as <br>); Esc puts it back. While
//                typing, every key is the text's, but Ctrl/⌘+I and Ctrl/⌘+B (or I and B in the format bar):
//                the selected words in or out of *italic* or **bold** marks, which show as typed until it ends.
//                A text edit whose words the slide's code has changed since is not shown: select the element
//                for Keep mine (the edit, on the new words) or Use source
//   Ctrl/⌘+Z     undo (Shift or Ctrl+Y: redo) · Ctrl/⌘+S: save now
//   toolbar      the step (◀ ▶); the selection and its ancestors (click one to select it); x, y, w, h in u
//                from the frame's top-left (type a value and press Enter); undo, redo; reset the selection or
//                the slide; whether it is saved; Done (E)
//   format bar   under the toolbar while something is selected. First the scope every edit goes to, drags
//                included: All (every step, both themes), Step k (only at the step on show) or Dark / Light
//                (only in this theme). Then: line its box up with the layout grid (left edge at 4.2%, centre,
//                right edge at 95.8% across; top at 15%, middle, bottom at 85% down); for text, in the design
//                language's tokens only: its alignment (click the one on to take it off), its size (A− A+ step
//                along the type scale; click the size for the slide's own) and a theme colour (the swatches are
//                the theme's own; the crossed one is the slide's colour); and for anything: hide it (the eye:
//                its space stays, and while editing it shows as a dashed ghost you can still select), send it
//                back or bring it forward (click the number between for the slide's own order), its opacity,
//                and Fill: a tint of a theme colour behind it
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
  const TINTS = [8, 15, 30, 100];   // Fill's presets: how much of the colour, in percent
  // what a key means when no edit gives it, so setting it to that is taking the edit off
  const NEUTRAL = { hidden: false, z: 0, opacity: 1 };
  const NUDGE = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const WORDS = 'deck-text';   // a text edit's words drawn with their marks (web/edits.js): the element's own words
  // words inside text: a press on one selects the text around it
  const INLINE = new Set(['a', 'abbr', 'b', 'br', 'cite', 'code', 'em', 'i', 'kbd', 'mark', 'q', 's', 'small',
    'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr', WORDS]);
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
  let picked = null;             // the primary (last) selection: { el, slide, sel, space: 'u' | 'svg', kind }
  let picks = [];                // all selected items (1 for single select, >1 for Ctrl/⌘/Shift multi-select)
  let wanted = null;             // a selection to restore once its slide is built ({ slide, sel, sels })
  let hovered = null, point = null, chain = [];
  let drag = null;               // the gesture under way
  let undos = [], redos = [];
  let server = null;             // tools/edit_server.py answers (true) or not (false); null until asked
  let connecting = null, dirty = false, saving = false, conflict = null, failed = '', note = '';
  let saveTimer = 0, noteTimer = 0, raf = 0;
  let scope = 'all';             // where edits go: 'all' (the record), 'step' (its @k block), 'theme' (@dark / @light)
  let typingIn = null;           // the text being typed into on the slide (startText)
  let pop = null, fading = null; // the format bar's open popover ('opacity' | 'fill'); the edits before its slider moved
  let marks = [];                // [selector, 'gone' | 'clash'] on the slide on show: hidden by an edit, or a text conflict

  const esc = Deck.esc;
  const here = () => Deck.current();
  const rectOf = (el) => el.getBoundingClientRect();
  const inside = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  const area = (el) => { const r = rectOf(el); return r.width * r.height; };
  const round = (v, d = 2) => +v.toFixed(d);
  const clean = (v) => (Math.abs(v) < 0.005 ? null : round(v));   // a move of ~0 is no move: drop the key
  const inSvg = (el) => el instanceof SVGElement && !!el.ownerSVGElement;
  const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const words = (s) => String(s).replace(/\s+/g, ' ').trim();
  // Typed words as a text edit keeps them: each whitespace run one space, but a line break (Shift+Enter), which
  // stays one (\n) with no space beside it and none at either end. A space at either end stays: beside markup
  // (<b>Note:</b> words) it is the gap between them.
  const lines = (s) => String(s).replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n')
    .replace(/^\n+|\n+$/g, '');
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

  // ---- scope ---------------------------------------------------------------------------------------------

  // The block the scope writes into ('@2', '@dark'), or null for the record itself (All).
  function at() {
    const c = here();
    if (scope === 'step' && c && c.steps > 1) return `@${c.step}`;
    if (scope === 'theme') return `@${Deck.theme}`;
    return null;
  }
  // a record as it applies on screen now: at the step on show, in this theme
  const view = (raw) => E.resolve(raw, here().step, Deck.theme);
  // what the element would have for key here if the block took it off
  function inherited(raw, key, block) {
    const r = { ...raw };
    if (r[block] && typeof r[block] === 'object') { r[block] = { ...r[block] }; delete r[block][key]; }
    return view(r)[key];
  }
  const plain = (key, v) => (v === undefined || v === null ? NEUTRAL[key] : v);
  // A value to write where the scope says: none (null) when it is what the element has there anyway.
  function pruned(key, value, raw, block) {
    if (value === null) return null;
    return plain(key, value) === plain(key, block ? inherited(raw, key, block) : undefined) ? null : value;
  }
  const hides = (r) => !!r && typeof r === 'object'
    && (r.hidden === true || Object.entries(r).some(([k, v]) => k[0] === '@' && hides(v)));
  const tintOf = (bg) => {
    const m = typeof bg === 'string' && /^([a-z0-9-]+)\/(\d+)$/.exec(bg);
    return m && COLORS.includes(m[1]) ? [m[1], +m[2]] : [null, null];
  };

  // ---- what can be selected ------------------------------------------------------------------------------

  // The element a press on `el` means: words select the text block around them (an edit's marked words too,
  // a flex item in a point's title), a canvas its host (a 3D or manim-web stage is moved whole), an SVG tspan
  // its text. null for what is never a target (SVG defs).
  function movable(el, frame) {
    for (; el && el !== frame; el = el.parentElement) {
      const tag = el.localName;
      if (tag === 'canvas' || tag === WORDS) continue;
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

  // Elements of the slide on show the editor outlines: those an edit hides here ('gone') and those whose text
  // edit is in conflict ('clash').
  function marked(c) {
    const out = [];
    for (const [sel, why] of marks) {
      for (const el of E.query(c.frame, sel)) if (why === 'clash' || getComputedStyle(el).visibility === 'hidden') out.push([el, why]);
    }
    return out;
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
    // hidden by an edit: the pointer passes through them, but they are still there to select (and show again)
    for (const [el, why] of marked(c)) if (why === 'gone' && !out.includes(el) && inside(rectOf(el), x, y)) out.push(el);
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
    const own = [...el.childNodes].some((n) => (n.nodeType === Node.TEXT_NODE && n.textContent.trim()) || n.localName === WORDS);
    const wrapped = !own && el.children.length === 1 && INLINE.has(el.children[0].localName) && el.textContent.trim();
    return (own || wrapped) && [...el.children].every((c) => INLINE.has(c.localName)) ? 'text' : 'box';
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

  const multi = () => picks.length > 1;
  const isPicked = (el) => picks.some((s) => s.el === el);
  const topPicks = () => picks.filter((s) => s.el.isConnected && !picks.some((o) => o !== s && o.el.contains(s.el)));
  const selKey = (list = picks) => list.map((s) => s.sel).sort().join('\0');
  function unionRect(items) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const s of items) {
      if (!s || !s.el || !s.el.isConnected) continue;
      const q = rectOf(s.el);
      if (q.left < l) l = q.left; if (q.top < t) t = q.top;
      if (q.right > r) r = q.right; if (q.bottom > b) b = q.bottom;
    }
    return l < Infinity ? { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t } : null;
  }
  function makeItem(el, c) {
    return { el, slide: c.name, sel: recorded(el, c) || selectorFor(el, c.frame),
             space: inSvg(el) ? 'svg' : 'u', kind: kindOf(el) };
  }
  function applyPicks(list) {
    picks = list;
    picked = list.length ? list[list.length - 1] : null;
    store(PICKED, picked ? JSON.stringify({ slide: picked.slide, sel: picked.sel, sels: list.map((s) => s.sel) }) : null);
    // every selected element follows the pointer and is measured at once, so none may ease into place
    ui.live.textContent = list.map((s) => `${E.selector(s.slide, s.sel)} { transition: none !important; }`).join('\n');
    refresh();   // first: the format bar shows with a selection, and the toolbar docks clear of both
    dock();
  }
  function select(el) {
    if (typingIn && el !== typingIn.el) endText(true);
    if (!el || !picked || el !== picked.el || multi()) closePop();
    const c = here();
    applyPicks(el && c ? [makeItem(el, c)] : []);
  }
  function togglePick(el) {
    if (typingIn) endText(true);
    closePop();
    const c = here();
    if (!el || !c) return;
    const cur = picks.filter((s) => s.slide === c.name && s.el.isConnected);
    const idx = cur.findIndex((s) => s.el === el);
    if (idx >= 0) cur.splice(idx, 1);
    else cur.push(makeItem(el, c));
    applyPicks(cur);
  }
  function selectMany(els) {
    if (typingIn) endText(true);
    closePop();
    const c = here();
    const seen = new Set(), list = [];
    if (c) for (const el of els) if (el && !seen.has(el)) { seen.add(el); list.push(makeItem(el, c)); }
    applyPicks(list);
  }

  // ---- edits ---------------------------------------------------------------------------------------------

  // Start a gesture (resize on one selection, or move/nudge/align on 1..N selections): what to undo to,
  // the record(s) as they apply on screen, the block the scope writes into, and how each element moves.
  function begin(d) {
    const c = here(), s = picked, raw = E.get(c.name, s.sel) || {};
    Object.assign(d, { slide: c.name, sel: s.sel, sels: [s.sel], at: at(), before: E.get(), rec: view(raw) });
    d.meta = meta(s, raw);
    d.k = probe(c.name, s, d.rec, d.at);
    if (!d.k) {
      tell(Object.keys(raw).some((k) => k[0] === '@') ? 'an edit in another scope holds it here: switch the scope'
        : "this can't be moved; select the box around it");
      return false;
    }
    d.r = rectOf(s.el);
    d.lines = guides([s.el], c.frame);
    return true;
  }
  function beginGroup(d) {
    const c = here(), block = at(), activePicks = topPicks();
    if (!activePicks.length) return false;
    const before = E.get(), items = [];
    let blockedByScope = false;
    for (const s of activePicks) {
      const raw = E.get(c.name, s.sel) || {}, rec = view(raw), m = meta(s, raw);
      const k = probe(c.name, s, rec, block);
      if (!k) { if (Object.keys(raw).some((key) => key[0] === '@')) blockedByScope = true; continue; }
      items.push({ s, sel: s.sel, rec, meta: m, k, r: rectOf(s.el) });
    }
    if (!items.length) {
      tell(blockedByScope ? 'an edit in another scope holds it here: switch the scope'
        : "this can't be moved; select the box around it");
      return false;
    }
    Object.assign(d, {
      slide: c.name, at: block, before, items,
      sel: items.length === 1 ? items[0].sel : null,
      sels: picks.map((s) => s.sel),
      r: unionRect(items.map((it) => it.s)),
      lines: guides(picks.map((s) => s.el), c.frame),
    });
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
  // does not move (where the scope writes).
  function probe(slide, s, rec, block) {
    const snap = E.get(), r0 = rectOf(s.el);
    E.set(slide, s.sel, { space: s.space, dx: (rec.dx || 0) + 10, dy: (rec.dy || 0) + 10 }, block);
    const r1 = rectOf(s.el);
    E.apply(snap);
    const k = { x: (r1.left - r0.left) / 10, y: (r1.top - r0.top) / 10 };
    return Math.abs(k.x) > 0.01 && Math.abs(k.y) > 0.01 ? k : null;
  }

  // Where to snap: the design grid, and the edges and centres of the selected elements' siblings and of the
  // frame's top-level parts (full-frame layers and any selected elements / their ancestors or descendants excepted).
  function guides(els, frame) {
    const list = Array.isArray(els) ? els : [els];
    const f = rectOf(frame);
    const x = GRID.x.map((p) => f.left + f.width * p / 100), y = GRID.y.map((p) => f.top + f.height * p / 100);
    const pool = new Set([...frame.children]);
    for (const el of list) if (el.parentElement) for (const ch of el.parentElement.children) pool.add(ch);
    for (const n of pool) {
      if (list.some((el) => n === el || n.contains(el) || el.contains(n)) || !visible(n, frame)) continue;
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
    for (const it of d.items) {
      E.set(d.slide, it.sel, { ...it.meta, dx: clean((it.rec.dx || 0) + mx / it.k.x), dy: clean((it.rec.dy || 0) + my / it.k.y) }, d.at);
    }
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
    E.set(d.slide, d.sel, patch, d.at);
    let now = rectOf(picked.el);
    // SVG text doesn't scale quite in proportion (its glyphs are laid out again at the new size): measure,
    // and scale once more by what is still missing
    if (size.s !== undefined) {
      const tall = handle === 'n' || handle === 's', want = (tall ? r.height : r.width) * size.s, got = tall ? now.height : now.width;
      if (got > 0 && Math.abs(want - got) > 0.5) {
        E.set(d.slide, d.sel, { s: round(patch.s * want / got, 4) }, d.at);
        now = rectOf(picked.el);
      }
    }
    const x = handle.includes('w') ? r.right - now.width : r.left;
    const y = handle.includes('n') ? r.bottom - now.height : r.top;
    E.set(d.slide, d.sel, { dx: clean((rec.dx || 0) + (x - now.left) / d.k.x), dy: clean((rec.dy || 0) + (y - now.top) / d.k.y) }, d.at);
  }

  function nudge([sx, sy], amount) {
    const d = {};
    if (!beginGroup(d)) return;
    const by = amount * grid().u;   // u on screen, in px
    for (const it of d.items) {
      E.set(d.slide, it.sel, { ...it.meta, dx: clean((it.rec.dx || 0) + sx * by / it.k.x), dy: clean((it.rec.dy || 0) + sy * by / it.k.y) }, d.at);
    }
    remember(d.before, 'nudge');
    changed();
  }

  // A value typed into the toolbar, in u from the frame's top-left: x and y move the selection (or group)
  // there; w and h size a single selection as dragging its right or bottom edge would.
  function typed(key, value) {
    if (!picked || !Number.isFinite(value)) { refresh(); return; }
    if (key === 'x' || key === 'y') {
      const d = {};
      if (!beginGroup(d)) { refresh(); return; }
      const { f, u } = grid(), r = d.r;
      const delta = key === 'x' ? f.left + value * u - r.left : f.top + value * u - r.top;
      const dKey = `d${key}`;
      for (const it of d.items) E.set(d.slide, it.sel, { ...it.meta, [dKey]: clean((it.rec[dKey] || 0) + delta / it.k[key]) }, d.at);
      remember(d.before, 'type');
      changed();
      return;
    }
    const d = {};
    if (multi() || !begin(d)) { refresh(); return; }
    const { u } = grid(), r = d.r;
    const px = Math.max(MIN, value * u), ratio = r.width / r.height;
    sizeTo(d, key === 'w' ? 'e' : 's', picked.kind === 'svg' ? { s: px / (key === 'w' ? r.width : r.height) }
      : picked.kind === 'img' ? { w: key === 'w' ? px : px * ratio, auto: true }
      : { [key]: px });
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
    if (!beginGroup(d)) return;
    const axis = BOX[where][0], key = `d${axis}`, shift = offBy(where, d.r, grid().f);
    for (const it of d.items) {
      E.set(d.slide, it.sel, { ...it.meta, [key]: clean((it.rec[key] || 0) + shift / it.k[axis]) }, d.at);
    }
    remember(d.before, 'align');
    changed();
  }

  // Editing in All clears the same key from the current step/theme override so what you click always takes
  // effect immediately on screen (still one undo step).
  function clearNarrow(c, sel, key) {
    const raw = E.get(c.name, sel) || {};
    for (const k of [`@${c.step}`, `@${Deck.theme}`]) {
      if (raw[k] && key in raw[k]) E.set(c.name, sel, { [key]: null }, k);
    }
  }
  // A format key (align, font, color, hidden, z, opacity, bg) set where the scope says, or taken off (null):
  // one undo step across all selected elements.
  function put(key, value) {
    const c = here(), targets = picks.slice(), block = at();
    if (!targets.length) return;
    change(() => {
      for (const s of targets) {
        const raw = E.get(c.name, s.sel) || {};
        E.set(c.name, s.sel, { ...meta(s, raw), [key]: pruned(key, value, raw, block) }, block);
        if (!block) clearNarrow(c, s.sel, key);
      }
    }, key);
    const s = picked;
    if (s && plain(key, view(E.get(c.name, s.sel) || {})[key]) !== plain(key, value)) {
      tell(value === null && block ? 'All still sets this here'
        : `overridden in Step ${c.step}`);
    }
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
    const rec = view(E.get(picked.slide, picked.sel) || {}), d = b.dataset, [tok, pct] = tintOf(rec.bg);
    if (d.scope) { scope = d.scope; refresh(); }
    else if (d.pop) openPop(d.pop, b);
    else if (d.box) boxAlign(d.box);
    else if (d.align) put('align', rec.align === d.align ? null : d.align);
    else if (d.bold !== undefined) {
      const isBold = parseFloat(getComputedStyle(picked.el).fontWeight) >= 600;
      put('weight', isBold ? (rec.weight === 'bold' ? null : 'normal') : (rec.weight === 'normal' ? null : 'bold'));
    } else if (d.italic !== undefined) {
      const isIt = getComputedStyle(picked.el).fontStyle === 'italic';
      put('italic', isIt ? (rec.italic === true ? null : false) : (rec.italic === false ? null : true));
    } else if (d.ftok) put('font', d.ftok);
    else if (d.fstep) {
      const cur = typeof rec.font === 'number' ? rec.font : parseFloat(getComputedStyle(picked.el).fontSize) / grid().u;
      put('font', round(Math.min(12, Math.max(0.6, cur + +d.fstep)), 2));
    } else if (d.font === '0') put('font', null);
    else if (d.font) put('font', FONTS[Math.max(0, Math.min(FONTS.length - 1, fontAt(rec) + +d.font))]);
    else if (d.color !== undefined) put('color', d.color || null);
    else if (d.hide !== undefined) put('hidden', rec.hidden !== true);
    else if (d.z === '0') put('z', null);
    else if (d.z) put('z', Math.max(-99, Math.min(99, (Number.isInteger(rec.z) ? rec.z : 0) + +d.z)));
    else if (d.unfade !== undefined) put('opacity', 1);
    else if (d.fill !== undefined) put('bg', d.fill ? `${d.fill}/${pct || 15}` : null);
    else if (d.tint) put('bg', `${tok || 'accent'}/${d.tint}`);
  }

  // The opacity slider: all selected elements follow it live, and letting go makes it one undo step.
  function fade(value, done) {
    const c = here(), targets = picks.slice();
    if (!targets.length) return;
    if (!fading) fading = E.get();
    const block = at();
    for (const s of targets) {
      const raw = E.get(c.name, s.sel) || {};
      E.set(c.name, s.sel, { ...meta(s, raw), opacity: pruned('opacity', value, raw, block) }, block);
      if (!block) clearNarrow(c, s.sel, 'opacity');
    }
    if (done) { const before = fading; fading = null; remember(before, 'opacity'); changed(); }
    else syncPop(view(E.get(c.name, picked.sel) || {}));
  }

  // The popovers under Opacity and Fill: one open at a time, beside the chip that opened it.
  function openPop(name, chip) {
    if (pop === name) { closePop(); return; }
    pop = name;
    ui.pop.hidden = false;
    syncPop(view(E.get(picked.slide, picked.sel) || {}));
    placePop(chip);
  }
  function closePop() {
    if (!ui || !pop) return;
    pop = null;
    if (fading) { remember(fading, 'opacity'); fading = null; changed(); }   // closed with the slider still held
    if (ui.pop.contains(ui.root.activeElement)) ui.root.activeElement.blur();
    ui.pop.hidden = true;
  }
  function placePop(chip) {
    const r = chip.getBoundingClientRect(), p = ui.pop.getBoundingClientRect();
    ui.pop.style.left = `${Math.max(8, Math.min(innerWidth - p.width - 8, r.left + r.width / 2 - p.width / 2))}px`;
    ui.pop.style.top = `${ui.dock.classList.contains('low') ? r.top - p.height - 6 : r.bottom + 6}px`;
  }
  function syncPop(rec) {
    if (ui.pop.dataset.kind !== pop) {
      ui.pop.dataset.kind = pop;
      ui.pop.innerHTML = pop === 'opacity'
        ? `<div class="row"><input type="range" min="10" max="100" step="5" data-fade title="Opacity"><span class="val"></span><button
            data-unfade title="Fully opaque, as the slide draws it">100%</button></div>`
        : pop === 'font'
        ? `<div class="row"><button data-fstep="-0.1" title="−0.1 u">−</button><input data-fnum inputmode="decimal" spellcheck="false" title="Custom font size in u (0.6–12)"><span class="hint">u</span><button
            data-fstep="0.1" title="+0.1 u">+</button><button data-font="0" title="Back to the slide's own size">Auto</button></div><div class="row">${
            FONTS.map((f) => `<button data-ftok="${f}" title="--t-${f}">${f}</button>`).join('')}</div>`
        : `<div class="row"><span class="swatches">${COLORS.map((c) => `<button data-fill="${c}" title="Tint: --${c}" style="--c: var(--${
            c})"></button>`).join('')}</span></div><div class="row">${TINTS.map((p) => `<button data-tint="${p}" title="${
            p}% of the colour">${p}%</button>`).join('')}<button data-fill="" title="No tint">Clear</button></div>`;
    }
    if (pop === 'opacity') {
      const o = Math.round((typeof rec.opacity === 'number' ? rec.opacity : 1) * 100), range = ui.pop.querySelector('[data-fade]');
      if (!fading) range.value = o;
      ui.pop.querySelector('.val').textContent = `${o}%`;
    } else if (pop === 'font') {
      const inp = ui.pop.querySelector('[data-fnum]');
      const cur = typeof rec.font === 'number' ? rec.font : parseFloat(getComputedStyle(picked.el).fontSize) / grid().u;
      if (inp !== ui.root.activeElement) inp.value = cur.toFixed(1);
      ui.pop.querySelectorAll('[data-ftok]').forEach((b) => b.classList.toggle('on', b.dataset.ftok === rec.font));
    } else {
      const [tok, pct] = tintOf(rec.bg);
      ui.pop.querySelectorAll('[data-fill]').forEach((b) => b.classList.toggle('on', !!b.dataset.fill && b.dataset.fill === tok));
      ui.pop.querySelectorAll('[data-tint]').forEach((b) => b.classList.toggle('on', +b.dataset.tint === pct));
    }
  }

  // ---- text, typed on the slide --------------------------------------------------------------------------

  // Words that can be typed into: an HTML element's own, with only inline markup around them (a heading, a
  // paragraph, a point's title or sub-line, a caption); not an image's, a control's or an SVG's, and not words
  // with markup between them, which typing would flatten.
  const textable = (el) => el instanceof HTMLElement && !REPLACED.has(el.localName) && kindOf(el) === 'text' && E.source(el) !== null;
  const reattr = (n, name, v) => (v === null ? n.removeAttribute(name) : n.setAttribute(name, v));

  // Type into the selection's words where they are on the slide. Its markup inside (a point's number) can't
  // be typed into meanwhile, and whatever typing does to the element is undone when it ends: the words go
  // into the edits, and web/edits.js puts them on the slide.
  function startText(el, x, y) {
    const source = textable(el) ? E.source(el) : null;   // first: what the slide wrote, before any typing
    if (source === null) { tell("double-click types into text with no markup between its words; edit the rest in the slide's code"); return; }
    if (getComputedStyle(el).visibility === 'hidden') { tell('it is hidden: show it first (the eye)'); return; }
    // an edit's *marks* and line breaks as typed (a \n: a new line in the editable), to type into too; endText
    // draws them again
    const edited = E.unmark(el);
    const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.data.trim());
    const target = !own.length && el.children.length === 1 && !el.children[0].children.length ? el.children[0] : el;
    const c = here(), nodes = [...target.childNodes];
    typingIn = { el, target, slide: c.name, sel: picked.sel, source, nodes,
      data: nodes.map((n) => (n.nodeType === Node.TEXT_NODE ? n.data : null)),
      slot: target.children.length ? nodes.find((n) => n.nodeType === Node.TEXT_NODE && n.data.trim()) : null,
      attrs: [target, ...target.children].map((n) => [n, n.getAttribute('contenteditable'), n.getAttribute('spellcheck')]),
      multi: /pre|break-spaces/.test(getComputedStyle(target).whiteSpace) };   // Enter makes a new line in it
    // The slide's own words as they show, each whitespace run one space (an editable shows its code's line
    // breaks and indents), so every line break in what is typed is one meant: Shift+Enter's or an edit's.
    // endText puts the slide's text back as it was.
    if (!typingIn.multi && !edited) {
      for (const n of nodes) if (n.nodeType === Node.TEXT_NODE && n.data.trim()) n.data = n.data.replace(/\s+/g, ' ');
    }
    typingIn.before = readText(typingIn);
    for (const k of target.children) k.setAttribute('contenteditable', 'false');
    target.setAttribute('spellcheck', 'false');
    try { target.contentEditable = 'plaintext-only'; } catch (err) { /* not in this browser */ }
    if (target.contentEditable !== 'plaintext-only') target.contentEditable = 'true';
    target.addEventListener('blur', onTextBlur);
    target.focus({ preventScroll: true });
    caret(target, typingIn.slot, x, y);
    refresh();
  }
  // The word double-clicked, selected as a double-click does in text; else all the words.
  function caret(el, slot, x, y) {
    const r = document.caretRangeFromPoint && document.caretRangeFromPoint(x, y), node = r && r.startContainer;
    const range = document.createRange();
    if (node && node.nodeType === Node.TEXT_NODE && (slot ? node === slot : el.contains(node))) {
      const word = window.Intl && Intl.Segmenter && [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(node.data)]
        .find((s) => s.isWordLike && s.index <= r.startOffset && r.startOffset <= s.index + s.segment.length);
      range.setStart(node, word ? word.index : r.startOffset);
      if (word) range.setEnd(node, word.index + word.segment.length);
    } else range.selectNodeContents(slot || el);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
  // Ctrl/⌘+A while typing: all the words that can be typed over, not the markup beside them (and the
  // browser's own select-all goes astray in an element that starts with an uneditable part)
  function selectWords() {
    const t = typingIn, range = document.createRange();
    range.selectNodeContents(t.slot && t.slot.isConnected ? t.slot : t.target);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }
  // The words typed: the element's text but for its markup (and whitespace the slide put between its markup);
  // a line break typed is a newline.
  function readText(t) {
    const kids = new Set(t.attrs.slice(1).map(([n]) => n)), was = new Map(t.nodes.map((n, i) => [n, t.data[i]]));
    let out = '';
    const walk = (n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        if (!(t.slot && n !== t.slot && was.get(n) === n.data && !n.data.trim())) out += n.data;
      } else if (n.nodeType === Node.ELEMENT_NODE && !kids.has(n)) {
        if (n.localName === 'br') out += '\n'; else n.childNodes.forEach(walk);
      }
    };
    t.target.childNodes.forEach(walk);
    return out;
  }
  // Focus going elsewhere on the page keeps the text; the window losing focus (another app) doesn't end it.
  function onTextBlur() { if (typingIn && document.hasFocus()) endText(true); }

  // The words selected while typing in or out of italic (n = 1: *…*) or bold (n = 2: **…**), counting the
  // marks around them (***…*** is both), and selected again to toggle back. Through the browser's own
  // typing, so its undo takes it back too. false if no words are selected in the text.
  function mark(n) {
    const sel = getSelection(), r = sel.rangeCount ? sel.getRangeAt(0) : null, node = r && r.startContainer;
    if (!r || r.collapsed || node !== r.endContainer || node.nodeType !== Node.TEXT_NODE
        || !node.parentElement.isContentEditable || !typingIn.target.contains(node)) return false;
    const s = node.data;
    let a = r.startOffset, b = r.endOffset, k = 0;
    while (a < b && /[\s*]/.test(s[a])) a++;     // the words, without spaces or marks at their ends
    while (b > a && /[\s*]/.test(s[b - 1])) b--;
    if (a === b) return false;
    while (k < 3 && s[a - k - 1] === '*' && s[b + k] === '*') k++;
    const m = (n === 1 ? k % 2 === 1 : k >= 2) ? k - n : k + n, words = s.slice(a, b);
    const text = '*'.repeat(m) + words + '*'.repeat(m);
    r.setStart(node, a - k);
    r.setEnd(node, b + k);
    sel.removeAllRanges();
    sel.addRange(r);
    let at = node, end = a - k + m + words.length;
    if (document.execCommand('insertText', false, text)) { at = sel.focusNode; end = sel.focusOffset - m; }
    else node.replaceData(a - k, b - a + 2 * k, text);
    if (at.nodeType === Node.TEXT_NODE && end >= words.length) {
      const again = document.createRange();
      again.setStart(at, end - words.length);
      again.setEnd(at, end);
      sel.removeAllRanges();
      sel.addRange(again);
    }
    return true;
  }

  // Stop typing: keep the words (one undo step) or not. Either way the element gets back the very nodes and
  // attributes it had, and web/edits.js shows the text the edits now give it.
  function endText(keep) {
    const t = typingIn;
    if (!t) return;
    typingIn = null;
    t.target.removeEventListener('blur', onTextBlur);
    const text = keep && t.target.isConnected ? readText(t) : null;
    t.target.replaceChildren(...t.nodes);
    t.nodes.forEach((n, i) => { if (t.data[i] !== null) n.data = t.data[i]; });
    for (const [n, editable, spell] of t.attrs) { reattr(n, 'contenteditable', editable); reattr(n, 'spellcheck', spell); }
    E.apply();   // the marks drawn again, as they were (a change below draws its own)
    const sel = getSelection();
    if (sel.rangeCount && t.el.contains(sel.anchorNode)) sel.removeAllRanges();
    if (text !== null) {
      // the words and their line breaks (where the text keeps its whitespace, all of it), and what shows of them
      const value = t.multi ? text : lines(text), raw = E.get(t.slide, t.sel) || {};
      const shows = (s) => lines(s).trim();
      if (!value.trim()) tell('no words left: to take it off the slide, hide it (the eye)');
      else if (shows(value) !== shows(t.before)) {
        change(() => E.set(t.slide, t.sel, { ...meta({ el: t.el, space: 'u' }, raw),
          text: shows(value) === shows(t.multi ? t.source : words(t.source)) ? null : { value, origHash: E.hash(t.source) } }), 'text', t);
      }
    }
    refresh();
  }

  // the selection's text edit, if the slide's words have changed under it (web/edits.js conflicts())
  const clashOf = () => !multi() && picked && E.conflicts().find((k) => k.slide === picked.slide && k.sel === picked.sel);

  // ---- undo ----------------------------------------------------------------------------------------------

  // Each step keeps the whole edits before and after (they are small), so undo is putting one back.
  function remember(before, kind, where = picked) {
    const after = E.get(), last = undos[undos.length - 1], now = performance.now();
    const sels = where && where !== picked ? (where.sel ? [where.sel] : []) : picks.map((s) => s.sel);
    const key = sels.slice().sort().join('\0');
    if (same(before, after)) return;
    if (kind === 'nudge' && last && last.kind === 'nudge' && last.key === key && now - last.at < MERGE) Object.assign(last, { after, at: now });
    else undos.push({ before, after, kind, key, sels, slide: where ? where.slide : here().name, at: now });
    if (undos.length > 300) undos.shift();
    redos = [];
  }
  function undo() { const a = undos.pop(); if (a) { redos.push(a); restore(a.before, a); } }
  function redo() { const a = redos.pop(); if (a) { undos.push(a); restore(a.after, a); } }
  function restore(edits, a) {
    E.apply({ ...edits, rev: E.get().rev });   // the rev is the file's, whatever it was when this was kept
    const c = here();
    if (a.sels && a.sels.length && a.slide === c.name) {
      const els = a.sels.map((sel) => E.query(c.frame, sel)[0]).filter(Boolean);
      if (els.length) selectMany(els);
    }
    changed();
  }
  // a change made outside a gesture (reset, the format bar, typed text), as one undo step
  function change(fn, kind, where) { const before = E.get(); fn(); remember(before, kind, where); changed(); }

  // ---- saving --------------------------------------------------------------------------------------------

  // On a published static site (http/https outside loopback with no edit server), edits stay in memory for
  // this visit only so refreshing always restores the published deck; file:// and localhost still keep a draft.
  const ephemeral = () => server === false && /^https?:$/.test(location.protocol)
    && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

  async function connect() {
    try {
      server = /^https?:$/.test(location.protocol)
        && (await (await fetch('/__editor/ping', { cache: 'no-store' })).json()).ok === true;
    } catch (err) { server = false; }
    if (ephemeral()) { forget(); refresh(); return; }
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
      if (ephemeral()) { dirty = false; refresh(); return; }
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
    endText(true);
    if (!dirty && !saving) return;
    if (ephemeral()) return;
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

  // The format bar's icons, 14 × 14: a guide line and two boxes lined up on it; lines of text; an eye; two
  // stacked squares, the filled one going back or coming forward.
  const line = (d) => `<path d="${d}" fill="none" stroke-width="1.4"/>`;
  const slab = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" stroke="none"/>`;
  const eye = '<path d="M1 7s2.3-4.2 6-4.2S13 7 13 7s-2.3 4.2-6 4.2S1 7 1 7z" fill="none" stroke-width="1.3"/><circle cx="7" cy="7" r="1.9" stroke="none"/>';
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
    eye,
    'eye-off': eye + line('M2.2 12.2 11.8 1.8'),
    back: '<path d="M9.5 5.5h3v7h-7v-3h4z" stroke="none"/><rect x="1.5" y="1.5" width="7" height="7" rx="1" fill="none" stroke-width="1.2"/>',
    front: '<path d="M4.5 8.5h-3v-7h7v3" fill="none" stroke-width="1.2"/>' + slab(5.5, 5.5, 7, 7),
  }).map(([k, v]) => [k, `<svg viewBox="0 0 14 14" aria-hidden="true">${v}</svg>`]));

  const STYLE = `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; }
    * { box-sizing: border-box; }
    .hover, .box, .coords, .guides b, .ghosts b, .selected b { position: fixed; left: 0; top: 0; pointer-events: none; display: none; }
    .hover { outline: 1px dashed #2f80ff; outline-offset: 1px; }
    .selected b { outline: 1px solid rgba(47, 128, 255, .85); background: rgba(47, 128, 255, .07); }
    .selected.scoped b { outline-color: rgba(242, 163, 58, .9); background: rgba(242, 163, 58, .08); }
    .box { outline: 1.5px solid #2f80ff; box-shadow: 0 0 0 3px rgba(47, 128, 255, .18); }
    .box.multi { outline-style: dashed; box-shadow: 0 0 0 3px rgba(47, 128, 255, .12); }
    .box.multi i { display: none; }
    .box i { position: absolute; width: 9px; height: 9px; margin: -4.5px 0 0 -4.5px; border-radius: 2px;
      background: #fff; border: 1.5px solid #2f80ff; pointer-events: auto; }
    .box i[data-h=nw] { left: 0; top: 0; cursor: nwse-resize; }     .box i[data-h=n] { left: 50%; top: 0; cursor: ns-resize; }
    .box i[data-h=ne] { left: 100%; top: 0; cursor: nesw-resize; }  .box i[data-h=e] { left: 100%; top: 50%; cursor: ew-resize; }
    .box i[data-h=se] { left: 100%; top: 100%; cursor: nwse-resize; } .box i[data-h=s] { left: 50%; top: 100%; cursor: ns-resize; }
    .box i[data-h=sw] { left: 0; top: 100%; cursor: nesw-resize; }  .box i[data-h=w] { left: 0; top: 50%; cursor: ew-resize; }
    .box.text i:not([data-h=e]):not([data-h=w]) { display: none; }
    /* edits going to a step's or a theme's block: the selection in amber */
    .box.scoped { outline-color: #f2a33a; box-shadow: 0 0 0 3px rgba(242, 163, 58, .2); }
    .box.scoped i { border-color: #f2a33a; }
    .box.typing { outline-style: dashed; outline-offset: 3px; box-shadow: none; }
    .box.typing i { display: none; }
    .coords { padding: 2px 5px; border-radius: 3px; background: #2f80ff; color: #fff; white-space: nowrap;
      font: 600 11px/1.3 ui-monospace, Menlo, Consolas, monospace; }
    .guides b { background: #ff3d8b; }
    .guides b.v { width: 1px; } .guides b.h { height: 1px; }
    /* hidden by an edit (still selectable), and text edits in conflict with the slide's words */
    .ghosts b { outline: 1px dashed rgba(154, 160, 166, .8); outline-offset: 1px; }
    .ghosts b::before { content: 'hidden'; position: absolute; left: -2px; bottom: 100%; margin-bottom: 3px; padding: 0 4px;
      border-radius: 3px; font: 600 9px/13px system-ui, sans-serif; letter-spacing: .04em; color: #fff; background: rgba(110, 116, 124, .9); }
    .ghosts b.clash { outline-color: rgba(242, 163, 58, .9); }
    .ghosts b.clash::before { content: 'text changed in the slide'; background: rgba(206, 132, 34, .95); }
    .dock { position: fixed; left: 50%; top: 10px; transform: translateX(-50%); display: flex; flex-direction: column;
      align-items: center; gap: 5px; width: max-content; max-width: calc(100vw - 20px); }
    .dock.low { top: auto; bottom: 10px; flex-direction: column-reverse; }
    .dock.free { transform: none; bottom: auto; flex-direction: column; }
    .bar, .sub, .pop { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; max-width: 100%; padding: 6px 10px;
      border-radius: 9px; pointer-events: auto; user-select: none; -webkit-user-select: none; cursor: default;
      font: 12px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; color: #e8eaed; background: rgba(22, 24, 30, .94);
      box-shadow: 0 6px 24px rgba(0, 0, 0, .35), 0 0 0 1px rgba(255, 255, 255, .08); }
    .tag { padding: 2px 6px; border-radius: 4px; background: #ff3d8b; color: #fff; font-weight: 700; letter-spacing: .06em; cursor: grab; }
    .dock.moving, .dock.moving .tag, .dock.moving .bar, .dock.moving .sub { cursor: grabbing; }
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
    .clash > span { padding: 1px 7px; border-radius: 8px; font-size: 11px; background: rgba(242, 163, 58, .18); color: #f6c46a; cursor: help; }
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
    .sub.scoped { box-shadow: 0 6px 24px rgba(0, 0, 0, .35), 0 0 0 1px rgba(242, 163, 58, .55); }
    .sub > .group { gap: 2px; }
    .sub > .group + .group { padding-left: 10px; border-left: 1px solid rgba(255, 255, 255, .1); }
    .sub button, .pop button { display: inline-grid; place-items: center; min-width: 24px; height: 22px; padding: 0 5px; }
    .sub svg { width: 14px; height: 14px; fill: currentColor; stroke: currentColor; }
    .sub button.on, .pop button.on { background: #2f80ff; color: #fff; }
    .sub [data-box].on { background: rgba(47, 128, 255, .28); color: #cfe0ff; }
    .sub .size { min-width: 6.4em; font: 600 11px ui-monospace, Menlo, Consolas, monospace; }
    .sub .size.auto, .sub .auto { color: #80868d; font-weight: 400; }
    .sub .scope { padding: 1px; border-radius: 6px; background: rgba(255, 255, 255, .05); }
    .sub .scope button { min-width: 0; height: 20px; padding: 0 7px; background: none; color: #9aa0a6; font-size: 11px; }
    .sub .scope button.on { background: rgba(255, 255, 255, .16); color: #fff; }
    .sub.scoped .scope button.on { background: #f2a33a; color: #1d1f24; font-weight: 600; }
    .sub .scope button.has::after { content: ''; display: inline-block; width: 5px; height: 5px; margin-left: 4px;
      border-radius: 50%; background: #f2a33a; vertical-align: 1px; }
    .sub.scoped .scope button.on.has::after { background: #1d1f24; }
    .sub .zval, .sub .pct { font: 600 11px ui-monospace, Menlo, Consolas, monospace; }
    .sub .zval { min-width: 20px; padding: 0 3px; }
    .sub .pct { min-width: 3.6em; }
    .sub .chip { display: inline-flex; gap: 5px; }
    .sub .chip i { width: 12px; height: 12px; border-radius: 3px; background: linear-gradient(var(--tint), var(--tint)), var(--bg, #fbfaf8);
      box-shadow: inset 0 0 0 1px rgba(128, 128, 128, .45); }
    .pop { position: fixed; flex-direction: column; align-items: stretch; gap: 6px; padding: 6px 8px; }
    .pop .row { display: flex; align-items: center; gap: 4px; }
    .pop input[type=range] { width: 130px; padding: 0; border: 0; background: none; accent-color: #2f80ff; }
    .pop .val { min-width: 3.2em; text-align: right; font: 600 11px ui-monospace, Menlo, Consolas, monospace; }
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
  // picked), and nothing in it shows a text cursor or selects text under a drag; but for the text being typed
  // into, which takes a caret and a selection like any text.
  const PAGE = `
    html.deck-editing .reveal .slides .deck-frame, html.deck-editing .reveal .slides .deck-frame * {
      pointer-events: auto !important; cursor: default !important; user-select: none !important; -webkit-user-select: none !important; }
    html.deck-editing.deck-edit-move .reveal .slides .deck-frame * { cursor: move !important; }
    html.deck-editing .reveal .slides .deck-frame [contenteditable]:not([contenteditable="false"]),
    html.deck-editing .reveal .slides .deck-frame [contenteditable]:not([contenteditable="false"]) * {
      cursor: text !important; user-select: text !important; -webkit-user-select: text !important; outline: none !important; }`;

  function build() {
    host = Object.assign(document.createElement('div'), { id: 'deck-editor' });
    const root = host.attachShadow({ mode: 'open' });
    const button = (act, text, title) => `<button data-do="${act}" title="${esc(title)}">${text}</button>`;
    root.innerHTML = `<style>${STYLE}</style>
      <div class="ghosts"></div><div class="selected"></div><div class="hover"></div><div class="guides"></div>
      <div class="box">${HANDLES.map((h) => `<i data-h="${h}"></i>`).join('')}</div>
      <div class="coords"></div>
      <div class="dock"><div class="bar">
        <span class="tag" title="Drag toolbar to move · double-click to re-dock">⋮⋮ EDIT</span><span class="name"></span>
        <span class="group">${button('step-back', '◀', 'Previous step')}<span class="step"></span>${button('step-on', '▶', 'Next step')}</span>
        <span class="crumbs"></span>
        <span class="group clash" hidden><span>text changed in the slide</span>${button('keep', 'Keep mine',
          'Show your text on the slide\'s new words (the edit is kept, made on them)')}${button('source', 'Use source',
          'Drop your text edit: the slide\'s words show')}</span>
        <span class="group">${['x', 'y', 'w', 'h'].map((k) => `<label title="${k === 'x' || k === 'y'
          ? 'From the frame\'s top-left corner' : 'Size'}, in u (1/100 of the frame\'s width; the frame is 100 × 56.25 u)">${
          k.toUpperCase()}<input data-k="${k}" inputmode="decimal" spellcheck="false"></label>`).join('')}</span>
        <span class="group">${button('undo', '↶', 'Undo (Ctrl/⌘+Z)')}${button('redo', '↷', 'Redo (Ctrl/⌘+Shift+Z)')}</span>
        <span class="group">${button('reset', 'Reset', 'Put the selection back where and as the slide draws it')}${
          button('reset-slide', 'Reset slide', 'Take every edit off this slide')}</span>
        <span class="status"></span>
        ${button('reload', 'Reload', 'Take the edits on disk and drop these')}${button('overwrite', 'Overwrite', 'Save these over the edits on disk')}
        ${button('download', 'Download edits.js', "Save the edits as a file for this talk's data/ folder")}
        ${button('done', 'Done (E)', 'Leave the editor')}
      </div>
      <div class="sub" hidden>
        <span class="group scope"><button data-scope="all" title="Edits apply at every step, in both themes">All</button><button
          data-scope="step" title="Edits apply only at the step on show"></button><button data-scope="theme"></button></span>
        <span class="group">${Object.entries(BOX).map(([w, [axis, at, , what]]) => `<button data-box="${w}" title="Box: its ${
          what} at ${at}% of the frame's ${axis === 'x' ? 'width' : 'height'}">${ICONS[w]}</button>`).join('')}</span>
        <span class="group text">${ALIGNS.map((a) => `<button data-align="${a}" title="Text: align ${a}">${ICONS[`text-${a}`]}</button>`).join('')}<button
          data-bold title="Bold" style="font-weight:700">B</button><button data-italic title="Italic" style="font-style:italic;font-family:Georgia,serif">I</button></span>
        <span class="group text"><button data-font="-1" title="Text: one size smaller on the type scale">A−</button><button
          data-pop="font" class="size"></button><button data-font="1" title="Text: one size larger on the type scale">A+</button></span>
        <span class="group text"><span class="swatches">${['', ...COLORS].map((c) => `<button data-color="${c}" title="${
          c ? `Text: --${c}` : 'Text: the slide\'s own colour'}"${c ? ` style="--c: var(--${c})"` : ''}></button>`).join('')}</span></span>
        <span class="group"><button data-hide></button><span class="group z"><button data-z="-1" title="Send back (z-index −1)">${
          ICONS.back}</button><button data-z="0" class="zval"></button><button data-z="1" title="Bring forward (z-index +1)">${
          ICONS.front}</button></span><button data-pop="opacity" class="pct" title="Opacity"></button><button data-pop="fill"
          class="chip" title="Fill: a tint of a theme colour behind it"><i></i>Fill</button></span>
      </div></div>
      <div class="pop" hidden></div>
      <i class="ruler"></i>`;
    const $ = (s) => root.querySelector(s);
    ui = { root, dock: $('.dock'), hover: $('.hover'), box: $('.box'), selected: $('.selected'), coords: $('.coords'), guides: $('.guides'),
           ghosts: $('.ghosts'), name: $('.name'), step: $('.step'), crumbs: $('.crumbs'), status: $('.status'),
           clash: $('.clash'), sub: $('.sub'), size: $('.size'), ruler: $('.ruler'), pop: $('.pop'),
           text: [...root.querySelectorAll('.sub .text')], boxes: [...root.querySelectorAll('[data-box]')],
           scopes: [...root.querySelectorAll('[data-scope]')], hide: $('[data-hide]'), z: $('.z'), zval: $('.zval'),
           pct: $('.pct'), fill: $('.chip'), nums: [...root.querySelectorAll('input')], do: {} };
    root.querySelectorAll('[data-do]').forEach((b) => { ui.do[b.dataset.do] = b; });
    document.body.append(host);
    ui.page = Object.assign(document.createElement('style'), { id: 'deck-editor-page', textContent: PAGE });
    ui.live = Object.assign(document.createElement('style'), { id: 'deck-editor-live' });
    document.head.append(ui.page, ui.live);

    // Buttons never take focus, so the arrow keys and E stay with the deck (and text being typed into keeps
    // its caret). Keys typed into a box stay in it: Reveal reads keys on the document, where it sees the host,
    // not the box.
    root.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
    root.addEventListener('keydown', (e) => {
      if (!e.target.matches('input')) return;
      e.stopPropagation();
      if (e.key === 'Escape' && e.target.dataset.k) e.target.value = e.target.dataset.was;   // back as it was: no 'change' on blur
      if (e.key === 'Escape' || e.key === 'Enter') e.target.blur();    // Enter has fired 'change' already
      if (e.key === 'Escape' && ui.pop.contains(e.target)) closePop();
    });
    root.addEventListener('focusin', (e) => { if (e.target.matches('input')) e.target.dataset.was = e.target.value; });
    root.addEventListener('input', (e) => { if (e.target.dataset.fade !== undefined) fade(+e.target.value / 100, false); });
    root.addEventListener('change', (e) => {
      if (e.target.dataset.k) typed(e.target.dataset.k, parseFloat(e.target.value));
      else if (e.target.dataset.fade !== undefined) fade(+e.target.value / 100, true);
      else if (e.target.dataset.fnum !== undefined) {
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v)) put('font', round(Math.min(12, Math.max(0.6, v)), 2));
      }
    });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      // B and I on words selected while typing mark those words, and typing goes on
      if (b && typingIn && (b.dataset.bold !== undefined || b.dataset.italic !== undefined)
          && mark(b.dataset.bold !== undefined ? 2 : 1)) return;
      if (b && typingIn) endText(true);   // the text first, as one step, then whatever the button does
      if (b && b.dataset.do) act(b.dataset.do);
      else if (b && b.dataset.crumb) select(chain[+b.dataset.crumb]);
      else if (b && picked && (ui.sub.contains(b) || ui.pop.contains(b))) format(b);
    });
    root.querySelectorAll('.box i').forEach((h) => h.addEventListener('pointerdown', (e) => grab(e, h.dataset.h)));
    // Drag the toolbar from its EDIT grip or any empty bar space; double-click snaps it back to auto-dock.
    ui.dock.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button, input, label')) return;
      const start = { x: e.clientX, y: e.clientY }, box = ui.dock.getBoundingClientRect();
      let moved = false;
      const move = (ev) => {
        const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        if (!moved) { moved = true; closePop(); ui.dock.classList.add('moving'); }
        placeDock(box.left + dx, box.top + dy);
      };
      const done = () => {
        ui.dock.classList.remove('moving');
        removeEventListener('pointermove', move, true);
        removeEventListener('pointerup', done, true);
        removeEventListener('pointercancel', done, true);
      };
      addEventListener('pointermove', move, true);
      addEventListener('pointerup', done, true);
      addEventListener('pointercancel', done, true);
    });
    ui.dock.addEventListener('dblclick', (e) => {
      if (e.target.closest('button, input, label')) return;
      dockFree = false;
      ui.dock.classList.remove('free');
      ui.dock.style.left = ui.dock.style.top = '';
      dock();
    });
    addEventListener('resize', () => {
      if (dockFree && active) placeDock(parseFloat(ui.dock.style.left) || 0, parseFloat(ui.dock.style.top) || 0);
    });

    Deck.on('enter', (s) => { if (active && s.index === Reveal.getIndices().h) refresh(); });
    // the slide was rebuilt (it had gone out of range): find every selected element again in the new one
    Deck.on('mount', (s) => {
      if (typingIn && !typingIn.el.isConnected) endText(false);
      if (!active || !picked || s.name !== picked.slide) return;
      const kept = [];
      for (const item of picks) {
        const el = E.query(s.frame, item.sel)[0];
        if (el) { item.el = el; kept.push(item); }
      }
      if (kept.length) applyPicks(kept); else select(null);
    });
    Reveal.on('slidechanged', () => { if (active) { wanted = null; hovered = null; scope = 'all'; select(null); } });
    Reveal.on('overviewshown', () => pause(true));
    Reveal.on('overviewhidden', () => pause(false));
    addEventListener('pagehide', flush);
  }

  function act(name) {
    const c = here(), clash = clashOf();
    if (name === 'step-back') Reveal.prevFragment();
    else if (name === 'step-on') Reveal.nextFragment();
    else if (name === 'undo') undo();
    else if (name === 'redo') redo();
    else if (name === 'reset' && picks.length) change(() => { for (const s of picks) E.reset(c.name, s.sel); }, 'reset');
    else if (name === 'reset-slide') change(() => E.reset(c.name), 'reset');
    // a text conflict: the edit made on the slide's new words, or the slide's words
    else if (name === 'keep' && clash && clash.hash) {
      change(() => E.set(c.name, picked.sel, { text: { ...E.get(c.name, picked.sel).text, origHash: clash.hash } }), 'text');
    } else if (name === 'source' && clash) change(() => E.set(c.name, picked.sel, { text: null }), 'text');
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
    ui.do.reset.disabled = !picks.length || !picks.some((s) => E.get(c.name, s.sel));
    ui.do['reset-slide'].disabled = !E.get(c.name);
    // what to outline on this slide: what an edit hides, and text edits the slide's words have overtaken
    const entry = E.get(c.name);
    marks = entry ? Object.entries(entry.els).filter(([sel, r]) => E.valid(sel) && hides(r)).map(([sel]) => [sel, 'gone']) : [];
    for (const k of E.conflicts()) if (k.slide === c.name && E.valid(k.sel)) marks.push([k.sel, 'clash']);
    const clash = clashOf();
    ui.clash.hidden = !clash;
    if (clash) {
      ui.clash.firstElementChild.title = `Your text: “${words(clash.value)}”\nThe slide's words now: ${
        clash.source === null ? '(none of its own to edit)' : `“${words(clash.source)}”`}`;
      ui.do.keep.disabled = !clash.hash;
    }
    crumbs(c);
    formats(c);
    status();
  }

  // The format bar: there while something is selected, showing what the edits give it here (at this step, in
  // this theme) and where the next edit goes. Its text controls only for what has text of its own to set (not
  // an image, a canvas's stage or an SVG drawing whole); stacking and Fill not for SVG parts.
  function formats(c) {
    ui.sub.hidden = !picked;
    if (!picked) { closePop(); return; }
    if (scope === 'step' && c.steps < 2) scope = 'all';
    const raw = E.get(c.name, picked.sel) || {}, rec = view(raw), svg = picked.space === 'svg';
    ui.sub.classList.toggle('scoped', !!at());
    ui.box.classList.toggle('scoped', !!at());
    ui.selected.classList.toggle('scoped', !!at());
    for (const b of ui.scopes) b.classList.toggle('on', b.dataset.scope === scope);
    ui.scopes[1].hidden = c.steps < 2;
    ui.scopes[1].textContent = `Step ${c.step}`;
    ui.scopes[1].classList.toggle('has', !!(raw[`@${c.step}`] && Object.keys(raw[`@${c.step}`]).length));
    ui.scopes[2].textContent = Deck.theme === 'dark' ? 'Dark' : 'Light';
    ui.scopes[2].title = `Edits apply only in the ${Deck.theme} theme`;
    ui.scopes[2].classList.toggle('has', !!(raw[`@${Deck.theme}`] && Object.keys(raw[`@${Deck.theme}`]).length));
    // the look: shown or not, stacking, opacity, tint
    const hidden = rec.hidden === true, z = Number.isInteger(rec.z) ? rec.z : null;
    const o = typeof rec.opacity === 'number' ? rec.opacity : 1, [tok, pct] = tintOf(rec.bg);
    ui.hide.classList.toggle('on', hidden);
    ui.hide.innerHTML = ICONS[hidden ? 'eye-off' : 'eye'];
    ui.hide.title = hidden ? 'Hidden, its space kept: click to show it' : 'Hide it (its space stays; while editing it shows as a ghost)';
    ui.z.hidden = ui.fill.hidden = svg;
    ui.zval.textContent = z === null ? 'z' : z > 0 ? `+${z}` : String(z).replace('-', '−');
    ui.zval.classList.toggle('auto', z === null);
    ui.zval.title = z === null ? 'Stacking: as the slide has it' : `Stacking: z-index ${z}; click for the slide's own`;
    ui.pct.textContent = `${Math.round(o * 100)}%`;
    ui.pct.classList.toggle('auto', o >= 1);
    ui.fill.classList.toggle('auto', !tok);
    ui.fill.style.setProperty('--tint', tok ? `color-mix(in srgb, var(--${tok}) ${pct}%, transparent)` : 'transparent');
    ui.fill.title = tok ? `Fill: --${tok} at ${pct}%` : 'Fill: a tint of a theme colour behind it';
    if (pop) { syncPop(rec); placePop(ui.sub.querySelector(`[data-pop="${pop}"]`)); }
    const text = picked.kind !== 'img' && !!picked.el.textContent.trim();
    for (const g of ui.text) g.hidden = !text;
    if (!text) return;
    ui.sub.querySelectorAll('[data-align]').forEach((b) => b.classList.toggle('on', b.dataset.align === rec.align));
    ui.sub.querySelector('[data-bold]').classList.toggle('on', parseFloat(getComputedStyle(picked.el).fontWeight) >= 600);
    ui.sub.querySelector('[data-italic]').classList.toggle('on', getComputedStyle(picked.el).fontStyle === 'italic');
    ui.sub.querySelectorAll('[data-color]').forEach((b) => b.classList.toggle('on', b.dataset.color === (COLORS.includes(rec.color) ? rec.color : '')));
    const size = fontAt(rec), isTok = FONTS.includes(rec.font), isNum = typeof rec.font === 'number';
    ui.size.textContent = isTok ? rec.font : isNum ? `${rec.font.toFixed(1)}u` : 'auto';
    ui.size.classList.toggle('auto', !isTok && !isNum);
    ui.size.title = isTok ? `Text: --t-${rec.font} (click for custom size or auto)`
      : isNum ? `Text: custom ${rec.font.toFixed(1)} u (click to change or reset)`
      : `Text: the slide's own size, nearest ${FONTS[size]} (click for custom size)`;
    ui.sub.querySelector('[data-font="-1"]').disabled = size <= 0;
    ui.sub.querySelector('[data-font="1"]').disabled = size >= FONTS.length - 1;
  }

  // The selection and the ancestors it could be swapped for, nearest last, and what kind of thing it is.
  function crumbs(c) {
    chain = [];
    if (!picked) { ui.crumbs.innerHTML = '<span class="hint">click to select · Ctrl/⌘+click for multi</span>'; ui.crumbs.title = ''; return; }
    if (multi()) {
      ui.crumbs.innerHTML = `<span class="pill">${picks.length} selected</span><span class="hint" style="margin-left:6px">Ctrl/⌘+click · drag/arrows</span>`;
      ui.crumbs.title = picks.map((s) => s.sel).join('\n');
      return;
    }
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
    if (getComputedStyle(el).visibility === 'hidden') out.push(['hidden', 'Not shown here, its space kept: the eye in the format bar shows it']);
    return out;
  }

  function status() {
    const [text, tone, tip] = conflict ? ['changed on disk', 'bad', 'Another page saved data/edits.js since this one loaded it: Reload takes those, Overwrite keeps these']
      : failed ? [`not saved: ${failed}`, 'bad', 'Kept in this browser meanwhile; Ctrl/⌘+S tries again']
      : ephemeral() ? ['sandbox · refresh resets', 'warn', 'Static site: edits are not saved here and reset on refresh. Download edits.js if you want to keep them.']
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
    const isMulti = multi();
    const r = isMulti ? unionRect(picks) : (picked && picked.el.isConnected ? rectOf(picked.el) : null);
    place(ui.box, r);
    ui.box.classList.toggle('multi', isMulti);
    ui.box.classList.toggle('text', !isMulti && !!picked && picked.kind === 'text');
    ui.box.classList.toggle('typing', !!typingIn);
    const items = isMulti ? picks.filter((s) => s.el.isConnected) : [];
    while (ui.selected.childElementCount < items.length) ui.selected.append(document.createElement('b'));
    [...ui.selected.children].forEach((b, i) => place(b, items[i] ? rectOf(items[i].el) : null));
    place(ui.hover, hovered && hovered.isConnected && !isPicked(hovered) ? rectOf(hovered) : null);
    const c = here(), ghosts = marked(c);
    while (ui.ghosts.childElementCount < ghosts.length) ui.ghosts.append(document.createElement('b'));
    [...ui.ghosts.children].forEach((b, i) => {
      b.className = ghosts[i] ? ghosts[i][1] : '';
      place(b, ghosts[i] ? rectOf(ghosts[i][0]) : null);
    });
    const { f, u } = grid();
    const v = r && { x: (r.left - f.left) / u, y: (r.top - f.top) / u, w: r.width / u, h: r.height / u };
    if (v && !typingIn) {
      ui.coords.textContent = drag && drag.type === 'resize' && !drag.pending
        ? `${v.w.toFixed(1)} × ${v.h.toFixed(1)} u`
        : isMulti ? `${items.length} items · ${v.x.toFixed(1)}, ${v.y.toFixed(1)} u`
        : `${v.x.toFixed(1)}, ${v.y.toFixed(1)} u`;
      const below = r.bottom + 30 < innerHeight;
      Object.assign(ui.coords.style, { display: 'block', left: `${Math.max(4, r.left)}px`, top: `${below ? r.bottom + 8 : r.top - 26}px` });
    } else ui.coords.style.display = 'none';
    // a box alignment that holds already is lit
    if (r) for (const b of ui.boxes) b.classList.toggle('on', Math.abs(offBy(b.dataset.box, r, f)) < 0.05 * u);
    for (const input of ui.nums) {
      if (!input.dataset.k) continue;
      input.disabled = !v || (isMulti && (input.dataset.k === 'w' || input.dataset.k === 'h'));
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
  // The toolbar moves to the other end of the window when it would cover the selection, unless dragged by hand.
  let dockFree = false;
  function placeDock(x, y) {
    dockFree = true;
    ui.dock.classList.remove('low');
    ui.dock.classList.add('free');
    const b = ui.dock.getBoundingClientRect();
    ui.dock.style.left = `${Math.min(Math.max(x, 6), Math.max(6, innerWidth - b.width - 6))}px`;
    ui.dock.style.top = `${Math.min(Math.max(y, 6), Math.max(6, innerHeight - b.height - 6))}px`;
  }
  function dock() {
    if (!picked || dockFree) return;
    const r = multi() ? unionRect(picks) : rectOf(picked.el);
    if (!r) return;
    const covered = () => { const b = ui.dock.getBoundingClientRect(); return r.top < b.bottom + 8 && r.bottom > b.top - 8 && r.left < b.right && r.right > b.left; };
    if (!covered()) return;
    ui.dock.classList.toggle('low');
    if (covered()) ui.dock.classList.remove('low');
    if (pop) placePop(ui.sub.querySelector(`[data-pop="${pop}"]`));
  }

  // ---- input ---------------------------------------------------------------------------------------------

  // A press, key or click the editor takes: on the slides (not on the footer or the editor's own UI), while open.
  const engaged = (e) => active && !paused && e.target instanceof Element && !!e.target.closest('.reveal .slides');
  const typing = (e) => { const t = e.composedPath()[0]; return t instanceof HTMLInputElement && ui.root.contains(t); };
  // a press in the text being typed into: the browser's (a caret, a selection), and no one else's
  const inText = (e) => !!typingIn && e.target instanceof Node && typingIn.el.contains(e.target);
  function swallow(e) { if (inText(e)) e.stopImmediatePropagation(); else if (engaged(e)) stop(e); }

  function onDown(e) {
    if (inText(e)) { e.stopImmediatePropagation(); return; }
    if (!engaged(e)) return;
    stop(e);
    endText(true);   // a press anywhere else on the slide keeps the text, then does what a press does
    closePop();
    if (ui.root.activeElement) ui.root.activeElement.blur();
    if (e.button !== 0 && e.button !== 2) return;
    const x = e.clientX, y = e.clientY;
    // Ctrl/⌘+click (or Shift+click): add or remove the element under the pointer from the multi-selection.
    if ((e.metaKey || e.ctrlKey || e.shiftKey) && e.button === 0) {
      const hit = pick(x, y, e.altKey);
      if (hit) togglePick(hit);
      return;
    }
    // A press on the selection (or inside a multi-selection's group box) may drag it (with Alt, unsnapped).
    // Let go without moving and it picks what is under the pointer instead: with Alt, the next thing down.
    const ur = multi() ? unionRect(picks) : null;
    const hitSel = picks.length && (picks.some((s) => s.el.isConnected && inside(rectOf(s.el), x, y)) || (ur && inside(ur, x, y)));
    if (hitSel && e.button === 0) {
      drag = { type: 'move', x, y, pending: true, repick: true, next: e.altKey };
      return;
    }
    select(pick(x, y));
    if (picked && e.button === 0) drag = { type: 'move', x, y, pending: true };
  }
  // a resize handle (in the shadow root; the window's listeners leave presses there alone)
  function grab(e, handle) {
    if (!active || paused || !picked || multi() || typingIn || e.button !== 0) return;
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
      if (!(d.type === 'move' ? beginGroup(d) : begin(d))) { drag = null; return; }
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
  // a double-click on a single selection's words: type into them
  function onDbl(e) {
    if (inText(e)) { e.stopImmediatePropagation(); return; }   // a word, which the browser selects
    if (!engaged(e)) return;
    stop(e);
    if (!multi() && picked && e.button === 0 && inside(rectOf(picked.el), e.clientX, e.clientY)) startText(picked.el, e.clientX, e.clientY);
  }
  function onKey(e) {
    const mod = e.metaKey || e.ctrlKey, key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    // Typing: every key is the text's (arrows, Backspace, the browser's own undo), and no deck, Reveal or
    // editor shortcut, but for these
    if (typingIn) {
      if (e.isComposing) e.stopImmediatePropagation();
      else if (key === 'Escape') { stop(e); endText(false); }
      // Enter keeps the text; Shift+Enter is the browser's, a line break (readText reads it as \n)
      else if (key === 'Enter' && (mod || (!typingIn.multi && !e.shiftKey))) { stop(e); endText(true); }
      else if (mod && key === 's') { stop(e); endText(true); save(); }
      else if (mod && key === 'a' && !e.shiftKey) { stop(e); selectWords(); }
      else if (mod && (key === 'i' || key === 'b') && !e.shiftKey && !e.altKey) {
        stop(e);
        if (!mark(key === 'i' ? 1 : 2)) tell(`select words to make them ${key === 'i' ? 'italic' : 'bold'}`);
      } else e.stopImmediatePropagation();
      return;
    }
    if (mod && key === 's') {
      stop(e);
      failed = '';
      if (!dirty) tell(server === false ? 'no edit server: Download edits.js' : 'nothing new to save');
      save();
      return;
    }
    if (paused || typing(e)) return;
    if (mod && (key === 'z' || key === 'y')) { stop(e); if (key === 'y' || e.shiftKey) redo(); else undo(); return; }
    if (pop && key === 'Escape') { stop(e); closePop(); return; }
    if (!picked || mod) return;   // without a selection the arrows still step the deck
    if (key === 'Escape') { stop(e); select(null); return; }
    const dir = NUDGE[key];
    if (dir) { stop(e); nudge(dir, e.shiftKey ? 0.1 : e.altKey ? 2 : 0.5); }
  }
  function onTextKey(e) { if (typingIn) e.stopImmediatePropagation(); }   // keypress, keyup: the text's too
  const LISTENERS = { pointerdown: onDown, pointermove: onMove, pointerup: onUp, pointercancel: onUp, keydown: onKey,
    keypress: onTextKey, keyup: onTextKey, mousedown: swallow, mouseup: swallow, click: swallow, dblclick: onDbl,
    auxclick: swallow, contextmenu: swallow };

  function loop() {
    raf = requestAnimationFrame(loop);
    const c = here();
    if (paused || !c) return;
    if (wanted && wanted.slide === c.name) {
      const sels = Array.isArray(wanted.sels) && wanted.sels.length ? wanted.sels : (wanted.sel ? [wanted.sel] : []);
      const els = sels.map((sel) => E.query(c.frame, sel)[0]).filter(Boolean);
      if (els.length) { wanted = null; selectMany(els); }
    }
    if (point && !drag) {
      hovered = point.over ? pick(point.x, point.y) : null;
      const ur = multi() ? unionRect(picks) : null;
      const onIt = point.over && picked && !typingIn && (picks.some((s) => s.el.isConnected && inside(rectOf(s.el), point.x, point.y)) || (ur && inside(ur, point.x, point.y)));
      document.documentElement.classList.toggle('deck-edit-move', !!onIt);
      point = null;
    }
    paint();
  }

  // ---- open, close ---------------------------------------------------------------------------------------

  function pause(on) {
    if (!active) return;
    if (on) { endText(true); closePop(); }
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
    endText(true);
    save();
    select(null);
    active = false;
    drag = null; hovered = null; wanted = null; scope = 'all';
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
