"""serve.py - tiny local server for the Global Alt Helper dashboard.

WHAT: Serves the dashboard (this folder) on http://127.0.0.1:8765 and exposes the GlobalAltHelper.lua export of each
      WoW flavor at /api/files (list) and /api/file/<flavor> (contents). Opens the dashboard in the browser on start.
WHY:  Browsers refuse to open files under "C:\\Program Files" through a web page (they're treated as system files), and
      a web page can never read a disk path on its own. A local helper can, so the dashboard loads the data
      automatically with no file picking. It listens on 127.0.0.1 only and serves nothing but this folder, the
      GlobalAltHelper.lua files it finds, and the AllTheThings.lua next to each (for profession skill levels). It
      also relays Wowhead's 3D model viewer files for the Sets page's preview (see "3D viewer relay" below).

Run:  python serve.py        (or double-click "Start Dashboard.cmd" in the project folder)
"""

import glob
import http.server
import json
import os
import re
import sys
import threading
import webbrowser

# WHAT: Where to look for WoW, and which flavor folders map to which dashboard tab.
# WHY:  Auto-discovery means no account names or paths need configuring; extra install roots can be added here.
WOW_ROOTS = [
    r"C:\Program Files (x86)\World of Warcraft",
    r"C:\Program Files\World of Warcraft",
]
FLAVORS = {"forever": "_forever_", "retail": "_retail_"}
FILE_NAME = "GlobalAltHelper.lua"
# WHAT: ATT's own SavedVariables file, read from the same folder as each export.
# WHY:  ATT saves every character's profession skill levels there (ATTCharacterData[guid].ProfessionRanks), so the
#       dashboard can show levels for all characters without logging into each one.
ATT_FILE_NAME = "AllTheThings.lua"


def att_file_for(export_path):
    """WHAT: Path of AllTheThings.lua next to an export, or None if it doesn't exist."""
    p = os.path.join(os.path.dirname(export_path), ATT_FILE_NAME)
    return p if os.path.isfile(p) else None
HOST, PORT = "127.0.0.1", 8765
WEB_DIR = os.path.dirname(os.path.abspath(__file__))
# WHAT: Where the Talents view keeps your choices (which build each character follows, edited builds).
# WHY:  Browser storage can be wiped by clearing site data; a file in the project folder survives that and can be
#       backed up. Outside web/ so it's only reachable through the /api/plans route below.
PLANS_PATH = os.path.join(os.path.dirname(WEB_DIR), "data", "talent-plans.json")
PLANS_MAX_BYTES = 1_000_000
# WHAT: The Crafting view's ticks (which crafts, how many, which character sends materials).
# WHY:  Same reason as the talent plans: browser storage can be wiped; a project-folder file survives.
CRAFTS_PATH = os.path.join(os.path.dirname(WEB_DIR), "data", "craft-picks.json")
# WHAT: Every JSON file the dashboard may read and write, by route. WHY: One shared, guarded read/write path.
STORES = {"/api/plans": PLANS_PATH, "/api/crafts": CRAFTS_PATH}

# WHAT: Battle.net API access for character renders: credentials file (you create it) and an answer cache.
# WHY:  Blizzard's character-media endpoint returns the render/portrait images its armory shows (regenerated at every
#       logout). It needs an app token (OAuth client credentials). The secret stays in this local, git-ignored file and
#       is only ever used here — the page receives image links, never the credentials.
DATA_DIR = os.path.join(os.path.dirname(WEB_DIR), "data")
API_CONFIG_PATH = os.path.join(DATA_DIR, "blizzard-api.json")
MEDIA_CACHE_PATH = os.path.join(DATA_DIR, "media-cache.json")
MEDIA_TTL_OK = 6 * 3600        # re-ask after 6 h (renders change only when the character logs out)
MEDIA_TTL_MISS = 3600          # "not found" is re-checked after 1 h
API_REGIONS = ["us", "eu", "kr", "tw"]


SETTINGS_PATH = os.path.join(DATA_DIR, "settings.json")


def wow_roots():
    """WHAT: WoW install folders to search: any listed in data/settings.json ("wowRoots") first, then the defaults.
    WHY:  Public release: players who installed WoW somewhere else (another drive, a custom folder) add the path once
          in a small optional file instead of editing code. A missing or malformed file just means "defaults only"."""
    extra = []
    try:
        with open(SETTINGS_PATH, encoding="utf-8") as f:
            listed = json.load(f).get("wowRoots") or []
        extra = [str(p) for p in listed if isinstance(p, str) and p.strip()]
    except (OSError, ValueError, AttributeError):
        pass
    # WHAT: De-duplicate while keeping order (case-insensitive, as Windows paths are).
    seen, roots = set(), []
    for r in extra + WOW_ROOTS:
        key = os.path.normcase(os.path.normpath(r))
        if key not in seen:
            seen.add(key)
            roots.append(r)
    return roots


def find_exports(flavor):
    """WHAT: Returns every GlobalAltHelper.lua for a flavor, across all WoW roots and all account folders.
    WHY:  Characters can live on several accounts; the dashboard merges them all."""
    folder = FLAVORS.get(flavor)
    if not folder:
        return []
    paths = []
    for root in wow_roots():
        pattern = os.path.join(root, folder, "WTF", "Account", "*", "SavedVariables", FILE_NAME)
        paths.extend(sorted(glob.glob(pattern)))
    return paths


class BlizzardMedia:
    """WHAT: Fetches and caches WoW Forever character-media (render image links) from the Battle.net API.
    WHY:  Forever looks characters up by name alone ("first-last", lowercase, hyphen — per wowdb.dev's Forever API guide,
          checked 2026-11-23) in namespace profile-forever-<region>. The region isn't in the export, so regions are tried
          in order and the one that answers is remembered per character."""

    def __init__(self):
        self.lock = threading.Lock()
        self.token = None
        self.token_expires = 0
        self.cache = self._load_cache()

    @staticmethod
    def _load_cache():
        try:
            with open(MEDIA_CACHE_PATH, "r", encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def _save_cache(self):
        os.makedirs(DATA_DIR, exist_ok=True)
        tmp = MEDIA_CACHE_PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.cache, f)
        os.replace(tmp, MEDIA_CACHE_PATH)

    @staticmethod
    def config():
        """WHAT: {client_id, client_secret, region?} from data/blizzard-api.json, or None if not set up."""
        try:
            with open(API_CONFIG_PATH, "r", encoding="utf-8") as f:
                cfg = json.load(f)
        except (OSError, ValueError):
            return None
        if not (isinstance(cfg, dict) and cfg.get("client_id") and cfg.get("client_secret")):
            return None
        return cfg

    def _get_token(self, cfg):
        """WHAT: App token via OAuth client credentials, reused until shortly before it expires (about a day)."""
        import base64
        import time
        import urllib.request
        if self.token and time.time() < self.token_expires - 300:
            return self.token
        auth = base64.b64encode(f"{cfg['client_id']}:{cfg['client_secret']}".encode()).decode()
        req = urllib.request.Request("https://oauth.battle.net/token", data=b"grant_type=client_credentials",
                                     headers={"Authorization": "Basic " + auth,
                                              "Content-Type": "application/x-www-form-urlencoded"})
        with urllib.request.urlopen(req, timeout=15) as r:
            data = json.loads(r.read().decode())
        self.token = data["access_token"]
        self.token_expires = time.time() + int(data.get("expires_in", 3600))
        return self.token

    @staticmethod
    def slug(name):
        """WHAT: "Example Name" -> "example-name" (Forever's character path format)."""
        return "-".join(name.strip().lower().split())

    def media(self, name):
        """WHAT: {"assets": {key: url}, "region": r} or {"error": ...} for a character name, cached."""
        import time
        import urllib.error
        import urllib.parse
        import urllib.request
        cfg = self.config()
        if not cfg:
            return {"error": "not-configured"}
        slug = self.slug(name)
        if not slug:
            return {"error": "no name"}
        with self.lock:
            hit = self.cache.get(slug)
            if hit and time.time() - hit.get("at", 0) < (MEDIA_TTL_OK if hit.get("assets") else MEDIA_TTL_MISS):
                return hit
            regions = [hit["region"]] if hit and hit.get("region") else ([cfg["region"]] if cfg.get("region") else API_REGIONS)
            try:
                token = self._get_token(cfg)
            except (urllib.error.URLError, OSError, ValueError, KeyError) as e:
                return {"error": f"Battle.net login failed — check data/blizzard-api.json ({e})"}
            result = {"at": time.time(), "assets": None, "region": None}
            for region in regions:
                url = (f"https://{region}.api.blizzard.com/profile/wow/character/{urllib.parse.quote(slug)}/character-media"
                       f"?namespace=profile-forever-{region}&locale=en_US")
                req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token})
                try:
                    with urllib.request.urlopen(req, timeout=15) as r:
                        data = json.loads(r.read().decode())
                except urllib.error.HTTPError as e:
                    if e.code == 401:
                        self.token = None
                        return {"error": "Battle.net rejected the token — check data/blizzard-api.json"}
                    continue  # 404 = not in this region (or no render yet)
                except (urllib.error.URLError, OSError, ValueError) as e:
                    return {"error": f"Battle.net API unreachable ({e})"}
                assets = {a.get("key"): a.get("value") for a in data.get("assets", []) if a.get("key") and a.get("value")}
                result.update(assets=assets, region=region)
                break
            if not result["assets"]:
                result["error"] = "not-found"
            self.cache[slug] = result
            self._save_cache()
            return result


MEDIA = BlizzardMedia()


# WHAT: 3D viewer relay: Wowhead's model viewer files (wow.zamimg.com) and item -> model number lookups, cached here.
# WHY:  Wowhead answers 403 to requests carrying another site's Origin, so the Sets page's 3D preview can't load its
#       files directly; this server fetches them instead (plain GET, no Origin) and keeps a copy so repeat views are
#       instant and work offline. Only item numbers and Wowhead's own file paths are sent, nothing about the player.
#       The host is fixed (never taken from the URL), so this is not an open proxy.
#       Wowhead's Forever section ("dataEnv 16") uses the "classicplus" model data: Forever's high-res bodies (Skyborne
#       included) and Forever's item models (found 2026-12-03 from wowhead.com/forever's modelViewerVersion setting).
ZAM_BASE = "https://wow.zamimg.com/modelviewer/"
ZAM_ENV = "classicplus"
ZAM_CACHE_DIR = os.path.join(DATA_DIR, "zam-cache")
# WHAT: Allowed relay paths: classicplus/<folder>/<file>, plain characters only. WHY: Blocks "..", queries, other hosts.
ZAM_PATH_RE = re.compile(r"classicplus(/[A-Za-z0-9_\-][A-Za-z0-9_.\-]*)+")
ZAM_MISSING = set()
ZAM_TTL_TEXT = 7 * 86400      # viewer script and JSON metadata: re-fetched weekly (Wowhead updates them together)
ITEM_DISPLAY_PATH = os.path.join(DATA_DIR, "item-display-forever.json")
ITEM_DISPLAY_TTL_MISS = 7 * 86400  # items Wowhead didn't know are asked again after a week
ITEM_DISPLAY_MAX_IDS = 40
# WHAT: Wowhead inventory types drawn on the body with an armour model (meta/armor/<type>/<display>.json).
# WHY:  Weapons, shields and held items use meta/item/<display>.json instead; neck, rings, trinkets aren't drawn.
ARMOR_TYPES = {1, 3, 4, 5, 6, 7, 8, 9, 10, 16, 19, 20}
HELD_TYPES = {13, 14, 15, 17, 21, 22, 23, 25, 26}
UA = {"User-Agent": "Mozilla/5.0 (GlobalAltHelper dashboard)"}


def zam_path_ok(rel):
    """WHAT: True when rel is a relay-able Wowhead viewer path like "classicplus/m2/1011653.m2"."""
    return bool(ZAM_PATH_RE.fullmatch(rel)) and ".." not in rel


def zam_get(rel):
    """WHAT: (bytes, None) for a Wowhead viewer file, from the cache or fetched and cached; (None, status) if missing.
    WHY:  Shared by the relay route and the item lookup (which checks a model file exists before using a slot)."""
    import time
    import urllib.error
    import urllib.request
    # WHAT: Files Wowhead said don't exist, remembered until the server restarts.
    # WHY:  The item lookup checks model files that may not exist (chest vs robe); don't ask Wowhead twice.
    if rel in ZAM_MISSING:
        return None, 404
    local = os.path.join(ZAM_CACHE_DIR, *rel.split("/"))
    text_like = rel.endswith((".js", ".json"))
    if os.path.isfile(local) and not (text_like and time.time() - os.path.getmtime(local) > ZAM_TTL_TEXT):
        with open(local, "rb") as f:
            return f.read(), None
    try:
        with urllib.request.urlopen(urllib.request.Request(ZAM_BASE + rel, headers=UA), timeout=30) as r:
            body = r.read()
    except urllib.error.HTTPError as e:
        if e.code in (403, 404):
            ZAM_MISSING.add(rel)
        return None, e.code
    except (urllib.error.URLError, OSError):
        # WHAT: Offline: fall back to an expired cached copy if there is one.
        if os.path.isfile(local):
            with open(local, "rb") as f:
                return f.read(), None
        return None, 502
    # WHAT: Write to a per-thread temp name, then swap in. WHY: Parallel requests for the same file never clash.
    import threading
    os.makedirs(os.path.dirname(local), exist_ok=True)
    tmp = f"{local}.{threading.get_ident()}.tmp"
    with open(tmp, "wb") as f:
        f.write(body)
    os.replace(tmp, local)
    return body, None


def zam_type(rel):
    """WHAT: Content-Type for a relayed file, by extension (binary model files default to octet-stream)."""
    ext = os.path.splitext(rel)[1].lower()
    return {".js": "text/javascript", ".json": "application/json", ".webp": "image/webp", ".png": "image/png",
            ".jpg": "image/jpeg"}.get(ext, "application/octet-stream")


class ItemDisplays:
    """WHAT: Item number -> {"display": model number, "slot": inventory type the viewer draws it in}, from Wowhead's
          Forever item XML (www.wowhead.com/forever/item=<id>&xml), cached in data/item-display-forever.json.
    WHY:  The viewer draws model numbers, not item numbers, and the game API doesn't expose them. Wowhead's Forever
          database knows Forever's own items and Forever's model numbers (some differ from Classic's: the Disciple's
          Stein is 753043 there, 18495 in Classic). The slot is checked against the model files: Wowhead lists some
          robes as chest (5) while their model is filed as robe (20)."""

    def __init__(self):
        self.lock = threading.Lock()
        try:
            with open(ITEM_DISPLAY_PATH, "r", encoding="utf-8") as f:
                self.cache = json.load(f)
        except (OSError, ValueError):
            self.cache = {}

    def _save(self):
        os.makedirs(DATA_DIR, exist_ok=True)
        tmp = ITEM_DISPLAY_PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.cache, f)
        os.replace(tmp, ITEM_DISPLAY_PATH)

    @staticmethod
    def _lookup(item_id):
        """WHAT: {"display", "slot"} for one item, {"display": None} if Wowhead doesn't know it, None if unreachable."""
        import urllib.error
        import urllib.request
        try:
            url = f"https://www.wowhead.com/forever/item={item_id}&xml"
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
                xml = r.read().decode("utf-8", "replace")
        except (urllib.error.URLError, OSError):
            return None
        d = re.search(r'displayId="(\d+)"', xml)
        s = re.search(r'<inventorySlot id="(\d+)"', xml)
        if not d or not s or d.group(1) == "0":
            return {"display": None, "slot": None}
        display, slot = int(d.group(1)), int(s.group(1))
        # WHAT: Confirm the model file exists for the slot (chest falls back to robe). WHY: See the class note.
        if slot in ARMOR_TYPES:
            for cand in ([5, 20] if slot == 5 else [slot]):
                if zam_get(f"{ZAM_ENV}/meta/armor/{cand}/{display}.json")[0] is not None:
                    return {"display": display, "slot": cand}
            return {"display": None, "slot": slot}
        if slot in HELD_TYPES:
            ok = zam_get(f"{ZAM_ENV}/meta/item/{display}.json")[0] is not None
            return {"display": display if ok else None, "slot": slot}
        return {"display": None, "slot": slot}  # neck, rings, trinkets, bags: never drawn

    def get(self, ids):
        """WHAT: {id: {"display", "slot"} | None} for up to ITEM_DISPLAY_MAX_IDS ids; None = Wowhead unreachable."""
        import time
        out, changed = {}, False
        for item_id in ids[:ITEM_DISPLAY_MAX_IDS]:
            key = str(item_id)
            with self.lock:
                hit = self.cache.get(key)
            if hit and (hit.get("display") or time.time() - hit.get("at", 0) < ITEM_DISPLAY_TTL_MISS):
                out[key] = {"display": hit.get("display"), "slot": hit.get("slot")}
                continue
            found = self._lookup(item_id)
            if found is not None:
                with self.lock:
                    self.cache[key] = dict(found, at=time.time())
                changed = True
            out[key] = found
        if changed:
            with self.lock:
                self._save()
        return out


ITEM_DISPLAYS = ItemDisplays()


class Handler(http.server.SimpleHTTPRequestHandler):
    """WHAT: Static files from WEB_DIR plus two read-only API routes.
    WHY:  SimpleHTTPRequestHandler already confines static paths to `directory`; the API only ever opens paths that
          find_exports() produced, never anything taken from the URL."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WEB_DIR, **kwargs)

    def end_headers(self):
        # WHAT: Disable caching. WHY: The export changes after every /reload in game; always serve the fresh copy.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, obj, status=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/files":
            # WHAT: For each tab, the export files found and their modification times (seconds since epoch).
            # WHY:  The page polls this cheaply to know when to re-download the data.
            result = {}
            for flavor in FLAVORS:
                entries = []
                for p in find_exports(flavor):
                    att = att_file_for(p)
                    # WHAT: Include ATT's file mtime so a change there (new skill levels) also triggers a reload.
                    entries.append({"path": p, "modified": os.path.getmtime(p),
                                    "attModified": os.path.getmtime(att) if att else None})
                result[flavor] = entries
            return self.send_json(result)
        if path.startswith("/api/file/"):
            # WHAT: Contents of every export for the flavor, as a list (one entry per account).
            flavor = path[len("/api/file/"):]
            if flavor not in FLAVORS:
                return self.send_json({"error": "unknown flavor"}, 404)
            files = []
            for p in find_exports(flavor):
                with open(p, "r", encoding="utf-8", errors="replace") as f:
                    entry = {"path": p, "modified": os.path.getmtime(p), "text": f.read()}
                att = att_file_for(p)
                if att:
                    with open(att, "r", encoding="utf-8", errors="replace") as f:
                        entry["attText"] = f.read()
                files.append(entry)
            return self.send_json(files)
        if path.startswith("/zam/"):
            # WHAT: A Wowhead viewer file (script, metadata, model, texture) through the relay (see zam_get).
            rel = path[len("/zam/"):]
            if not zam_path_ok(rel):
                return self.send_json({"error": "bad path"}, 400)
            body, status = zam_get(rel)
            if body is None:
                return self.send_json({"error": "not found"}, status or 404)
            self.send_response(200)
            self.send_header("Content-Type", zam_type(rel))
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/item-display":
            # WHAT: Model numbers for ?ids=1,2,3 (see ItemDisplays).
            import urllib.parse
            query = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            raw = (query.get("ids") or [""])[0]
            ids = [int(x) for x in raw.split(",") if x.isdigit() and 0 < int(x) < 10_000_000]
            return self.send_json(ITEM_DISPLAYS.get(ids))
        if path == "/api/character-media":
            # WHAT: Render/portrait image links for ?name=<in-game name> (see BlizzardMedia).
            import urllib.parse
            query = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            name = (query.get("name") or [""])[0][:64]
            return self.send_json(MEDIA.media(name))
        if path in STORES:
            # WHAT: A saved dashboard file (talent plans, crafting ticks), or {} before its first save.
            try:
                with open(STORES[path], "r", encoding="utf-8") as f:
                    return self.send_json(json.load(f))
            except FileNotFoundError:
                return self.send_json({})
            except (OSError, ValueError) as e:
                return self.send_json({"error": f"could not read {os.path.basename(STORES[path])}: {e}"}, 500)
        return super().do_GET()

    def do_PUT(self):
        """WHAT: Saves one of the dashboard's files (talent plans, crafting ticks): the only write routes (STORES).
        WHY:  Requires Content-Type application/json and an X-AttSum header: a page on another site can't send those
              to 127.0.0.1 without a CORS preflight, which this server never approves, so only the dashboard itself
              can write. The body must be a JSON object under 1 MB; it's written to a temp file then swapped in, so a
              crash mid-write never leaves a half-written file."""
        path = self.path.split("?", 1)[0]
        if path not in STORES:
            return self.send_json({"error": "not found"}, 404)
        if self.headers.get("X-AttSum") != "1" or not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self.send_json({"error": "forbidden"}, 403)
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > PLANS_MAX_BYTES:
            return self.send_json({"error": "bad size"}, 400)
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except ValueError:
            return self.send_json({"error": "not JSON"}, 400)
        if not isinstance(data, dict):
            return self.send_json({"error": "expected an object"}, 400)
        target = STORES[path]
        os.makedirs(os.path.dirname(target), exist_ok=True)
        tmp = target + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1)
        os.replace(tmp, target)
        return self.send_json({"ok": True})

    def log_message(self, fmt, *args):
        # WHAT: Silence per-request logging. WHY: The page polls every few seconds; the console would fill up.
        pass


class Server(http.server.ThreadingHTTPServer):
    """WHAT: The dashboard's HTTP server with a deep connection queue and daemon request threads.
    WHY:  The stock queue holds only 5 waiting connections. The Sets page's 3D viewer fires dozens of file requests at
          once, and on Windows the overflow was refused: 9 of 80 parallel downloads failed, and the lost files left
          the helm, chest or whole body undrawn (incident-015). Daemon threads let the window close mid-download."""
    request_queue_size = 256
    daemon_threads = True


def main():
    # WHAT: Optional "--port N" (default 8765).
    # WHY:  Lets a test instance run beside the user's running dashboard without touching it.
    port = PORT
    if "--port" in sys.argv:
        port = int(sys.argv[sys.argv.index("--port") + 1])
    open_browser = "--no-browser" not in sys.argv
    url = f"http://{HOST}:{port}/index.html"
    try:
        server = Server((HOST, port), Handler)
    except OSError:
        # WHAT: Port already in use, most likely because the dashboard server is already running. Just open the page
        #       (unless --no-browser was given).
        print(f"The dashboard is already running (another window has it). Opening {url}")
        if open_browser:
            webbrowser.open(url)
        return
    for flavor in FLAVORS:
        found = find_exports(flavor)
        print(f"{flavor}: " + (", ".join(found) if found else "no export found yet"))
    # WHAT: Say plainly that this window is the dashboard. WHY: A console window looks like leftover clutter; closing
    #       it stops the dashboard (the page then shows "Server stopped"), so say so before it happens.
    print()
    print(f"Global Alt Helper dashboard is running at {url}")
    print("Keep this window open while you use the dashboard: closing it stops the dashboard.")
    # WHAT: Open the browser unless --no-browser was given.
    # WHY:  The flag allows headless testing without popping a window on the user's screen.
    if open_browser:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    sys.exit(main())
