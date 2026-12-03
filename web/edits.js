// Layout edits: where an element was moved and how big it was made, kept as data beside the talk
// (talks/<talk>/data/edits.js) and applied as one stylesheet, so a slide's code never changes and the edits
// show everywhere the deck does: from disk, in the overview, in PDFs. The slide editor (web/editor.js, press
// E) makes them; this file only applies them, and loads with every deck.
//
//   window.DATA.edits = { version: 1, rev: 0, slides: {
//     'figure-points': { params: {}, els: {
//       '.deck-heading': { space: 'u', dx: 1.5, dy: -0.4, font: 'lead' },   // moved right and up, in u; smaller
//       '.fp-col': { space: 'u', dx: -2, w: 34, '@3': { dy: 4 } },           // narrower; lower at step 3 only
//       '.fp-fig > svg > g:nth-of-type(2)': { space: 'svg', dx: 12, dy: -8, s: 1.2, color: 'accent' },   // SVG user units
//     } } } }
//
// A selector is read inside the slide's frame (`:scope > ...` is a path from the frame itself). A record:
//   space   'u': an HTML element, moved and sized in u (1/100 of the frame's width);
//           'svg': a part of an SVG drawing, moved in its user units and scaled by `s`
//   dx dy   move it (CSS translate, so it composes with the slide's own transforms and reveals)
//   w h     its width and height, in u (an image given only w keeps its shape)
//   s       scale, about its top-left corner (svg)
//   font    its text's size, a step of the type scale: 'micro' 'caption' 'small' 'body' 'lead' 'heading' 'display'
//   color   its text's colour, a theme colour: 'fg' 'muted' 'detail' 'accent' 'done' 'plot-1'..'plot-5' (each
//           theme gives its own); an SVG part's fill
//   align   its text's alignment: 'left' 'center' 'right' (text-anchor too, in an SVG)
//           These three take tokens of the design language only, never a raw size or colour; in an SVG they
//           also reach the <text> inside a group (a <text> sets its own size and fill, which would win).
//   @k      overrides at step k only (exactly k, like data-show); @dark, @light: in one theme only.
//           A block overrides only the keys it gives; where a step's and a theme's both give one, the
//           step's wins. Blocks nest for one step in one theme: '@2': { '@dark': {...} }.
//   _...    the editor's bookkeeping (_fp: what the element was, _box: where the slide drew it); never styled
// A key not in PROPS below, or a value it does not take, is kept as it is and not styled, so data from a newer
// editor survives this file.
//
// Deck.edits: get(slide?, sel?) · set(slide, sel, patch) (a null value removes a key) · reset(slide, sel?)
// · audit() (does every selector still find one element, the same one?) · toJSON() · toJS() (the text of
// data/edits.js) · apply(data?) (restyle; given data, replace the edits with it first) · loadLocal(key?) ·
// saveLocal(key?) (a draft in this browser) · tokens (what font, color and align take). Load this after
// deck.js; data/edits.js may come anywhere.
(function () {
  'use strict';

  const HEAD = '// Slide layout edits from the slide editor (E in the deck); web/edits.js applies them.\n';
  // classes the deck switches on and off as it runs: never part of a selector or of what an element is
  const RUNTIME = new Set(['reveal-in', 'in', 'instant', 'visible', 'current', 'off-stage']);

  const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const num = (v) => String(+v.toFixed(4));
  const u = (v) => `calc(${num(v)} * var(--u))`;
  // the same data with every object's keys sorted, so saved files only differ where the edits do
  const canonical = (x) => (Array.isArray(x) ? x.map(canonical) : isObj(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canonical(x[k])])) : x);

  // The tokens the text keys take (tools/edit_server.py checks the same lists): the type scale smallest
  // first (--t-*), the theme colours (--fg ...), the alignments.
  const FONTS = ['micro', 'caption', 'small', 'body', 'lead', 'heading', 'display'];
  const COLORS = ['fg', 'muted', 'detail', 'accent', 'done', 'plot-1', 'plot-2', 'plot-3', 'plot-4', 'plot-5'];
  const ALIGNS = ['left', 'center', 'right'];
  const ANCHOR = { left: 'start', center: 'middle', right: 'end' };
  const oneOf = (list) => (v) => list.includes(v);

  // How a record's keys become CSS. Each row reads its keys (each a finite number, or one of the row's
  // tokens, or the row is skipped) and gives declarations, set !important so they outrank the slide's own
  // rules. `text`: in an SVG, the row is also set on the <text> inside the part. Later stages add rows here.
  const PROPS = [
    { keys: ['dx', 'dy'], css: (r) => ({ translate: r.space === 'svg'
      ? `${num(r.dx || 0)}px ${num(r.dy || 0)}px`        // in an SVG, CSS px are user units
      : `${u(r.dx || 0)} ${u(r.dy || 0)}` }) },
    // fill-box: the origin is the drawing's own corner, not the SVG's
    { keys: ['s'], css: (r) => ({ scale: num(r.s), 'transform-box': 'fill-box', 'transform-origin': '0 0' }) },
    // a size has to win over whatever else sizes the element: limits, a flex item's basis, padding
    { keys: ['w'], css: (r) => ({ width: u(r.w), 'min-width': '0', 'max-width': 'none', flex: 'none', 'box-sizing': 'border-box' }) },
    { keys: ['h'], css: (r) => ({ height: u(r.h), 'min-height': '0', 'max-height': 'none', flex: 'none', 'box-sizing': 'border-box' }) },
    { keys: ['font'], ok: oneOf(FONTS), text: true, css: (r) => ({ 'font-size': `var(--t-${r.font})` }) },
    { keys: ['color'], ok: oneOf(COLORS), text: true, css: (r) => ({ [r.space === 'svg' ? 'fill' : 'color']: `var(--${r.color})` }) },
    { keys: ['align'], ok: oneOf(ALIGNS), text: true, css: (r) => ({ 'text-align': r.align,
      ...(r.space === 'svg' && { 'text-anchor': ANCHOR[r.align] }) }) },
  ];

  // the declarations of a record, or (text) only those an SVG part passes to its <text>
  function declarations(r, text = false) {
    const css = {};
    for (const row of PROPS) {
      if (text && !row.text) continue;
      const given = row.keys.filter((k) => r[k] !== undefined && r[k] !== null);
      if (given.length && given.every((k) => (row.ok || finite)(r[k]))) Object.assign(css, row.css(r));
    }
    return Object.entries(css).map(([k, v]) => `${k}: ${v} !important;`).join(' ');
  }

  // A selector list split at its top-level commas (not those inside :is(...) or [attr="a,b"]).
  function split(sel) {
    const parts = [];
    let depth = 0, quote = '', from = 0;
    for (let i = 0; i < sel.length; i++) {
      const c = sel[i];
      if (c === '\\') i++;
      else if (quote) { if (c === quote) quote = ''; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === ',' && !depth) { parts.push(sel.slice(from, i)); from = i + 1; }
    }
    parts.push(sel.slice(from));
    return parts.map((s) => s.trim()).filter(Boolean);
  }
  const scoped = (sel) => split(sel).map((s) => (s.startsWith(':scope') ? s : `:scope ${s}`)).join(', ');

  // A selector must be one: nothing that could close the rule or open a comment, and it must parse.
  const probe = document.createDocumentFragment();
  function valid(sel) {
    if (typeof sel !== 'string' || !sel.trim() || /[{};<]|\/\*|\*\//.test(sel)) return false;
    try { probe.querySelector(scoped(sel)); return true; } catch (err) { return false; }
  }

  // The stylesheet selector for a record (or one of its @ blocks): the slide's frame, at a step and in a
  // theme if the block says so, then the selector, each part of a list scoped the same way.
  function selector(slide, sel, at = {}, suffix = '') {
    const name = String(slide).replace(/["\\]/g, '\\$&');
    const frame = `section[data-slide="${name}"] > .deck-frame${at.step ? `[data-step="${at.step}"]` : ''}`;
    const root = at.theme ? `:root[data-theme="${at.theme}"] ` : '';
    return split(sel).map((s) => root + (s.startsWith(':scope') ? frame + s.slice(6) : `${frame} ${s}`) + suffix).join(', ');
  }

  // A record as it applies at a step and in a theme (either may be null): its own keys, then its theme block,
  // then its step block (a step wins where both give a key), each block read the same way.
  function resolve(rec, step, theme) {
    const r = {};
    for (const [k, v] of Object.entries(rec)) if (k[0] !== '@') r[k] = v;
    for (const key of [theme && `@${theme}`, step && `@${step}`]) {
      if (key && isObj(rec[key])) Object.assign(r, resolve(rec[key], step, theme));
    }
    return r;
  }
  // the steps and themes a record's blocks name, at any depth
  function contexts(rec, steps = new Set(), themes = new Set()) {
    for (const [k, v] of Object.entries(rec)) {
      if (!isObj(v)) continue;
      if (/^@\d+$/.test(k)) steps.add(k.slice(1));
      else if (/^@(dark|light)$/.test(k)) themes.add(k.slice(1));
      else continue;
      contexts(v, steps, themes);
    }
    return [steps, themes];
  }

  // One complete rule for every step and theme the record names, and their pairs: a translate needs both dx
  // and dy whichever block gave them, so blocks are merged here rather than left to the cascade. The rule for
  // a step and a theme outranks the theme's alone, which outranks the step's alone, which outranks the base.
  function rules(out, slide, sel, rec) {
    const [steps, themes] = contexts(rec);
    for (const step of [null, ...steps]) {
      for (const theme of [null, ...themes]) {
        const r = resolve(rec, step, theme), at = { step, theme };
        const css = declarations(r);
        if (css) out.push(`${selector(slide, sel, at)} { ${css} }`);
        const text = r.space === 'svg' && declarations(r, true);
        if (text) out.push(`${selector(slide, sel, at, ' text')} { ${text} }`);
        // an image, SVG or video given a width alone keeps its shape
        if (r.space !== 'svg' && finite(r.w) && (r.h === undefined || r.h === null)) {
          out.push(`${selector(slide, sel, at, ':is(img, svg, video)')} { height: auto !important; }`);
        }
      }
    }
  }

  function compile(S) {
    const out = [];
    for (const [slide, entry] of Object.entries(S.slides)) {
      for (const [sel, rec] of Object.entries(entry.els)) {
        if (!isObj(rec)) continue;
        if (valid(sel)) rules(out, slide, sel, rec);
        else console.warn(`Deck.edits: slide '${slide}': '${sel}' is not a selector; its edit is skipped`);
      }
    }
    return out.join('\n');
  }

  // Any edits object in, a well-formed one out; unknown keys at every level are kept.
  function normalize(data) {
    const S = isObj(data) ? clone(data) : {};
    if (!finite(S.version)) S.version = 1;
    if (!finite(S.rev)) S.rev = 0;
    if (!isObj(S.slides)) S.slides = {};
    for (const [name, entry] of Object.entries(S.slides)) {
      const e = isObj(entry) ? entry : (S.slides[name] = {});
      if (!isObj(e.els)) e.els = {};
      if (!isObj(e.params)) e.params = {};
    }
    return S;
  }

  // The edits in force: window.DATA.edits as the page loaded it, then whatever the editor has made since.
  let S = null;
  const state = () => S || (S = normalize(window.DATA && window.DATA.edits));
  let sheet = null;
  function apply(data) {
    if (data !== undefined) S = normalize(data);
    if (!sheet) sheet = Object.assign(document.createElement('style'), { id: 'deck-edits' });
    if (!sheet.isConnected) document.head.append(sheet);
    sheet.textContent = compile(state());
  }

  // A slide entry with nothing left in it goes, so the file holds only slides that have edits.
  function prune(slide) {
    const e = state().slides[slide];
    if (e && !Object.keys(e.els).length && !Object.keys(e.params).length
        && Object.keys(e).every((k) => k === 'els' || k === 'params')) delete state().slides[slide];
  }

  // What an element is, to tell later whether a selector still finds the same thing: its tag, its own
  // classes and the start of its text.
  function fingerprint(el) {
    return { tag: el.localName, cls: [...el.classList].filter((c) => !RUNTIME.has(c)).join(' '),
             text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) };
  }
  const sameFp = (a, b) => a.tag === b.tag && a.text === b.text
    && String(a.cls).split(' ').sort().join(' ') === String(b.cls).split(' ').sort().join(' ');

  // The elements of a frame that a selector picks, read the way the stylesheet reads it.
  const query = (frame, sel) => [...frame.querySelectorAll(scoped(sel))];
  const sectionOf = (slide) => document.querySelector(
    `.reveal .slides > section[data-slide="${String(slide).replace(/["\\]/g, '\\$&')}"]`);

  // A draft in this browser, per talk folder (a talk with no edit server keeps its edits here).
  const localKey = `deck-edits:${location.pathname.replace(/[^/]*$/, '')}`;

  window.Deck.edits = {
    localKey,
    get(slide, sel) {
      const s = state();
      if (slide === undefined) return clone(s);
      const entry = s.slides[slide];
      if (sel === undefined) return clone(entry) || null;
      return (entry && clone(entry.els[sel])) || null;
    },
    // Merge `patch` into an element's record and restyle at once (the editor measures straight after).
    // A record left with only bookkeeping means the element is back as the slide draws it, and goes.
    set(slide, sel, patch) {
      const s = state();
      const entry = s.slides[slide] || (s.slides[slide] = { els: {}, params: {} });
      const rec = { ...entry.els[sel] };
      for (const [k, v] of Object.entries(patch || {})) {
        if (v === null || v === undefined) delete rec[k]; else rec[k] = clone(v);
      }
      if (Object.keys(rec).some((k) => k !== 'space' && k[0] !== '_')) entry.els[sel] = rec;
      else delete entry.els[sel];
      prune(slide);
      apply();
      return (s.slides[slide] && clone(s.slides[slide].els[sel])) || null;
    },
    reset(slide, sel) {
      const s = state();
      if (sel === undefined) delete s.slides[slide];
      else if (s.slides[slide]) { delete s.slides[slide].els[sel]; prune(slide); }
      apply();
    },
    // One row per edit: 'ok', 'missing' (finds nothing), 'ambiguous' (finds several), 'changed' (finds
    // something other than what was edited), 'unmounted' (its slide isn't built now, so it can't tell),
    // 'no-slide' (no slide by that name in this deck) or 'invalid' (not a selector).
    audit() {
      const out = [];
      for (const [slide, entry] of Object.entries(state().slides)) {
        const section = sectionOf(slide), frame = section && section.querySelector(':scope > .deck-frame');
        for (const [sel, rec] of Object.entries(entry.els)) {
          const row = { slide, sel, status: 'ok', count: null };
          if (!valid(sel)) row.status = 'invalid';
          else if (!frame) row.status = 'no-slide';
          else if (!frame.childElementCount) row.status = 'unmounted';
          else {
            const found = query(frame, sel);
            row.count = found.length;
            if (!found.length) row.status = 'missing';
            else if (found.length > 1) row.status = 'ambiguous';
            else if (isObj(rec) && isObj(rec._fp) && !sameFp(fingerprint(found[0]), rec._fp)) row.status = 'changed';
          }
          out.push(row);
        }
      }
      return out;
    },
    toJSON: () => canonical(clone(state())),
    // byte for byte what tools/edit_server.py writes
    toJS: () => `${HEAD}(window.DATA = window.DATA || {})["edits"] = ${JSON.stringify(canonical(clone(state())), null, 2)};\n`,
    apply,
    loadLocal(key = localKey) {
      let data = null;
      try { data = JSON.parse(localStorage.getItem(key)); } catch (err) { /* storage off, or not JSON */ }
      if (!isObj(data)) return false;
      apply(data);
      return true;
    },
    saveLocal(key = localKey) {
      try { localStorage.setItem(key, JSON.stringify(state())); return true; } catch (err) { return false; }
    },
    // for the editor: the same selectors, element identity, checks and tokens the stylesheet uses
    selector: (slide, sel) => selector(slide, sel),
    query, valid, fingerprint,
    tokens: { font: [...FONTS], color: [...COLORS], align: [...ALIGNS] },
  };

  // Styled once every script on the page has run, so data/edits.js has filled window.DATA.edits by then.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => apply());
  else apply();
})();
