"""Local HTTP server for the musth page.

Listens on 127.0.0.1 only. Every /api/ request must carry the token that is
written into the page when it is served; requests with a foreign Host or
Origin are refused, so other web pages cannot drive the console.
"""

import hmac
import re
import json
import mimetypes
import os
import secrets
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from .console import Console, ConsoleError, ConsoleRefused, check_archive, folder_for, message, RULES
from . import rules

ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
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
        tmp = self.path + ".tmp"
        with open(tmp, "w") as f:
            json.dump(self.data, f)
        os.replace(tmp, self.path)

    def device(self, serial):
        """The record for one console (by adb serial). A record kept before
        records were per device goes to the first console seen."""
        devices = self.data.setdefault("devices", {})
        key = serial or "unknown"
        if key not in devices:
            old = {k: self.data.pop(k) for k in ("previous", "applied", "session", "installed") if k in self.data}
            devices[key] = old
        return devices[key]

    def set_device(self, serial, rec):
        self.data.setdefault("devices", {})[serial or "unknown"] = rec


def make_handler(token, console, state, port_holder, static=False, console_off=False):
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
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                raise ValueError("bad Content-Length")
            if n < 0:
                raise ValueError("bad Content-Length")
            if n > MAX_UPLOAD:
                raise ValueError("upload too large")
            return self.rfile.read(n) if n else b""

        # ------------------------------------------------------- routes
        def do_GET(self):
            if not self._host_ok():
                return self._error(HTTPStatus.FORBIDDEN, "bad host")
            url = urlparse(self.path)
            if url.path.startswith("/api/"):
                if static:
                    return self._error(HTTPStatus.NOT_FOUND, "static mode: no API")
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
            if static:
                return self._error(HTTPStatus.NOT_FOUND, "static mode: no API")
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
            if url.path == "/api/console/asset":
                # One of the console's own fonts or icons, for the preview
                # only: sent to this page, never stored.
                name = (parse_qs(url.query).get("name") or [""])[0]
                link = getattr(console, "link", 0)
                kind, data = console.asset(name)
                if getattr(console, "link", 0) != link:
                    raise ConsoleError("the console changed while it was read")
                return self._send(HTTPStatus.OK, data, "application/octet-stream", {"X-Musth-Asset-Kind": kind, "X-Musth-Link": str(link)})
            if url.path == "/api/console/remove":
                return self._console_remove(json.loads(body or b"{}"))
            return self._error(HTTPStatus.NOT_FOUND, "no such endpoint")

        # ------------------------------------------------------- handlers
        def _static(self, path):
            if path in ("", "/") or path.endswith("/"):
                path = path.rstrip("/") + "/index.html"
            web = os.path.realpath(WEB)
            full = os.path.realpath(os.path.join(web, path.lstrip("/")))
            if full.startswith(web + os.sep) and os.path.isdir(full) and os.path.isfile(os.path.join(full, "index.html")):
                # A folder without its slash: send the browser to it, so the
                # page's relative links resolve inside the folder.
                self.send_response(HTTPStatus.MOVED_PERMANENTLY)
                self.send_header("Location", path + "/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if not full.startswith(web + os.sep) or not os.path.isfile(full):
                return self._error(HTTPStatus.NOT_FOUND, "not found")
            with open(full, "rb") as f:
                data = f.read()
            if full.endswith("index.html") and not static:
                data = data.replace(b"__MUSTH_TOKEN__", token.encode())
            elif full.endswith("index.html") and console_off:
                # A preview server: the page offers no console actions at all,
                # neither through this server nor over WebUSB.
                data = data.replace(b"__MUSTH_TOKEN__", b"off")
            ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
            # Always revalidate: the page is edited while the server runs.
            extra = {"Cache-Control": "no-cache"}
            if full.endswith(".html"):
                # connect-src stays 'self': the page's own policy (index.html)
                # also allows the counting service, which sends only from the
                # published site; served from here, nothing may reach it.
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
            rec = state.device(s.get("serial")) if s.get("connected") else {}
            if rec.get("pending") and s.get("state") == "ok" and adb_lock.acquire(blocking=False):
                # An install whose answer was lost: settled only once the
                # console has finished it, from its own answer when it kept
                # one, else from whether the folder is there.
                try:
                    new, outcome = rules.settle(rec, s.get("installing"), s.get("lastInstall"), console.exists)
                    if new is not rec:
                        state.set_device(s.get("serial"), new)
                        state.save()
                    rec = new
                    if outcome and outcome["result"] != "installing":
                        if outcome["result"] == "refused":
                            outcome["text"] = RULES["exitCodes"].get(str(outcome["code"])) or f"exit {outcome['code']}"
                        s["settled"] = outcome
                except Exception:
                    pass
                finally:
                    adb_lock.release()
            s["previous"] = rules.offer_put_back(rec, s.get("active"))
            s["installed"] = rec.get("installed", [])
            s["pending"] = rec.get("pending")
            return self._send(HTTPStatus.OK, s)

        def _console_send(self, query, body):
            slug = (query.get("name") or [""])[0]
            try:
                folder_for(slug)
            except ConsoleError as e:
                raise ValueError(str(e))
            check_archive(body)
            session = (query.get("session") or [""])[0][:64] or None
            before = console.status()
            if not before.get("connected"):
                raise ConsoleError("no console connected")
            if before.get("installing") is not None:
                # Never over an install still running (one whose answer was lost).
                return self._send(HTTPStatus.CONFLICT, {"error": message("installing", age=before["installing"]), "installing": before["installing"]})
            serial = before.get("serial")
            rec = state.device(serial)
            folder = folder_for(slug)
            replace = (query.get("replace") or [""])[0] == "1"
            if not replace and folder not in rec.get("installed", []) and rules.ask_before_replacing(rec, folder, console.exists(folder)):
                return self._send(HTTPStatus.CONFLICT, {"error": f"{folder} is already on the console and was not sent from here", "exists": folder})
            # Worked out first, kept only once the install has succeeded. The
            # pending note settles a lost answer on the next status.
            planned = rules.plan_send(rec, before, session)
            started = []

            def before_install(upload):
                started.append(upload)
                state.set_device(serial, rules.mark_pending(rec, folder, upload))
                state.save()
            try:
                folder = console.install(slug, body, before_install=before_install)
            except ConsoleRefused:
                # The script's own refusal changes nothing on the console.
                state.set_device(serial, rec)
                state.save()
                raise
            except ConsoleError as e:
                if not started:
                    # Not started: the archive never got to the console.
                    raise
                # A lost answer: the install may still run; the pending note
                # is settled once the console has finished it.
                reason = re.sub(r"[.;].*$", "", str(e), flags=re.S)
                raise ConsoleError(message("lostInstall", folder=folder, reason=reason))
            state.set_device(serial, rules.after_install(planned, folder))
            state.save()
            console.apply(folder)
            return self._send(HTTPStatus.OK, {"installed": folder})

        def _console_restore(self):
            now = console.status()
            if not now.get("connected"):
                raise ConsoleError("no console connected")
            serial = now.get("serial")
            verdict, info, rec = rules.plan_restore(state.device(serial), now["active"])
            if verdict == "refuse":
                state.set_device(serial, rec)
                state.save()
                raise ConsoleError(info)
            console.apply(info["active"], font=info.get("font") or None)
            state.set_device(serial, rec)
            state.save()
            return self._send(HTTPStatus.OK, {"active": info["active"]})

        def _console_remove(self, data):
            if not isinstance(data, dict):
                raise ValueError("expected a JSON object")
            folder = data.get("folder")
            if not isinstance(folder, str):
                raise ValueError("folder missing")
            now = console.status()
            if not now.get("connected"):
                raise ConsoleError("no console connected")
            serial = now.get("serial")
            ok, message, rec = rules.plan_remove(state.device(serial), folder, now.get("active"))
            if not ok:
                raise ValueError(message)
            console.remove(folder)
            state.set_device(serial, rec)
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


class _Server(ThreadingHTTPServer):
    # The page asks for its modules, fonts and the nine variants at once; the
    # default listen backlog (5) let the system drop some of those
    # connections before they were accepted, and the page saw "Failed to
    # fetch". 128 holds far more than a browser opens to one host.
    request_queue_size = 128


def make_server(port=8686, console=None, state=None, token=None, static=False, console_off=False):
    """static: serve the page as plain files, the way the published image does: no
    API and no token in the page, so the page talks to the console over
    WebUSB itself."""
    token = token or secrets.token_urlsafe(24)
    port_holder = [port]
    if static:
        handler = make_handler(token, None, None, port_holder, static=True, console_off=console_off)
    else:
        handler = make_handler(token, console or Console(), state or State(), port_holder)
    httpd = _Server(("127.0.0.1", port), handler)
    port_holder[0] = httpd.server_address[1]
    httpd.token = token
    return httpd
