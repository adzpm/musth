"""Local HTTP server for the musth page.

Listens on 127.0.0.1 only. Every /api/ request must carry the token that is
written into the page when it is served; requests with a foreign Host or
Origin are refused, so other web pages cannot drive the console.
"""

import hmac
import json
import mimetypes
import os
import secrets
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from .console import Console, ConsoleError, folder_for

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
VARIANTS = os.path.join(ROOT, "web", "variants")
MAX_UPLOAD = 64 * 1024 * 1024
STATE_FILE = os.path.join(
    os.environ.get("XDG_STATE_HOME", os.path.expanduser("~/.local/state")), "musth", "console.json"
)

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("font/ttf", ".ttf")


class State:
    """Remembers the console's own theme before the first send, so the page can
    put it back. Kept on disk so a server restart does not lose it."""

    def __init__(self, path=STATE_FILE):
        self.path = path
        try:
            with open(path) as f:
                self.data = json.load(f)
        except (OSError, ValueError):
            self.data = {}

    def save(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with open(self.path, "w") as f:
            json.dump(self.data, f)


def make_handler(token, console, state, port_holder):
    # One adb conversation at a time. Actions wait for it; a status check that
    # finds it taken answers "busy" with the last known state instead of
    # starting a second adb call that would be slow or fail.
    adb_lock = threading.RLock()
    last = {"status": None}

    class Handler(BaseHTTPRequestHandler):
        server_version = "musth"

        def log_message(self, fmt, *args):  # quiet
            pass

        # ------------------------------------------------------- guards
        def _host_ok(self):
            port = port_holder[0]
            host = self.headers.get("Host", "")
            if host not in (f"127.0.0.1:{port}", f"localhost:{port}"):
                return False
            origin = self.headers.get("Origin")
            return origin in (None, f"http://127.0.0.1:{port}", f"http://localhost:{port}")

        def _token_ok(self):
            given = self.headers.get("X-Musth-Token", "")
            return hmac.compare_digest(given.encode(), token.encode())

        def _send(self, status, body=b"", ctype="application/json", extra=None):
            if isinstance(body, (dict, list)):
                body = json.dumps(body).encode()
            elif isinstance(body, str):
                body = body.encode()
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _error(self, status, message):
            self._send(status, {"error": message})

        def _body(self):
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_UPLOAD:
                raise ValueError("upload too large")
            return self.rfile.read(n) if n else b""

        # ------------------------------------------------------- routes
        def do_GET(self):
            if not self._host_ok():
                return self._error(HTTPStatus.FORBIDDEN, "bad host")
            url = urlparse(self.path)
            if url.path.startswith("/api/"):
                if not self._token_ok():
                    return self._error(HTTPStatus.FORBIDDEN, "missing token")
                if url.path == "/api/variants":
                    return self._send(HTTPStatus.OK, load_variants())
                if url.path == "/api/console":
                    return self._console_status()
                return self._error(HTTPStatus.NOT_FOUND, "no such endpoint")
            return self._static(url.path)

        def do_POST(self):
            if not self._host_ok():
                return self._error(HTTPStatus.FORBIDDEN, "bad host")
            if not self._token_ok():
                return self._error(HTTPStatus.FORBIDDEN, "missing token")
            url = urlparse(self.path)
            try:
                body = self._body()
                if url.path.startswith("/api/console/"):
                    if not adb_lock.acquire(timeout=300):
                        return self._error(HTTPStatus.SERVICE_UNAVAILABLE, "console is busy")
                    try:
                        return self._console_action(url, body)
                    finally:
                        adb_lock.release()
            except ConsoleError as e:
                return self._error(HTTPStatus.BAD_GATEWAY, str(e))
            except (ValueError, OSError) as e:
                return self._error(HTTPStatus.BAD_REQUEST, str(e))
            return self._error(HTTPStatus.NOT_FOUND, "no such endpoint")

        def _console_action(self, url, body):
            if url.path == "/api/console/send":
                return self._console_send(parse_qs(url.query), body)
            if url.path == "/api/console/restore":
                return self._console_restore()
            if url.path == "/api/console/screenshot":
                return self._send(HTTPStatus.OK, console.screenshot(), "image/png")
            if url.path == "/api/console/remove":
                return self._console_remove(json.loads(body or b"{}"))
            return self._error(HTTPStatus.NOT_FOUND, "no such endpoint")

        # ------------------------------------------------------- handlers
        def _static(self, path):
            if path in ("", "/") or path.endswith("/"):
                path = path.rstrip("/") + "/index.html"
            full = os.path.realpath(os.path.join(WEB, path.lstrip("/")))
            if full.startswith(WEB + os.sep) and os.path.isdir(full) and os.path.isfile(os.path.join(full, "index.html")):
                # A folder without its slash: send the browser to it, so the
                # page's relative links resolve inside the folder.
                self.send_response(HTTPStatus.MOVED_PERMANENTLY)
                self.send_header("Location", path + "/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if not full.startswith(WEB + os.sep) or not os.path.isfile(full):
                return self._error(HTTPStatus.NOT_FOUND, "not found")
            with open(full, "rb") as f:
                data = f.read()
            if full.endswith("index.html"):
                data = data.replace(b"__MUSTH_TOKEN__", token.encode())
            ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
            # Always revalidate: the page is edited while the server runs.
            extra = {"Cache-Control": "no-cache"}
            if full.endswith(".html"):
                extra["Content-Security-Policy"] = (
                    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; "
                    "font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'"
                )
            self._send(HTTPStatus.OK, data, ctype, extra)

        def _console_status(self):
            if adb_lock.acquire(blocking=False):
                try:
                    s = console.status()
                except Exception as e:  # never let a status check drop the connection
                    s = {"state": "error", "adb": True, "connected": False, "message": str(e)}
                finally:
                    adb_lock.release()
                if s.get("state") != "slow" or not last["status"]:
                    last["status"] = s
                else:
                    s = {**last["status"], "state": "slow", "message": s.get("message", "")}
            else:
                s = {**(last["status"] or {"adb": True, "connected": False}), "state": "busy"}
            s = dict(s)
            # Offer "put back" only while the console still shows the theme
            # this builder applied.
            prev = state.data.get("previous")
            s["previous"] = prev if prev and s.get("active") and s.get("active") == state.data.get("applied") else None
            s["installed"] = state.data.get("installed", [])
            return self._send(HTTPStatus.OK, s)

        def _console_send(self, query, body):
            slug = (query.get("name") or [""])[0]
            try:
                folder_for(slug)
            except ConsoleError as e:
                raise ValueError(str(e))
            if not body.startswith(b"PK"):
                raise ValueError("not a zip archive")
            # What to put back is read from the console right before the
            # apply, never from an older session: it is the theme that was
            # active before this run of builder applies. A chain of sends
            # from the same page keeps the first one; anything else (the
            # owner switched themes, another page or machine applied one, a
            # stale file) starts afresh.
            session = (query.get("session") or [""])[0][:64] or None
            before = console.status()
            if not before.get("connected"):
                raise ConsoleError("no console connected")
            prev = state.data.get("previous")
            ours = state.data.get("applied")
            same_page = session == state.data.get("session")
            if not (prev and ours and before["active"] == ours and same_page):
                state.data["previous"] = {"active": before["active"], "font": before["font"]}
            state.data["session"] = session
            folder = console.install(slug, body)
            installed = state.data.setdefault("installed", [])
            if folder not in installed:
                installed.append(folder)
            state.data["applied"] = folder
            state.save()
            console.apply(folder)
            return self._send(HTTPStatus.OK, {"installed": folder})

        def _console_restore(self):
            prev = state.data.get("previous")
            ours = state.data.get("applied")
            if not prev or not ours:
                raise ConsoleError("nothing to restore: no theme was applied from this machine")
            now = console.status()
            if not now.get("connected"):
                raise ConsoleError("no console connected")
            if now["active"] != ours:
                # Someone chose another theme since; putting ours "back" would
                # override their choice. Forget the stale record instead.
                state.data.pop("previous", None)
                state.data.pop("applied", None)
                state.save()
                raise ConsoleError(f"not restoring: the console shows {now['active']}, not {ours} that this builder applied")
            console.apply(prev["active"], font=prev.get("font") or None)
            state.data.pop("previous", None)
            state.data.pop("applied", None)
            state.save()
            return self._send(HTTPStatus.OK, {"active": prev["active"]})

        def _console_remove(self, data):
            folder = str(data.get("folder", ""))
            console.remove(folder)
            installed = state.data.get("installed", [])
            if folder in installed:
                installed.remove(folder)
            state.save()
            return self._send(HTTPStatus.OK, {"removed": folder})

    return Handler


def load_variants():
    out = []
    if os.path.isdir(VARIANTS):
        for name in sorted(os.listdir(VARIANTS)):
            if name.endswith(".json") and name != "index.json":
                with open(os.path.join(VARIANTS, name)) as f:
                    out.append({"file": name, "theme": json.load(f)})
    return out


def make_server(port=8686, console=None, state=None, token=None):
    token = token or secrets.token_urlsafe(24)
    port_holder = [port]
    handler = make_handler(token, console or Console(), state or State(), port_holder)
    httpd = ThreadingHTTPServer(("127.0.0.1", port), handler)
    port_holder[0] = httpd.server_address[1]
    httpd.token = token
    return httpd
