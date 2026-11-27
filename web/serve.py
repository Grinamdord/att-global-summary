"""serve.py - tiny local server for the ATT Global Summary dashboard.

WHAT: Serves the dashboard (this folder) on http://127.0.0.1:8765 and exposes the AttGlobalSummary.lua export of each
      WoW flavor at /api/files (list) and /api/file/<flavor> (contents). Opens the dashboard in the browser on start.
WHY:  Browsers refuse to open files under "C:\\Program Files" through a web page (they're treated as system files), and
      a web page can never read a disk path on its own. A local helper can, so the dashboard loads the data
      automatically with no file picking. It listens on 127.0.0.1 only and serves nothing but this folder, the
      AttGlobalSummary.lua files it finds, and the AllTheThings.lua next to each (for profession skill levels).

Run:  python serve.py        (or double-click "Start Dashboard.cmd" in the project folder)
"""

import glob
import http.server
import json
import os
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
FILE_NAME = "AttGlobalSummary.lua"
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
    """WHAT: Returns every AttGlobalSummary.lua for a flavor, across all WoW roots and all account folders.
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


def main():
    # WHAT: Optional "--port N" (default 8765).
    # WHY:  Lets a test instance run beside the user's running dashboard without touching it.
    port = PORT
    if "--port" in sys.argv:
        port = int(sys.argv[sys.argv.index("--port") + 1])
    open_browser = "--no-browser" not in sys.argv
    url = f"http://{HOST}:{port}/index.html"
    try:
        server = http.server.ThreadingHTTPServer((HOST, port), Handler)
    except OSError:
        # WHAT: Port already in use, most likely because the dashboard server is already running. Just open the page
        #       (unless --no-browser was given).
        print(f"Dashboard server already running? Open {url}")
        if open_browser:
            webbrowser.open(url)
        return
    for flavor in FLAVORS:
        found = find_exports(flavor)
        print(f"{flavor}: " + (", ".join(found) if found else "no export found yet"))
    print(f"Dashboard: {url}  (close this window to stop)")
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
