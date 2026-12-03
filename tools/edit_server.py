"""Serve the repo while you adjust slide layouts, and save what the slide editor (web/editor.js) changes.

    python tools/edit_server.py              # then open http://localhost:8000/talks/example/ and press E
    python tools/edit_server.py --port 8001

Serves the repo root like `python -m http.server`, but with Cache-Control: no-store on everything (a reload
always shows the files as they are on disk), plus the two endpoints the editor talks to:

    GET  /__editor/ping   {"ok": true}. When this answers, the editor saves to disk; otherwise it keeps a draft
                          in the browser and offers edits.js as a download.
    POST /__editor/save   {"talk": "talks/example", "rev": 3, "edits": {...}}: writes <talk>/data/edits.json and
                          <talk>/data/edits.js, each atomically, with rev 4, and answers {"ok": true, "rev": 4}.
                          If the talk's edits are no longer at the rev the editor loaded (another tab saved
                          since), nothing is written: the answer is 409 with the edits on disk and their rev.

Listens on 127.0.0.1 only and turns away requests from other sites, so only a page it served can write, and
only those two files of a talk. The keys of an edit that web/edits.js styles with must hold what it takes: font,
color and align tokens of the design language, hidden true/false, z a whole number -99..99, opacity 0.1..1,
bg a theme colour and a percent ('accent/12', 5..100), text {value, origHash}. Standard library only.
"""

import argparse
import json
import math
import os
import re
import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
MAX_BODY = 2 << 20  # bytes; edits are a few KB
# The edits.js format, byte for byte what Deck.edits.toJS() (web/edits.js) writes.
HEAD = "// Slide layout edits from the slide editor (E in the deck); web/edits.js applies them.\n"
PREFIX = '(window.DATA = window.DATA || {})["edits"] = '
LOOPBACK = {"localhost", "127.0.0.1", "::1"}
SAVING = threading.Lock()  # one save at a time, so two tabs can't both pass the rev check
# The values the text keys take, the same lists as web/edits.js: the type scale (--t-*), the theme colours
# (--fg ...), the alignments.
TOKENS = {
    "font": ("micro", "caption", "small", "body", "lead", "heading", "display"),
    "color": ("fg", "muted", "detail", "accent", "done", "plot-1", "plot-2", "plot-3", "plot-4", "plot-5"),
    "align": ("left", "center", "right"),
}
# bg: a theme colour, then how much of it (5..100 percent); text: the words, and the hash of the slide's words
# they replace (web/edits.js hash(): FNV-1a, 8 hex digits). Used with fullmatch: "$" would let a "\n" through.
TINT = re.compile(rf"({'|'.join(map(re.escape, TOKENS['color']))})/([1-9][0-9]?|100)")
HASH = re.compile(r"[0-9a-f]{8}")
MAX_TEXT = 4000  # characters in one text edit


def number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def bad_key(key, value):
    """Why a key's value is not one web/edits.js takes, or None (keys it doesn't style are anyone's)."""
    if key == "font":
        if value not in TOKENS["font"] and not (number(value) and 0.6 <= value <= 12):
            return f"font: {value!r} is not a token ({', '.join(TOKENS['font'])}) or a number from 0.6 to 12"
    elif key in TOKENS and value not in TOKENS[key]:
        return f"{key}: {value!r} is not one of {', '.join(TOKENS[key])}"
    if key == "weight" and value not in ("normal", "bold"):
        return f"weight: {value!r} is not 'normal' or 'bold'"
    if key == "italic" and not isinstance(value, bool):
        return f"italic: {value!r} is not true or false"
    if key == "hidden" and not isinstance(value, bool):
        return f"hidden: {value!r} is not true or false"
    if key == "z" and not (isinstance(value, int) and not isinstance(value, bool) and -99 <= value <= 99):
        return f"z: {value!r} is not a whole number from -99 to 99"
    if key == "opacity" and not (number(value) and 0.1 <= value <= 1):
        return f"opacity: {value!r} is not a number from 0.1 to 1"
    if key == "bg":
        found = isinstance(value, str) and TINT.fullmatch(value)
        if not found or int(found.group(2)) < 5:
            return f"bg: {value!r} is not a theme colour and a percent from 5 to 100, like 'accent/12'"
    if key == "text":
        if not (isinstance(value, dict) and isinstance(value.get("value"), str)
                and isinstance(value.get("origHash"), str) and HASH.fullmatch(value["origHash"])):
            return "text: expected {value: '...', origHash: 8 hex digits}"
        if len(value["value"]) > MAX_TEXT:
            return f"text: longer than {MAX_TEXT} characters"
    return None


def dump(edits):
    return json.dumps(edits, indent=2, sort_keys=True, ensure_ascii=False)


def on_disk(data):
    """A talk's edits as they are now: data/edits.js (what the deck loads), else data/edits.json, else None."""
    try:
        text = (data / "edits.js").read_text(encoding="utf-8")
        return json.loads(text[text.index(PREFIX) + len(PREFIX):].strip().removesuffix(";"))
    except (OSError, ValueError):
        pass
    try:
        return json.loads((data / "edits.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def write(path, text):
    """Write a file whole or not at all: into a temporary file beside it, then renamed over it."""
    mode = path.stat().st_mode & 0o777 if path.exists() else 0o644
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def bad_value(rec):
    """The first key of a record, or of its @step / @theme blocks at any depth, whose value web/edits.js
    would not take."""
    for key, value in rec.items():
        found = bad_value(value) if key.startswith("@") and isinstance(value, dict) else bad_key(key, value)
        if found:
            return found
    return None


def problem(body):
    """What is wrong with a save request, or None. The selector check matches web/edits.js: a selector that
    could close its CSS rule or open a comment would let the file restyle the whole page."""
    if not isinstance(body, dict):
        return "expected a JSON object"
    talk, rev, edits = body.get("talk"), body.get("rev"), body.get("edits")
    if not isinstance(talk, str) or not talk:
        return "talk: expected the talk's folder, like talks/example"
    if not isinstance(rev, int) or isinstance(rev, bool):
        return "rev: expected a whole number"
    if not isinstance(edits, dict) or edits.get("version") != 1 or not isinstance(edits.get("slides"), dict):
        return "edits: expected {version: 1, rev, slides: {...}}"
    for name, entry in edits["slides"].items():
        if not isinstance(entry, dict) or not all(isinstance(entry.get(k, {}), dict) for k in ("els", "params")):
            return f"slide {name!r}: expected {{els: {{...}}, params: {{...}}}}"
        for sel, rec in entry.get("els", {}).items():
            if not isinstance(rec, dict):
                return f"slide {name!r}, {sel!r}: expected an object"
            if any(c in sel for c in "{};<") or "/*" in sel or "*/" in sel:
                return f"slide {name!r}: {sel!r} is not a selector"
            value = bad_value(rec)
            if value:
                return f"slide {name!r}, {sel!r}: {value}"
    return None


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".json": "application/json", ".woff2": "font/woff2"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def reply(self, status, obj):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if urlsplit(self.path).path == "/__editor/ping":
            return self.reply(200, {"ok": True})
        super().do_GET()

    def do_POST(self):
        if urlsplit(self.path).path != "/__editor/save":
            return self.reply(404, {"ok": False, "error": "no such endpoint"})
        # Only pages this server sent may save: the browser names the page's origin, and it has to be an
        # allowed host (loopback by default, plus any --host / --allow-host passed on the CLI). A JSON body
        # can't be sent across sites without the browser asking first, which this server never answers.
        host = urlsplit(f"//{self.headers.get('Host', '')}").hostname
        origin = self.headers.get("Origin")
        allowed = getattr(self.server, "allowed_hosts", LOOPBACK)
        if host not in allowed or (origin and urlsplit(origin).netloc != self.headers.get("Host")):
            return self.reply(403, {"ok": False, "error": "cross-site request"})
        if self.headers.get_content_type() != "application/json":
            return self.reply(415, {"ok": False, "error": "expected application/json"})
        size = int(self.headers.get("Content-Length") or 0)
        if size > MAX_BODY:
            return self.reply(413, {"ok": False, "error": "too large"})
        try:
            body = json.loads(self.rfile.read(size))
        except ValueError:
            return self.reply(400, {"ok": False, "error": "not JSON"})
        error = problem(body)
        if error:
            return self.reply(400, {"ok": False, "error": error})
        root = Path(self.directory).resolve()
        talk = (root / body["talk"]).resolve()
        if root not in talk.parents or not (talk / "index.html").is_file():
            return self.reply(404, {"ok": False, "error": f"no talk at {body['talk']}"})
        data = talk / "data"
        with SAVING:
            current = on_disk(data)
            rev = current.get("rev", 0) if isinstance(current, dict) else 0
            if body["rev"] != rev:
                return self.reply(409, {"ok": False, "error": "conflict", "rev": rev,
                                        "edits": current or {"version": 1, "rev": rev, "slides": {}}})
            edits = {**body["edits"], "rev": rev + 1}
            data.mkdir(exist_ok=True)
            write(data / "edits.json", dump(edits) + "\n")
            write(data / "edits.js", f"{HEAD}{PREFIX}{dump(edits)};\n")
        self.log_message("saved %s/data/edits.js (rev %d)", talk.relative_to(root).as_posix(), rev + 1)
        self.reply(200, {"ok": True, "rev": rev + 1})


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default="127.0.0.1", help="interface to bind (default: 127.0.0.1; e.g. Tailscale IP)")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--allow-host", action="append", default=[], help="extra Host header allowed to save (e.g. MagicDNS name)")
    args = ap.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), partial(Handler, directory=str(ROOT)))
    server.allowed_hosts = LOOPBACK | ({args.host} if args.host not in ("0.0.0.0", "::") else set()) | set(args.allow_host)
    shown = "localhost" if args.host == "127.0.0.1" else args.host
    print(f"Serving {ROOT} at http://{shown}:{args.port}/ ; open a talk and press E to edit its layout:", flush=True)
    for index in sorted(ROOT.glob("talks/*/index.html")):
        print(f"  http://{shown}:{args.port}/{index.parent.relative_to(ROOT).as_posix()}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
