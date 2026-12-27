"""python3 -m unittest discover -s tests"""

import configparser
import http.client
import io
import json
import re
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from musth.console import Console, ConsoleError, folder_for  # noqa: E402
from musth.server import State, make_server  # noqa: E402


def sh(cmd, timeout=30, env=None, text=False, limit_mb=16):
    """A console script run here: in its own process group, with every file
    it writes (its output included, which goes to a file) capped by
    ulimit -f, a time limit that kills the whole group, and the group killed
    when it ends. A regression can fail a test, but can never fill the disk
    or the memory, or leave a process (an od on /dev/zero) running."""
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        p = subprocess.Popen(["sh", "-c", f"ulimit -f {limit_mb * 2048}; {cmd}"], stdout=out, stderr=err,
                             start_new_session=True, env=env)
        try:
            p.wait(timeout=timeout)
        finally:
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
            p.wait()
        out.seek(0)
        err.seek(0)
        o, e = out.read(), err.read()
    if text:
        o, e = o.decode("utf-8", "replace"), e.decode("utf-8", "replace")
    return subprocess.CompletedProcess(p.args, p.returncode, o, e)


def theme_zip(extra=None):
    """A small archive the server accepts as a theme."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("version.txt", "2606.0\n")
        for name, data in (extra or {}).items():
            z.writestr(name, data)
    return buf.getvalue()


THEME_ZIP = theme_zip()



class Streamed:
    """A finished adb command whose output is read as a stream, for
    Console(popen=...)."""

    def __init__(self, data):
        self.stdout = io.BytesIO(data)
        self.returncode = 0

    def poll(self):
        return 0

    def wait(self):
        return 0

    def kill(self):
        pass


class FakeConsole:
    def __init__(self):
        self.active = "Stock"
        self.calls = []
        self.on_console = set()

    def exists(self, folder):
        return folder in self.on_console

    def status(self):
        return {"state": "ok", "adb": True, "connected": True, "active": self.active, "font": "2"}

    def install(self, slug, data, before_install=None):
        self.calls.append(("install", slug, len(data)))
        if before_install:
            before_install("musth-upload-0a1b2c3d.muxthm")
        return "musth-" + slug

    def apply(self, folder, font=None):
        self.calls.append(("apply", folder, font))
        self.active = folder

    def remove(self, folder):
        self.calls.append(("remove", folder))

    def screenshot(self):
        return b"\x89PNG fake"

    def asset(self, name):
        from musth.console import ASSETS
        if name not in ASSETS:
            raise ConsoleError("refused: not an asset musth reads")
        self.calls.append(("asset", name))
        return ("svg", b"<svg/>")


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.console = FakeConsole()
        self.httpd = make_server(0, console=self.console, state=State(os.path.join(self.tmp, "s.json")), token="t0k")
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        shutil.rmtree(self.tmp)

    def req(self, method, path, body=None, headers=None, host=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        h = {"Host": host or f"127.0.0.1:{self.port}"}
        h.update(headers or {})
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        return r.status, r.read()

    def test_listens_on_loopback_only(self):
        self.assertEqual(self.httpd.server_address[0], "127.0.0.1")

    def test_page_carries_token(self):
        status, body = self.req("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b'content="t0k"', body)

    def test_api_needs_token(self):
        self.assertEqual(self.req("GET", "/api/variants")[0], 403)
        self.assertEqual(self.req("POST", "/api/console/restore")[0], 403)
        self.assertEqual(self.req("POST", "/api/console/send?name=x", b"PK", {"X-Musth-Token": "wrong"})[0], 403)
        self.assertEqual(self.console.calls, [])

    def test_foreign_host_and_origin_refused(self):
        tok = {"X-Musth-Token": "t0k"}
        self.assertEqual(self.req("GET", "/", host="evil.example:80")[0], 403)
        self.assertEqual(self.req("POST", "/api/console/restore", headers={**tok, "Origin": "http://evil.example"})[0], 403)

    def test_no_files_outside_web(self):
        for p in ("/../server.py", "/%2e%2e/server.py", "/../../etc/passwd"):
            self.assertEqual(self.req("GET", p)[0], 404, p)

    def test_classic_page(self):
        status, body = self.req("GET", "/classic/")
        self.assertEqual(status, 200)
        self.assertIn(b'content="t0k"', body)
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("GET", "/classic", headers={"Host": f"127.0.0.1:{self.port}"})
        r = c.getresponse()
        self.assertEqual((r.status, r.getheader("Location")), (301, "/classic/"))

    def test_page_policy_keeps_connections_to_this_server(self):
        # The local server never counts (web/counting.js sends only from the
        # published site); its own policy keeps every connection to itself,
        # so a copy run here cannot reach the counting service even if that
        # check were changed.
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("GET", "/", headers={"Host": f"127.0.0.1:{self.port}"})
        r = c.getresponse()
        r.read()
        csp = r.getheader("Content-Security-Policy")
        self.assertIn("connect-src 'self';", csp)
        self.assertNotIn("stats.adz.pm", csp)

    def test_variants_listed(self):
        status, body = self.req("GET", "/api/variants", headers={"X-Musth-Token": "t0k"})
        self.assertEqual(status, 200)
        self.assertGreaterEqual(len(json.loads(body)), 3)

    def test_console_assets_need_the_token_and_come_with_their_kind(self):
        tok = {"X-Musth-Token": "t0k"}
        self.assertEqual(self.req("POST", "/api/console/asset?name=bar-volume-2")[0], 403)
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("POST", "/api/console/asset?name=bar-volume-2", body=b"", headers={"Host": f"127.0.0.1:{self.port}", **tok})
        r = c.getresponse()
        self.assertEqual((r.status, r.getheader("X-Musth-Asset-Kind"), r.getheader("Cache-Control"), r.read()), (200, "svg", "no-store", b"<svg/>"))
        self.assertEqual(self.req("POST", "/api/console/asset?name=font-x", b"", tok)[0], 502)
        self.assertEqual(self.console.calls, [("asset", "bar-volume-2")])

    def test_send_then_restore(self):
        tok = {"X-Musth-Token": "t0k"}
        status, _ = self.req("POST", "/api/console/send?name=paper", THEME_ZIP, tok)
        self.assertEqual(status, 200)
        self.assertEqual(self.console.calls[:2], [("install", "paper", len(THEME_ZIP)), ("apply", "musth-paper", None)])
        status, body = self.req("GET", "/api/console", headers=tok)
        self.assertEqual(json.loads(body)["previous"], {"active": "Stock", "font": "2"})
        status, _ = self.req("POST", "/api/console/restore", b"", tok)
        self.assertEqual(status, 200)
        self.assertEqual(self.console.calls[-1], ("apply", "Stock", "2"))

    def test_previous_is_read_right_before_the_apply(self):
        """A stale record never wins: the theme put back is the one active
        just before this builder's own applies (the bug where an old
        "previous" from another session was applied over the owner's theme)."""
        tok = {"X-Musth-Token": "t0k"}
        self.req("POST", "/api/console/send?name=one", THEME_ZIP, tok)
        # Sends in a row keep the theme from before the first one.
        self.req("POST", "/api/console/send?name=two", THEME_ZIP, tok)
        self.assertEqual(json.loads(self.req("GET", "/api/console", headers=tok)[1])["previous"]["active"], "Stock")
        # The owner then switches to a theme of his own (even one named musth-).
        self.console.active = "musth-mine"
        self.assertIsNone(json.loads(self.req("GET", "/api/console", headers=tok)[1])["previous"])
        status, _ = self.req("POST", "/api/console/restore", b"", tok)
        self.assertEqual(status, 502)
        self.assertEqual(self.console.active, "musth-mine")
        self.assertNotIn(("apply", "Stock", "2"), self.console.calls)
        # The next send records his theme, and restore puts exactly that back.
        self.req("POST", "/api/console/send?name=three", THEME_ZIP, tok)
        status, body = self.req("POST", "/api/console/restore", b"", tok)
        self.assertEqual((status, json.loads(body)["active"]), (200, "musth-mine"))
        self.assertEqual(self.console.calls[-1], ("apply", "musth-mine", "2"))
        # And then there is nothing left to restore.
        self.assertEqual(self.req("POST", "/api/console/restore", b"", tok)[0], 502)

    def test_a_new_page_does_not_chain_onto_an_older_one(self):
        """Sends from one page form a chain; a send from another page (a
        reload, or the owner's own session) puts back what is active now."""
        tok = {"X-Musth-Token": "t0k"}
        self.req("POST", "/api/console/send?name=one&session=a", THEME_ZIP, tok)
        self.req("POST", "/api/console/send?name=two&session=a", THEME_ZIP, tok)
        self.assertEqual(json.loads(self.req("GET", "/api/console", headers=tok)[1])["previous"]["active"], "Stock")
        self.req("POST", "/api/console/send?name=three&session=b", THEME_ZIP, tok)
        self.assertEqual(json.loads(self.req("GET", "/api/console", headers=tok)[1])["previous"]["active"], "musth-two")
        self.req("POST", "/api/console/restore", b"", tok)
        self.assertEqual(self.console.active, "musth-two")

    def test_stale_state_file_is_ignored(self):
        tok = {"X-Musth-Token": "t0k"}
        path = os.path.join(self.tmp, "s.json")
        with open(path, "w") as f:
            json.dump({"previous": {"active": "OldStock", "font": "1"}, "installed": []}, f)
        self.httpd.shutdown()
        self.httpd.server_close()
        self.console.active = "musth-mine"
        self.httpd = make_server(0, console=self.console, state=State(path), token="t0k")
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.assertEqual(self.req("POST", "/api/console/restore", b"", tok)[0], 502)
        self.req("POST", "/api/console/send?name=x", THEME_ZIP, tok)
        self.req("POST", "/api/console/restore", b"", tok)
        self.assertEqual(self.console.calls[-1], ("apply", "musth-mine", "2"))

    def test_send_rejects_bad_names_and_non_zip(self):
        tok = {"X-Musth-Token": "t0k"}
        for name in ("../x", "A", "", "x/y", "-x"):
            self.assertEqual(self.req("POST", f"/api/console/send?name={name}", b"PK..", tok)[0], 400, name)
        self.assertEqual(self.req("POST", "/api/console/send?name=ok", b"notzip", tok)[0], 400)
        self.assertEqual(self.console.calls, [])


class BacklogTest(unittest.TestCase):
    """The page opens many connections at once (its modules, fonts and the nine
    variants). More connections than the old listen backlog of 5 held, made
    before the server accepts any, all get their answer."""

    def test_more_parallel_connections_than_the_old_backlog_all_answered(self):
        httpd = make_server(0, static=True, console_off=True)
        port = httpd.server_address[1]
        n = 24
        socks, errors = [None] * n, []

        def connect(i):
            try:
                socks[i] = socket.create_connection(("127.0.0.1", port), timeout=20)
            except OSError as e:
                errors.append(f"{i}: {e}")

        # Every connection is opened while the server is not yet accepting,
        # so all of them wait in the backlog together.
        threads = [threading.Thread(target=connect, args=(i,)) for i in range(n)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(30)
        serving = threading.Thread(target=httpd.serve_forever, daemon=True)
        serving.start()
        try:
            self.assertEqual(errors, [])
            answers = []
            for s in socks:
                s.sendall(f"GET /app.js HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n".encode())
            for s in socks:
                data = b""
                while True:
                    chunk = s.recv(65536)
                    if not chunk:
                        break
                    data += chunk
                answers.append(data.split(b"\r\n", 1)[0])
                s.close()
            self.assertEqual(answers, [b"HTTP/1.0 200 OK"] * n)
        finally:
            httpd.shutdown()
            httpd.server_close()


class ConsoleCommandTest(unittest.TestCase):
    """The shell commands only ever touch musth- theme folders."""

    def run_console(self):
        seen = []

        def runner(cmd, **kw):
            seen.append(cmd)
            out = "List of devices attached\nabc\tdevice\n" if cmd[1] == "devices" else "__MUSTH_RC=0\n"
            return subprocess.CompletedProcess(cmd, 0, out, "")

        return Console(adb="/bin/true", runner=runner), seen

    def test_folder_names(self):
        self.assertEqual(folder_for("dusk"), "musth-dusk")
        for bad in ("", "../a", "a/b", "A", "a b", "x" * 41):
            with self.assertRaises(ConsoleError):
                folder_for(bad)

    def test_install_guards_the_prefix(self):
        c, seen = self.run_console()
        c.install("dusk", b"PK")
        script = seen[-1][-1]
        self.assertTrue(script.startswith("(") and script.endswith('); echo "__MUSTH_RC=$?"'), script)
        self.assertIn('case "$D" in "$T/$P"?*) ;; *) exit 9', script)
        self.assertIn("P='musth-'; T='/run/muos/storage/theme'; D=\"$T/\"'musth-dusk'", script)

    def test_the_pending_note_is_kept_after_the_push_and_before_the_install_script(self):
        """before_install gets the upload's name once the archive is on the
        console and before the install script runs; a script's exit code is
        the console's own refusal (ConsoleRefused), unlike a lost answer."""
        from musth.console import ConsoleRefused
        c, seen = self.run_console()
        order = []
        c.install("dusk", b"PK", before_install=lambda upload: order.append((upload, [cmd[-1][:40] if cmd[1] == "shell" else cmd[1] for cmd in seen])))
        upload, before = order[0]
        self.assertRegex(upload, r"^musth-upload-[0-9a-f]{8}\.muxthm$")
        self.assertEqual(before[-1], "push")
        self.assertIn(f"/tmp/{upload}", seen[-1][-1], "the install script comes after it, with that upload")

        def refusing(cmd, **kw):
            return subprocess.CompletedProcess(cmd, 0, "List of devices attached\nabc\tdevice\n" if cmd[1] == "devices" else "__MUSTH_RC=16\n", "")
        with self.assertRaises(ConsoleRefused) as e:
            Console(adb="/bin/true", runner=refusing).shell("true")
        self.assertEqual(e.exception.code, 16)

    def test_no_error_text_carries_what_the_console_printed(self):
        """A read cut off before its exit marker (the adb call killed in the
        middle), and a script with an exit code the rules do not know: the
        error says what happened, never the stream (here a read's hex). Fails
        without the fix: the first hex lines were in the error text."""
        hexed = "631052\n 00 01 00 00 00 10 01 00 00 04 00 00 47 44 45 46\n 00 11 22 33\n"

        def run_with(out, err=""):
            def runner(cmd, **kw):
                return subprocess.CompletedProcess(cmd, 0, "List of devices attached\nabc\tdevice\n" if cmd[1] == "devices" else out, err)
            return Console(adb="/bin/true", runner=runner)
        for out, err in ((hexed, ""), (hexed, "some text from the console\n"), (hexed + "__MUSTH_RC=99\n", "")):
            with self.assertRaises(ConsoleError) as e:
                run_with(out, err).shell("od")
            self.assertNotIn("00 01", str(e.exception))
            self.assertNotIn("631052", str(e.exception))
            self.assertNotIn("console\n", str(e.exception))
        with self.assertRaises(ConsoleError) as e:
            run_with(hexed, "error: device offline\n").shell("od")
        self.assertEqual(str(e.exception), "the console did not finish the command (was the cable pulled?) (error: device offline)")
        with self.assertRaises(ConsoleError) as e:
            run_with(hexed + "__MUSTH_RC=99\n").shell("od")
        self.assertEqual(str(e.exception), "the command failed on the console (exit 99)")

    def test_remove_refuses_other_themes(self):
        c, seen = self.run_console()
        for folder in ("MustardOS", "active", "override", "musth-", "musth-../x"):
            with self.assertRaises(ConsoleError):
                c.remove(folder)
        self.assertEqual(seen, [])

    def test_apply_uses_theme_picker_steps(self):
        c, seen = self.run_console()
        c.apply("musth-dusk")
        script = seen[-1][-1]
        for part in ("F='musth-dusk'", "FRONTEND stop", 'SET_VAR config theme/active "$F"', "settings/advanced/font 1", "FRONTEND start launcher"):
            self.assertIn(part, script)
        for bad in ("a/b", "..", "line\nbreak", ""):
            with self.assertRaises(ConsoleError):
                c.apply(bad)


def runner_with(devices_out, shell=None):
    def runner(cmd, **kw):
        if cmd[1] == "devices":
            if isinstance(devices_out, Exception):
                raise devices_out
            return subprocess.CompletedProcess(cmd, 0, devices_out, "")
        if shell:
            return shell(cmd, **kw)
        return subprocess.CompletedProcess(cmd, 0, "musth-x\n1\n__MUSTH_RC=0\n", "")
    return runner


class StatusTest(unittest.TestCase):
    """The page used to say "adb not found" whenever /api/console failed. A
    timed-out adb call raised out of the handler, the server dropped the
    connection, and the page took any failed request for a missing adb."""

    ONE = "List of devices attached\nabc\tdevice\n\n"

    def test_slow_shell_is_slow_not_missing(self):
        def slow(cmd, **kw):
            raise subprocess.TimeoutExpired(cmd, kw.get("timeout"))
        s = Console(adb="/bin/true", runner=runner_with(self.ONE, slow)).status()
        self.assertEqual(s["state"], "slow")
        self.assertTrue(s["adb"])

    def test_slow_devices_is_slow(self):
        s = Console(adb="/bin/true", runner=runner_with(subprocess.TimeoutExpired(["adb"], 15))).status()
        self.assertEqual(s["state"], "slow")

    def test_daemon_starting_is_no_device(self):
        out = "* daemon not running; starting now at tcp:5037\n* daemon started successfully\nList of devices attached\n\n"
        self.assertEqual(Console(adb="/bin/true", runner=runner_with(out)).status()["state"], "no-device")

    def test_unauthorized_and_several(self):
        un = "List of devices attached\nabc\tunauthorized\n"
        self.assertEqual(Console(adb="/bin/true", runner=runner_with(un)).status()["state"], "unauthorized")
        two = "List of devices attached\nabc\tdevice\ndef\tdevice\n"
        self.assertEqual(Console(adb="/bin/true", runner=runner_with(two)).status()["state"], "several")

    def test_ok(self):
        s = Console(adb="/bin/true", runner=runner_with(self.ONE)).status()
        self.assertEqual((s["state"], s["active"], s["font"]), ("ok", "musth-x", "1"))

    def test_missing_adb(self):
        import musth.console as mc
        saved = mc.find_adb
        mc.find_adb = lambda: None
        try:
            self.assertEqual(Console(runner=runner_with(self.ONE)).status()["state"], "no-adb")
        finally:
            mc.find_adb = saved


class StatusOverHttpTest(unittest.TestCase):
    def serve(self, console):
        self.tmp = tempfile.mkdtemp()
        self.httpd = make_server(0, console=console, state=State(os.path.join(self.tmp, "s.json")), token="t")
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.port = self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        shutil.rmtree(self.tmp)

    def get_status(self):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.request("GET", "/api/console", headers={"Host": f"127.0.0.1:{self.port}", "X-Musth-Token": "t"})
        r = c.getresponse()
        return r.status, json.loads(r.read())

    def test_timeout_answers_instead_of_dropping(self):
        def slow(cmd, **kw):
            raise subprocess.TimeoutExpired(cmd, kw.get("timeout"))
        self.serve(Console(adb="/bin/true", runner=runner_with(StatusTest.ONE, slow)))
        status, body = self.get_status()
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "slow")
        self.assertTrue(body["adb"])

    def test_status_during_send_is_busy(self):
        gate = threading.Event()
        entered = threading.Event()

        class Blocking(FakeConsole):
            def install(self, slug, data, before_install=None):
                entered.set()
                gate.wait(10)
                return super().install(slug, data, before_install)

        self.serve(Blocking())
        self.assertEqual(self.get_status()[1]["active"], "Stock")

        def send():
            c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
            c.request("POST", "/api/console/send?name=x", body=THEME_ZIP,
                      headers={"Host": f"127.0.0.1:{self.port}", "X-Musth-Token": "t"})
            c.getresponse().read()

        t = threading.Thread(target=send)
        t.start()
        self.assertTrue(entered.wait(5))
        status, body = self.get_status()
        self.assertEqual((status, body["state"]), (200, "busy"))
        self.assertTrue(body["connected"])  # last known state, not "adb not found"
        gate.set()
        t.join(10)


@unittest.skipUnless(shutil.which("node"), "node not installed")
class ArchiveCrossCheck(unittest.TestCase):
    """Python's own zip and INI readers accept what the exporter writes."""

    def test_variants_open_with_stdlib(self):
        vdir = os.path.join(ROOT, "web", "variants")
        for name in sorted(n for n in os.listdir(vdir) if n != "index.json"):
            with open(os.path.join(vdir, name)) as f:
                v = json.load(f)
                drawn_boot = any((b or {}).get("kind", "console") != "console" for b in v.get("boot", {}).values())
                tiles = v.get("contentGrid", {}).get("layout") == "tiles"
                pictures = v.get("launcher", {}).get("layout") == "pictures" or bool(v.get("wallpaper", {}).get("decor")) or drawn_boot or tiles
            if pictures:
                # Drawn menu, wallpaper and boot pictures need the page: the
                # command line says so, and the scheme files still parse.
                with tempfile.TemporaryDirectory() as tmp:
                    proc = subprocess.run(["node", os.path.join(ROOT, "tools", "export.mjs"), os.path.join(vdir, name), os.path.join(tmp, "t.muxthm")],
                                          capture_output=True, text=True)
                    self.assertNotEqual(proc.returncode, 0)
                    self.assertRegex(proc.stderr, "(made|drawn) by the page")
                code = ("import {schemeFiles} from './web/scheme.js'; import {readFileSync} from 'node:fs';"
                        f"console.log(JSON.stringify(schemeFiles(JSON.parse(readFileSync({json.dumps(os.path.join(vdir, name))}, 'utf8')))))")
                files = json.loads(subprocess.run(["node", "--input-type=module", "-e", code], cwd=ROOT, check=True, capture_output=True, text=True).stdout)
                for path, text in files.items():
                    cp = configparser.ConfigParser(interpolation=None, strict=True)
                    cp.optionxform = str
                    cp.read_file(io.StringIO(text))
                    self.assertTrue(cp.sections(), path)
                # The rest of the variant still goes through a real archive:
                # the same theme without the media only the page draws.
                v["boot"] = {}
                v.setdefault("launcher", {})["layout"] = "list"
                wall = v.setdefault("wallpaper", {})
                wall["decor"] = False
                for sl in wall.get("screens", {}).values():
                    sl["kind"] = "same"
                # The content grid's tiles are drawn by the page too; the
                # labels layout still writes every [grid] key.
                if tiles:
                    v["contentGrid"]["layout"] = "labels"
            with tempfile.TemporaryDirectory() as tmp:
                src = os.path.join(tmp, "t.json")
                with open(src, "w") as f:
                    json.dump(v, f)
                out = os.path.join(tmp, "t.muxthm")
                subprocess.run(["node", os.path.join(ROOT, "tools", "export.mjs"), src, out],
                               check=True, capture_output=True)
                with zipfile.ZipFile(out) as z:
                    self.assertIsNone(z.testzip())
                    for ini in [n for n in z.namelist() if n.endswith(".ini")]:
                        cp = configparser.ConfigParser(interpolation=None, strict=True)
                        cp.optionxform = str
                        cp.read_file(io.StringIO(z.read(ini).decode()))
                        self.assertTrue(cp.sections(), ini)

    def test_sounds_and_own_font_open_with_stdlib(self):
        # A WAV written by Python's own wave module goes through the exporter
        # unchanged and reads back with the same format; a file that is not a
        # WAV is left out; the own font is the theme font byte for byte; a
        # drawn boot logo needs the page.
        import base64
        import wave
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(44100)
            w.writeframes(b"\x00\x01" * 2 * 4410)
        good = "data:audio/wav;base64," + base64.b64encode(buf.getvalue()).decode()
        bad = "data:audio/wav;base64," + base64.b64encode(b"RIFX" + buf.getvalue()[4:]).decode()
        # The same sound with junk after its data: rebuilt, the junk is gone.
        junk = "data:audio/wav;base64," + base64.b64encode(buf.getvalue() + b"#!/bin/sh\n" * 100).decode()
        with open(os.path.join(ROOT, "web", "fonts", "lato", "Lato-Regular.ttf"), "rb") as f:
            lato = f.read()
        theme = {"name": "Sound check", "sounds": {"confirm": good, "back": bad, "error": junk},
                 "font": {"id": "own", "own": "data:font/ttf;base64," + base64.b64encode(lato).decode(), "charge": "space-mono"}}
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "t.json")
            out = os.path.join(tmp, "t.muxthm")
            with open(src, "w") as f:
                json.dump(theme, f)
            # An own font is exported only when the user accepts it.
            proc = subprocess.run(["node", os.path.join(ROOT, "tools", "export.mjs"), src, out], capture_output=True, text=True)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("--accept-own-font", proc.stderr)
            subprocess.run(["node", os.path.join(ROOT, "tools", "export.mjs"), "--accept-own-font", src, out], check=True, capture_output=True)
            with open(out, "rb") as f:
                import musth.console as musth_console
                musth_console.check_archive(f.read())
            with zipfile.ZipFile(out) as z:
                self.assertIsNone(z.testzip())
                names = z.namelist()
                for info in z.infolist():
                    if info.compress_size:
                        self.assertLessEqual(info.file_size / info.compress_size, 100, info.filename)
                    if info.filename.endswith(".wav"):
                        self.assertEqual(info.compress_type, zipfile.ZIP_STORED, info.filename)
                self.assertEqual(z.read("sound/error.wav"), z.read("sound/confirm.wav"))
                self.assertIn("sound/confirm.wav", names)
                self.assertNotIn("sound/back.wav", names)
                with wave.open(io.BytesIO(z.read("sound/confirm.wav"))) as w:
                    self.assertEqual((w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()), (2, 2, 44100, 4410))
                self.assertEqual(z.read("font/default.ttf"), lato)
                self.assertNotIn("font/OFL.txt", names)
                self.assertIn("font/muxcharge.ttf", names)
                self.assertIn("the theme author's own font", z.read("credits.txt").decode())
            theme["boot"] = {"bootlogo": {"kind": "drawn"}}
            with open(src, "w") as f:
                json.dump(theme, f)
            proc = subprocess.run(["node", os.path.join(ROOT, "tools", "export.mjs"), "--accept-own-font", src, out], capture_output=True, text=True)
            self.assertNotEqual(proc.returncode, 0)
            self.assertRegex(proc.stderr, "made by the page")

    def test_own_png_icons_need_the_flag(self):
        png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "t.json")
            out = os.path.join(tmp, "t.muxthm")
            with open(src, "w") as f:
                json.dump({"icons": {"custom": {"muxlaunch/explore": png}}}, f)
            cli = ["node", os.path.join(ROOT, "tools", "export.mjs")]
            proc = subprocess.run(cli + [src, out], capture_output=True, text=True)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("--accept-own-icons", proc.stderr)
            subprocess.run(cli + ["--accept-own-icons", src, out], check=True, capture_output=True)
            with zipfile.ZipFile(out) as z:
                self.assertIn("glyph/muxlaunch/explore.png", z.namelist())


if __name__ == "__main__":
    unittest.main()


class SharedArchives(unittest.TestCase):
    """tests/vectors/archives: the same verdicts as web/zipcheck.js."""

    def test_fixtures(self):
        from musth.console import check_archive
        d = os.path.join(ROOT, "tests", "vectors", "archives")
        with open(os.path.join(d, "expected.json")) as f:
            expected = json.load(f)
        self.assertGreaterEqual(len(expected), 8)
        for name, ok in expected.items():
            with open(os.path.join(d, name), "rb") as f:
                data = f.read()
            if ok:
                check_archive(data)
            else:
                with self.assertRaises(ValueError, msg=name):
                    check_archive(data)


class ConsoleScriptsInShell(unittest.TestCase):
    """The shared scripts run in a real shell against a scratch theme folder."""

    def setUp(self):
        from musth import console as cmod
        self.cmod = cmod
        self.tmp = tempfile.mkdtemp()
        self.T = os.path.join(self.tmp, "theme")
        os.makedirs(self.T)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def fixed(self):
        """The scripts' fixed paths, pointed into this test's own folder:
        nothing is written to the real /tmp, and the boot id and uptime are
        files the test writes."""
        return {"themeDir": self.T, "activeFile": os.path.join(self.tmp, "active"),
                "installLock": os.path.join(self.tmp, "musth-install.lock"), "installResult": os.path.join(self.tmp, "musth-install.last"),
                "bootIdFile": os.path.join(self.tmp, "boot_id"), "uptimeFile": os.path.join(self.tmp, "uptime")}

    def run_script(self, name, **values):
        cmd = self.cmod.script(name, fixed=self.fixed(), **values)
        return sh(cmd, text=True).returncode

    def write(self, path, data):
        with open(path, "wb") as f:
            f.write(data)

    @unittest.skipUnless(shutil.which("unzip"), "unzip not installed")
    def test_a_failed_install_leaves_the_old_copy_in_place(self):
        dest = os.path.join(self.T, "musth-x")
        os.makedirs(dest)
        self.write(os.path.join(dest, "version.txt"), b"old")
        # Uploads must match the tmp pattern, so this one really is in /tmp.
        up = f"/tmp/musth-test-{os.getpid()}.muxthm"
        self.addCleanup(lambda: os.path.exists(up) and os.unlink(up))
        self.write(up, b"not a zip at all")
        self.assertEqual(self.run_script("install", folder="musth-x", upload=up), 10)
        with open(os.path.join(dest, "version.txt"), "rb") as f:
            self.assertEqual(f.read(), b"old")
        self.assertEqual(sorted(os.listdir(self.T)), ["musth-x"])
        # An archive without version.txt is not a theme: refused the same way.
        self.write(up, theme_zip())
        with zipfile.ZipFile(up, "w") as z:
            z.writestr("scheme.ini", "x")
        self.assertEqual(self.run_script("install", folder="musth-x", upload=up), 10)
        self.assertEqual(sorted(os.listdir(self.T)), ["musth-x"])
        # A good one replaces it, with nothing left over.
        self.write(up, theme_zip({"name.txt": "new"}))
        self.assertEqual(self.run_script("install", folder="musth-x", upload=up), 0)
        self.assertEqual(sorted(os.listdir(self.T)), ["musth-x"])
        self.assertTrue(os.path.isfile(os.path.join(dest, "name.txt")))
        self.assertFalse(os.path.exists(up))

    def test_every_value_is_checked_before_it_reaches_a_script(self):
        bad = {"folder": "../etc", "font": "1; reboot", "upload": "/etc/passwd", "shot": "/tmp/x.png", "path": "/tmp/musth-a.png; reboot"}
        for key, value in bad.items():
            with self.assertRaises(ConsoleError, msg=key):
                self.cmod.script("rmTmp", **{key: value})
        with self.assertRaises(ConsoleError):
            self.cmod.script("apply", folder=None)

    # ---- the install lock

    def console_files(self, boot="0b0e-1", uptime="1000.25 5.00"):
        """The boot id and uptime the lock is judged by, and a service.sh
        for the status script, all in this test's folder."""
        if boot is None:
            if os.path.exists(os.path.join(self.tmp, "boot_id")):
                os.unlink(os.path.join(self.tmp, "boot_id"))
        else:
            self.write(os.path.join(self.tmp, "boot_id"), f"{boot}\n".encode())
        self.write(os.path.join(self.tmp, "uptime"), f"{uptime}\n".encode())
        self.write(os.path.join(self.tmp, "service.sh"), b"GET_VAR() { echo x; }\n")

    def status_of(self):
        from musth.console import parse_status
        cmd = self.cmod.script("status", fixed=self.fixed()).replace("/opt/muos/script/var/service.sh", os.path.join(self.tmp, "service.sh"))
        return parse_status(sh(cmd, timeout=10, text=True).stdout)

    def upload(self, name="musth-upload-0a1b2c3d.muxthm"):
        """An upload in this test's own folder, under the name a real one has
        (the script is given the real /tmp path, mapped here)."""
        self.write(os.path.join(self.tmp, name), theme_zip({"name.txt": "new"}))
        return "/tmp/" + name

    def install_cmd(self, folder, upload):
        return self.cmod.script("install", fixed=self.fixed(), folder=folder, upload=upload).replace("'/tmp/musth-upload-", "'" + self.tmp + "/musth-upload-")

    @unittest.skipUnless(shutil.which("unzip"), "unzip not installed")
    def test_install_lock_states_give_the_shared_vectors(self):
        """tests/vectors/install-lock.json against the real install and
        status scripts: a held lock shows as installing and refuses an
        install with exit 16, changing nothing; a stale one is replaced,
        and the install lets it go and leaves its own answer."""
        with open(os.path.join(ROOT, "tests", "vectors", "install-lock.json")) as f:
            cases = json.load(f)["cases"]
        lock = self.fixed()["installLock"]
        result = self.fixed()["installResult"]
        # A lock's holder: this test process runs; a shell that has ended does not.
        dead = subprocess.run(["sh", "-c", "echo $$"], capture_output=True, text=True, timeout=10).stdout.strip()

        def text(t):
            return t and t.replace("{live}", str(os.getpid())).replace("{dead}", dead)
        for c in cases:
            for leftover in (lock, lock + ".unzip", result):
                if os.path.islink(leftover) or os.path.isfile(leftover):
                    os.unlink(leftover)
                elif os.path.isdir(leftover):
                    shutil.rmtree(leftover)
            shutil.rmtree(self.T)
            os.makedirs(self.T)
            self.console_files(c["boot"], c["uptime"])
            if c.get("lock"):
                os.symlink(text(c["lock"]), lock)
            if c.get("lockDir"):
                os.makedirs(lock)
            if c.get("unzipLock"):
                os.symlink(text(c["unzipLock"]), lock + ".unzip")
            self.assertEqual(self.status_of()["installing"], c.get("age") if c["held"] else None, c["name"])
            old = os.path.join(self.tmp, "musth-upload-00000000.muxthm")
            self.write(old, b"an upload")
            sh(self.cmod.script("clearUploads", fixed=self.fixed()).replace("/tmp/musth-upload-", self.tmp + "/musth-upload-"), timeout=20)
            self.assertEqual(os.path.exists(old), c["held"], f"{c['name']}: clearUploads")
            if os.path.exists(old):
                os.unlink(old)
            up = self.upload()
            p = sh(self.install_cmd("musth-v", up), text=True)
            if c["held"]:
                self.assertEqual(p.returncode, 16, c["name"])
                self.assertEqual(os.listdir(self.T), [], c["name"])
                if c.get("lock"):
                    self.assertEqual(os.readlink(lock), text(c["lock"]), c["name"])
                if c.get("unzipLock"):
                    self.assertEqual(os.readlink(lock + ".unzip"), text(c["unzipLock"]), c["name"])
                self.assertFalse(os.path.exists(os.path.join(self.tmp, "musth-upload-0a1b2c3d.muxthm")), c["name"])
            else:
                self.assertEqual(p.returncode, 0, f"{c['name']}: {p.stderr}")
                self.assertEqual(os.listdir(self.T), ["musth-v"], c["name"])
                self.assertFalse(os.path.lexists(lock), c["name"])
                with open(os.path.join(result, "answer")) as f:
                    self.assertEqual(f.read(), "musth-upload-0a1b2c3d.muxthm 0\n", c["name"])
                self.assertEqual(self.status_of()["lastInstall"], {"upload": "musth-upload-0a1b2c3d.muxthm", "code": 0}, c["name"])

    @unittest.skipUnless(shutil.which("unzip"), "unzip not installed")
    def test_a_second_install_while_one_runs_is_refused_and_every_way_out_lets_go(self):
        """Fails on main: there a second install ran over the first. The
        first install here waits at a gate inside unzip; nothing is timed."""
        self.console_files()
        bin_dir = os.path.join(self.tmp, "bin")
        os.makedirs(bin_dir)
        gate, started = os.path.join(self.tmp, "go"), os.path.join(self.tmp, "unzipping")
        real = shutil.which("unzip")
        self.write(os.path.join(bin_dir, "unzip"), f"#!/bin/sh\n: > '{started}'\nwhile [ ! -f '{gate}' ]; do sleep 0.01; done\nexec '{real}' \"$@\"\n".encode())
        os.chmod(os.path.join(bin_dir, "unzip"), 0o755)
        env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}
        lock = self.fixed()["installLock"]
        result = self.fixed()["installResult"]

        def first(upload_name):
            """The first install, in its own process group with its writes
            capped; returns (Popen, wait)."""
            cmd = f"ulimit -f 32768; {self.install_cmd('musth-a', self.upload(upload_name))}"
            proc = subprocess.Popen(["sh", "-c", cmd], env=env, start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            procs.append(proc)
            deadline = 200
            while not os.path.exists(started) and proc.poll() is None and deadline:
                threading.Event().wait(0.05)
                deadline -= 1
            self.assertTrue(os.path.exists(started), "the first install reached unzip")
            return proc

        procs = []
        try:
            self.run_second_install_steps(first, env, gate, started, lock, result)
        finally:
            # Whatever happened: the gate opens and no install is left running.
            for proc in procs:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    pass
                proc.wait()

    def run_second_install_steps(self, first, env, gate, started, lock, result):
        a = first("musth-upload-aaaaaaaa.muxthm")
        self.assertTrue(os.path.islink(lock))
        self.assertEqual(self.status_of()["installing"], 0)
        # A second install of the same theme while the first unpacks.
        b = sh(self.install_cmd("musth-a", self.upload("musth-upload-bbbbbbbb.muxthm")), env=env, text=True)
        self.assertEqual(b.returncode, 16)
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "musth-upload-bbbbbbbb.muxthm")), "the refused upload removed")
        self.assertTrue(os.path.isdir(os.path.join(self.T, ".musth-a.incoming")), "the first one's folder untouched")
        # The clean-up of old uploads before a push leaves every upload
        # alone while an install holds the lock (fails without that: it
        # removed the running install's upload).
        clear = self.cmod.script("clearUploads", fixed=self.fixed()).replace("/tmp/musth-upload-", self.tmp + "/musth-upload-")
        self.assertEqual(sh(clear, timeout=20).returncode, 0)
        self.assertTrue(os.path.exists(os.path.join(self.tmp, "musth-upload-aaaaaaaa.muxthm")), "the running install's upload is kept")
        self.write(gate, b"")
        self.assertEqual(a.wait(timeout=30), 0)
        self.assertEqual(os.listdir(self.T), ["musth-a"])
        self.assertFalse(os.path.lexists(lock), "let go when it ends")
        with open(os.path.join(result, "answer")) as f:
            self.assertEqual(f.read(), "musth-upload-aaaaaaaa.muxthm 0\n")
        # A refusal of the script's own (not a zip) lets go too, and says so.
        self.write(os.path.join(self.tmp, "musth-upload-cccccccc.muxthm"), b"not a zip")
        self.assertEqual(sh(self.install_cmd("musth-a", "/tmp/musth-upload-cccccccc.muxthm"), env=env, text=True).returncode, 10)
        self.assertFalse(os.path.lexists(lock))
        with open(os.path.join(result, "answer")) as f:
            self.assertEqual(f.read(), "musth-upload-cccccccc.muxthm 10\n")
        # With no install running, old uploads are cleared.
        self.write(os.path.join(self.tmp, "musth-upload-0000aaaa.muxthm"), b"left over")
        sh(clear, timeout=20)
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "musth-upload-0000aaaa.muxthm")))
        # TERM to the install's shell alone while it unpacks: acted on at
        # once (the gate stays shut), its unzip ended by its recorded pid,
        # and every way out removes the upload (fails without that: the
        # TERM path left it in /tmp, which is memory on the console).
        os.unlink(gate)
        os.unlink(started)
        c = first("musth-upload-dddddddd.muxthm")
        holder = int(os.readlink(lock).split(" ")[2])
        unzip = int(os.readlink(lock + ".unzip").split(" ")[2])
        os.kill(holder, signal.SIGTERM)
        self.assertEqual(c.wait(timeout=30), 143)
        self.assertFalse(os.path.lexists(lock), "let go after TERM")
        self.assertFalse(os.path.lexists(lock + ".unzip"))
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "musth-upload-dddddddd.muxthm")), "the upload removed")
        with open(os.path.join(result, "answer")) as f:
            self.assertEqual(f.read(), "musth-upload-dddddddd.muxthm 143\n")
        self.wait_gone(unzip)
        # The shell killed outright: no trap runs and its unzip lives on by
        # itself. The lock stays held until that unzip ends (fails without
        # that: the next install could clear and unpack into the folder the
        # orphan still writes), then counts as free at once.
        os.unlink(started)
        o = first("musth-upload-99999999.muxthm")
        holder = int(os.readlink(lock).split(" ")[2])
        unzip = int(os.readlink(lock + ".unzip").split(" ")[2])
        os.kill(holder, signal.SIGKILL)
        o.wait(timeout=30)
        os.kill(unzip, 0)  # still running, at its gate
        self.assertEqual(self.status_of()["installing"], 0, "held while the orphaned unzip runs")
        self.assertEqual(sh(self.install_cmd("musth-a", self.upload("musth-upload-88888888.muxthm")), env=env, text=True).returncode, 16)
        self.write(gate, b"")
        self.wait_gone(unzip)
        self.assertIsNone(self.status_of()["installing"], "free once the unzip has ended")
        # Killed outright, no trap runs: the lock stays, but its holder is
        # gone, so it no longer counts and the next install goes ahead at once.
        os.unlink(gate)
        os.unlink(started)
        k = first("musth-upload-eeeeeeee.muxthm")
        self.assertEqual(self.status_of()["installing"], 0, "held while its holder runs")
        os.killpg(k.pid, signal.SIGKILL)
        k.wait(timeout=30)
        self.assertTrue(os.path.islink(lock), "no trap ran")
        self.assertIsNone(self.status_of()["installing"], "its holder is gone: Send is free at once")
        self.write(gate, b"")
        self.assertEqual(sh(self.install_cmd("musth-a", self.upload("musth-upload-ffffffff.muxthm")), env=env, text=True).returncode, 0)
        self.assertFalse(os.path.lexists(lock))

    def wait_gone(self, pid):
        """Wait until a process has ended (a ceiling only against a hang)."""
        for _ in range(600):
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                return
            threading.Event().wait(0.05)
        self.fail(f"process {pid} still running")

    # ---- files with a fixed name in /tmp are never written through what is there

    def shim(self, name, body):
        """A stand-in for a command the scripts run, first on PATH; it may
        plant something, then runs the real command."""
        bin_dir = os.path.join(self.tmp, "bin")
        os.makedirs(bin_dir, exist_ok=True)
        path = os.path.join(bin_dir, name)
        self.write(path, f"#!/bin/sh\n{body}\nexec '{shutil.which(name)}' \"$@\"\n".encode())
        os.chmod(path, 0o755)
        return {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}

    def victims(self):
        """A file and a folder elsewhere that nothing may write to."""
        target, folder = os.path.join(self.tmp, "someone-elses-file"), os.path.join(self.tmp, "someone-elses-folder")
        self.write(target, b"keep me\n")
        os.makedirs(folder, exist_ok=True)
        return target, folder

    def assert_untouched(self, target, folder, what):
        with open(target, "rb") as f:
            self.assertEqual(f.read(), b"keep me\n", f"{what}: the file elsewhere is untouched")
        self.assertEqual(os.listdir(folder), [], f"{what}: nothing put in the folder elsewhere")

    @unittest.skipUnless(shutil.which("unzip"), "unzip not installed")
    def test_the_install_answer_is_never_written_through_what_is_planted_at_its_name(self):
        """Fails without the fix: the answer was written by its fixed name,
        so a link planted there had its target overwritten as root, a FIFO
        held every status, and a link to a folder took the file into it."""
        self.console_files()
        q = self.fixed()["installResult"]
        target, folder = self.victims()
        for planted in ("link to a file", "link to a folder", "fifo", "folder"):
            with self.subTest(planted):
                if os.path.islink(q) or os.path.isfile(q) or os.path.exists(q) and not os.path.isdir(q):
                    os.unlink(q)
                elif os.path.isdir(q):
                    shutil.rmtree(q)
                if planted == "link to a file":
                    os.symlink(target, q)
                elif planted == "link to a folder":
                    os.symlink(folder, q)
                elif planted == "fifo":
                    os.mkfifo(q)
                else:
                    os.makedirs(os.path.join(q, "inside"))
                # The status reads it only as a folder of root's with a regular
                # file in it: no hang on a FIFO, nothing read through a link.
                self.assertIsNone(self.status_of()["lastInstall"], planted)
                p = sh(self.install_cmd("musth-v", self.upload()), timeout=20, text=True)
                self.assertEqual(p.returncode, 0, f"{planted}: {p.stderr}")
                self.assert_untouched(target, folder, planted)
                if planted == "folder":
                    # A folder holding anything more is left alone, never
                    # walked into: the answer is simply not kept.
                    self.assertEqual(os.listdir(q), ["inside"], planted)
                    self.assertIsNone(self.status_of()["lastInstall"], planted)
                    shutil.rmtree(q)
                    continue
                self.assertTrue(os.path.isdir(q) and not os.path.islink(q), planted)
                self.assertEqual(os.listdir(q), ["answer"], planted)
                with open(os.path.join(q, "answer")) as f:
                    self.assertEqual(f.read(), "musth-upload-0a1b2c3d.muxthm 0\n", planted)
                self.assertEqual(self.status_of()["lastInstall"], {"upload": "musth-upload-0a1b2c3d.muxthm", "code": 0}, planted)

    @unittest.skipUnless(shutil.which("unzip"), "unzip not installed")
    def test_a_link_to_a_folder_planted_at_the_answer_in_the_last_instant_takes_nothing_into_it(self):
        """A racer plants a link to a folder at the answer's name between the
        script's clean-up and its write (stand-ins for mkdir and mv do it at
        that instant). Fails without the fix: mv onto a link to a folder
        moved the answer into that folder. Now nothing is moved: the folder
        of its own cannot be made, so the answer is not written."""
        self.console_files()
        q = self.fixed()["installResult"]
        target, folder = self.victims()
        plant = f'for a in "$@"; do [ "$a" = \'{q}\' ] && ln -s \'{folder}\' \'{q}\' 2>/dev/null; done'
        env = self.shim("mkdir", plant)
        env = self.shim("mv", plant)
        p = sh(self.install_cmd("musth-v", self.upload()), env=env, timeout=20, text=True)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(os.listdir(self.T), ["musth-v"], "the install itself went through")
        self.assert_untouched(target, folder, "racer")
        self.assertIsNone(self.status_of()["lastInstall"], "no answer read through the link")
        self.assertFalse(os.path.lexists(self.fixed()["installLock"]))

    @unittest.skipUnless(shutil.which("unzip"), "unzip not installed")
    def test_a_lock_that_reads_back_as_another_link_is_not_taken(self):
        """ln -sn onto a folder planted at the lock's name in that instant
        makes the link inside the folder and reports success (a stand-in ln
        plants the folder). Fails without the check that the lock reads back
        as the script's own: the install went ahead without holding it."""
        self.console_files()
        lock = self.fixed()["installLock"]
        env = self.shim("ln", f'for a in "$@"; do [ "$a" = \'{lock}\' ] && mkdir \'{lock}\' 2>/dev/null; done')
        p = sh(self.install_cmd("musth-v", self.upload()), env=env, timeout=20, text=True)
        self.assertEqual(p.returncode, 16, p.stderr)
        self.assertEqual(os.listdir(self.T), [], "nothing installed without the lock")
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "musth-upload-0a1b2c3d.muxthm")), "the upload removed")

    def test_an_asset_copy_and_a_capture_take_nothing_through_what_is_planted_in_tmp(self):
        """A racer plants a link to a folder (and, in turn, to a file) at the
        names an asset copy and the capture use in /tmp, after the script's
        clean-up and before its write (here a stand-in od and a stand-in
        capture tool do it at that instant). Fails without the fix: the copy
        and the capture were moved onto, or written by, their fixed names,
        so the link was followed as root."""
        fonts = os.path.join(self.tmp, "fonts")
        os.makedirs(fonts)
        font = b"\x00\x01\x00\x00" + bytes(range(256)) * 4
        self.write(os.path.join(fonts, "Noto Sans.ttf"), font)
        target, folder = self.victims()

        def in_tmp(path):
            """Where a racer without root can plant: the name itself when it
            lies straight in /tmp, else its folder's name."""
            local = path.replace("/tmp/musth-", self.tmp + "/musth-")
            return local, (local if os.path.dirname(local) == self.tmp else os.path.dirname(local))
        for victim in (folder, target):
            with self.subTest(victim=os.path.basename(victim)):
                copy, spot = in_tmp(self.cmod.asset_file("font-default"))
                # A racer without root cannot write inside root's folder: it
                # plants only where the name is free.
                env = self.shim("od", f"[ -e '{spot}' ] || [ -L '{spot}' ] || ln -s '{victim}' '{spot}' 2>/dev/null")
                cmd = self.cmod.script("asset", fixed={"fontDir": fonts}, asset="font-default", copy=self.cmod.asset_file("font-default")).replace("/tmp/musth-", self.tmp + "/musth-")
                p = sh(cmd, env=env, timeout=20, text=True)
                self.assertEqual((p.returncode, p.stdout.strip()), (0, "ttf"), p.stderr)
                self.assert_untouched(target, folder, "asset")
                self.assertFalse(os.path.islink(copy) or os.path.islink(os.path.dirname(copy)))
                with open(copy, "rb") as f:
                    self.assertEqual(f.read(), font)
                sh(self.cmod.script("rmTmp", path=self.cmod.asset_file("font-default")).replace("/tmp/musth-", self.tmp + "/musth-"))
                self.assertFalse(os.path.lexists(spot), "rmTmp removes the copy and its folder")
                # The capture tool writes where it is told.
                shot, spot = in_tmp(self.cmod.SHOT)
                tool = os.path.join(self.tmp, "bin", "capture")
                self.write(tool, f"#!/bin/sh\n[ -e '{spot}' ] || [ -L '{spot}' ] || ln -s '{victim}' '{spot}' 2>/dev/null\nprintf '\\211PNG' > \"$2\"\n".encode())
                os.chmod(tool, 0o755)
                cmd = self.cmod.script("shot", shot=self.cmod.SHOT).replace("/opt/muos/frontend/mufbset", tool).replace("/tmp/musth-", self.tmp + "/musth-")
                p = sh(cmd, timeout=20, text=True)
                self.assertEqual(p.returncode, 0, p.stderr)
                self.assert_untouched(target, folder, "capture")
                self.assertFalse(os.path.islink(shot) or os.path.islink(os.path.dirname(shot)))
                with open(shot, "rb") as f:
                    self.assertEqual(f.read(), b"\x89PNG")
                sh(self.cmod.script("rmTmp", path=self.cmod.SHOT).replace("/tmp/musth-", self.tmp + "/musth-"))
                self.assertFalse(os.path.lexists(spot), "rmTmp removes the capture and its folder")
                shutil.rmtree(os.path.join(self.tmp, "bin"))

    def plant(self, name, kind, target, folder):
        """Put one kind of thing at a fixed name before a script runs."""
        if kind == "link to a folder":
            os.symlink(folder, name)
        elif kind == "link to a file":
            os.symlink(target, name)
        elif kind == "fifo":
            os.mkfifo(name)
        elif kind == "leftover":
            os.makedirs(name)
            self.write(os.path.join(name, os.path.basename(self._known)), b"old copy")
        elif kind == "folder holding more":
            os.makedirs(name)
            self.write(os.path.join(name, "other"), b"not ours")
        elif kind == "folder holding links":
            os.makedirs(name)
            os.symlink(target, os.path.join(name, os.path.basename(self._known)))
            os.symlink(folder, os.path.join(name, "sub"))

    def test_what_is_planted_at_the_asset_and_capture_folders_before_a_run_is_never_written_through(self):
        """Fails with the folders made by mkdir -p over what is there (the
        copy and the capture then go into a folder linked at that name).
        A link, a FIFO or a leftover of our own is removed as a name or as
        its one known file and folder; a folder holding anything more is
        left alone, never walked into, and the run fails with exit 17."""
        fonts = os.path.join(self.tmp, "fonts")
        os.makedirs(fonts)
        font = b"\x00\x01\x00\x00" + bytes(range(256)) * 4
        self.write(os.path.join(fonts, "Noto Sans.ttf"), font)
        tool = os.path.join(self.tmp, "capture")
        self.write(tool, b"#!/bin/sh\nprintf '\\211PNG' > \"$2\"\n")
        os.chmod(tool, 0o755)
        runs = {
            "asset": (self.cmod.asset_file("font-default"), font, lambda: self.cmod.script("asset", fixed={"fontDir": fonts}, asset="font-default", copy=self.cmod.asset_file("font-default"))),
            "capture": (self.cmod.SHOT, b"\x89PNG", lambda: self.cmod.script("shot", shot=self.cmod.SHOT).replace("/opt/muos/frontend/mufbset", tool)),
        }
        for what, (path, data, script) in runs.items():
            local = path.replace("/tmp/musth-", self.tmp + "/musth-")
            spot = os.path.dirname(local)
            self._known = local
            for kind in ("link to a folder", "link to a file", "fifo", "leftover", "folder holding more", "folder holding links"):
                with self.subTest(what=what, kind=kind):
                    target, folder = self.victims()
                    self.plant(spot, kind, target, folder)
                    p = sh(script().replace("/tmp/musth-", self.tmp + "/musth-"), timeout=20, text=True)
                    self.assert_untouched(target, folder, f"{what}, {kind}")
                    if kind.startswith("folder holding"):
                        self.assertEqual(p.returncode, 17, f"{what}, {kind}: {p.stderr}")
                        self.assertTrue(os.path.isdir(spot) and not os.path.islink(spot))
                        # In a folder of our own only the known name goes (a
                        # link is removed, never followed); the rest is left.
                        self.assertEqual(sorted(os.listdir(spot)), ["other"] if kind == "folder holding more" else ["sub"], "left alone")
                        shutil.rmtree(spot)
                        continue
                    self.assertEqual(p.returncode, 0, f"{what}, {kind}: {p.stderr}")
                    self.assertTrue(os.path.isdir(spot) and not os.path.islink(spot), f"{what}, {kind}")
                    with open(local, "rb") as f:
                        self.assertEqual(f.read(), data, f"{what}, {kind}")
                    sh(self.cmod.script("rmTmp", path=path).replace("/tmp/musth-", self.tmp + "/musth-"))
                    self.assertFalse(os.path.lexists(spot), f"{what}, {kind}: rmTmp removes the file and its folder")

    def test_readtmp_refuses_a_file_whose_folder_is_a_link(self):
        """Fails without readTmp's folder check: a link planted at the
        capture's folder name, to a folder holding a screen.png, was read."""
        elsewhere = os.path.join(self.tmp, "elsewhere")
        os.makedirs(elsewhere)
        self.write(os.path.join(elsewhere, os.path.basename(self.cmod.SHOT)), b"\x89PNG not the console's screen")
        local = self.cmod.SHOT.replace("/tmp/musth-", self.tmp + "/musth-")
        os.symlink(elsewhere, os.path.dirname(local))
        cmd = self.cmod.script("readTmp", path=self.cmod.SHOT, limit="1000").replace("/tmp/musth-", self.tmp + "/musth-")
        p = sh(cmd, timeout=20, text=True)
        self.assertEqual((p.returncode, p.stdout), (13, ""))
        # rmTmp leaves the link's folder and what is in it alone.
        sh(self.cmod.script("rmTmp", path=self.cmod.SHOT).replace("/tmp/musth-", self.tmp + "/musth-"))
        self.assertEqual(os.listdir(elsewhere), [os.path.basename(self.cmod.SHOT)])

    def test_the_clean_up_of_an_interrupted_read_goes_name_by_name_for_the_listed_assets_only(self):
        """Each listed asset's leftover (its known file, then its empty folder,
        and an old flat copy) goes; a folder at a name the rules do not list,
        or one holding anything more, is left alone."""
        names = self.cmod.RULES["assets"]["names"]
        loop = re.search(r"for n in ([a-z0-9 -]+); do", self.cmod.RULES["scripts"]["asset"]).group(1).split()
        self.assertEqual(loop, names, "the clean-up names exactly the assets the rules list")
        local = lambda name: self.cmod.asset_file(name).replace("/tmp/musth-", self.tmp + "/musth-")
        for name in names[:3]:
            os.makedirs(os.path.dirname(local(name)))
            self.write(local(name), b"left by an interrupted read")
            self.write(os.path.join(self.tmp, f"musth-asset-{name}.bin"), b"an older flat copy")
        busy = os.path.dirname(local(names[3]))
        os.makedirs(busy)
        self.write(os.path.join(busy, "other"), b"not ours")
        other = os.path.join(self.tmp, "musth-asset-unlisted")
        os.makedirs(other)
        self.write(os.path.join(other, "copy.bin"), b"not listed")
        cmd = self.cmod.script("asset", fixed={"fontDir": os.path.join(self.tmp, "nofonts")}, asset=names[4], copy=self.cmod.asset_file(names[4])).replace("/tmp/musth-", self.tmp + "/musth-")
        sh(cmd, timeout=20)
        left = sorted(n for n in os.listdir(self.tmp) if n.startswith("musth-asset-"))
        self.assertEqual(left, sorted([os.path.basename(busy), "musth-asset-unlisted", os.path.basename(os.path.dirname(local(names[4])))]))
        self.assertEqual(os.listdir(busy), ["other"])
        self.assertEqual(os.listdir(other), ["copy.bin"])

    @unittest.skipUnless(shutil.which("unzip"), "unzip not installed")
    def test_the_unzip_link_is_read_back_and_anything_in_its_way_ends_the_install_with_17(self):
        """The second link, which keeps the lock held while unzip runs, is
        read back as the first is. A folder holding something at its name,
        or one planted there as ln runs (ln then puts the link inside it and
        reports success), ends the install with 17 instead of running
        without the protection; an empty folder there is removed. Fails
        without the read-back: the install ran with no unzip link."""
        self.console_files()
        lock = self.fixed()["installLock"]
        side = lock + ".unzip"
        # A folder holding something, planted before.
        os.makedirs(side)
        self.write(os.path.join(side, "other"), b"not ours")
        p = sh(self.install_cmd("musth-v", self.upload()), timeout=20, text=True)
        self.assertEqual(p.returncode, 17, p.stderr)
        self.assertEqual(os.listdir(side), ["other"], "left alone")
        self.assertNotIn("musth-v", os.listdir(self.T))
        self.assertFalse(os.path.lexists(lock), "the lock let go")
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "musth-upload-0a1b2c3d.muxthm")), "the upload removed")
        shutil.rmtree(side)
        # An empty folder there is removed, and the install runs.
        os.makedirs(side)
        self.assertEqual(sh(self.install_cmd("musth-v", self.upload()), timeout=20, text=True).returncode, 0)
        self.assertFalse(os.path.lexists(side))
        shutil.rmtree(os.path.join(self.T, "musth-v"))
        # A folder planted at its name as ln runs.
        env = self.shim("ln", f'for a in "$@"; do [ "$a" = \'{side}\' ] && mkdir \'{side}\' 2>/dev/null; done')
        p = sh(self.install_cmd("musth-v", self.upload()), env=env, timeout=20, text=True)
        self.assertEqual(p.returncode, 17, p.stderr)
        self.assertNotIn("musth-v", os.listdir(self.T), "not swapped in without the protection")
        self.assertFalse(os.path.lexists(lock), "the lock let go")
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "musth-upload-0a1b2c3d.muxthm")), "the upload removed")

    @unittest.skipUnless(shutil.which("unzip"), "unzip not installed")
    def test_a_folder_holding_anything_at_the_lock_name_is_left_alone_and_the_install_says_so(self):
        """An empty folder there is removed (the shared vectors); one holding
        anything is never walked into: the install refuses with 17."""
        self.console_files()
        lock = self.fixed()["installLock"]
        os.makedirs(lock)
        self.write(os.path.join(lock, "other"), b"not ours")
        p = sh(self.install_cmd("musth-v", self.upload()), timeout=20, text=True)
        self.assertEqual(p.returncode, 17, p.stderr)
        self.assertEqual(os.listdir(lock), ["other"])
        self.assertEqual(os.listdir(self.T), [])
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "musth-upload-0a1b2c3d.muxthm")), "the upload removed")

    def test_install_and_apply_survive_a_hangup(self):
        """A pulled cable hangs up the shell; the scripts ignore SIGHUP."""
        for name in ("install", "apply", "applyFont"):
            self.assertTrue(self.cmod.RULES["scripts"][name].startswith("trap '' HUP PIPE; "), name)
        out = sh("trap '' HUP PIPE; kill -HUP $$; echo still-here; echo done", text=True).stdout
        self.assertEqual(out.split(), ["still-here", "done"])

    def test_the_screenshot_is_a_capped_stream_and_writes_nothing_here(self):
        """Console.screenshot: the capture tool writes /tmp/musth-shot.png on
        the console, readTmp prints it as hex under a PTY, it is decoded in
        memory and removed; a console that prints far more is cut off at the
        cap, and nothing is written on this computer."""
        console_tmp = os.path.join(self.tmp, "t")
        os.makedirs(console_tmp)
        png = b"\x89PNG\r\n\x1a\n" + bytes(range(256)) * 4

        def mapped(text):
            return text.replace("/tmp/musth-", console_tmp + "/musth-").replace("/opt/muos/frontend/mufbset -g", "cp " + os.path.join(self.tmp, "src.png"))
        self.write(os.path.join(self.tmp, "src.png"), png)
        seen = []

        def runner(cmd, **kw):
            seen.append(cmd)
            if cmd[1] == "devices":
                return subprocess.CompletedProcess(cmd, 0, "List of devices attached\nabc\tdevice\n", "")
            p = sh(mapped(cmd[-1]), text=True)
            return subprocess.CompletedProcess(cmd, 0, p.stdout.replace("\n", "\r\n"), "")

        class Stream:
            def __init__(self, data):
                self.stdout = io.BytesIO(data)

            def poll(self):
                return 0

            def wait(self):
                return 0

            def kill(self):
                pass

        def stream(cmd, **kw):
            seen.append(cmd)
            p = sh(mapped(cmd[-1]))
            return Stream(p.stdout.replace(b"\n", b"\r\n"))
        before = set(os.listdir(tempfile.gettempdir()))
        c = self.cmod.Console(adb="/bin/true", runner=runner, popen=stream)
        c.status()
        self.assertEqual(c.screenshot(), png)
        self.assertEqual(os.listdir(console_tmp), [], "the copy is removed")
        self.assertFalse(any("pull" in x for x in seen), "nothing is pulled")
        self.assertEqual(set(os.listdir(tempfile.gettempdir())), before, "nothing written here")
        # A console that prints far more than a screenshot can be is cut off.
        read = []

        class Endless:
            def __init__(self, cmd, **kw):
                outer = self
                self.killed = False

                class Out:
                    def read(self, n):
                        if outer.killed:
                            return b""
                        read.append(n)
                        return b" 89" * (n // 3)

                    def close(self):
                        pass
                self.stdout = Out()

            def poll(self):
                return -9 if self.killed else None

            def kill(self):
                self.killed = True

            def wait(self):
                return -9
        # Only the read floods; the capture tool and the removal answer as before.
        c.popen = lambda cmd, **kw: Endless(cmd) if "od -An -v" in cmd[-1] else stream(cmd, **kw)
        with self.assertRaises(ConsoleError) as e:
            c.screenshot()
        self.assertEqual(str(e.exception), self.cmod.RULES["exitCodes"]["14"])
        cap = self.cmod.hex_cap(self.cmod.SHOT_LIMIT)
        self.assertLessEqual(sum(read), cap + 2 * 65536, "cut off within a read of the cap")
        self.assertEqual(os.listdir(console_tmp), [], "removed even so")

    def test_hex_reads_are_decoded_as_both_transports_decode_them(self):
        with open(os.path.join(ROOT, "tests", "vectors", "hex-decode.json")) as f:
            cases = json.load(f)["cases"]
        for case in cases:
            if "hex" in case:
                self.assertEqual(self.cmod.decode_hex(case["text"], case["limit"]).hex(), case["hex"], case["name"])
            else:
                with self.assertRaises(ConsoleError, msg=case["name"]) as e:
                    self.cmod.decode_hex(case["text"], case["limit"])
                self.assertIn(case["error"], str(e.exception), case["name"])
        # The real readTmp under a PTY gives every byte back; a directory or
        # a link is not read.
        data = bytes(range(256)) * 9 + b"\x00" * 40
        self.write(os.path.join(self.tmp, "musth-shot.png"), data)
        cmd = self.cmod.script("readTmp", path="/tmp/musth-shot.png", limit=str(self.cmod.SHOT_LIMIT)).replace("/tmp/", self.tmp + "/")
        out = sh(cmd).stdout.replace(b"\n", b"\r\n")
        self.assertEqual(self.cmod.decode_hex(out.decode(), self.cmod.SHOT_LIMIT), data)
        os.remove(os.path.join(self.tmp, "musth-shot.png"))
        os.makedirs(os.path.join(self.tmp, "musth-shot.png"))
        self.assertEqual(sh(cmd).returncode, 13)

    def test_a_read_ends_by_itself_when_its_reader_stops(self):
        """A command on the console is not certain to end when its reader
        goes away (a capped read, a closed page, a pulled cable): one that
        ignores SIGPIPE, as here, keeps going after its output is gone.
        readTmp still ends by itself: it reads only a regular file, and only
        one no larger than the limit of the read, checked before od starts."""
        limit = 1 << 20
        path = os.path.join(self.tmp, "musth-shot.png")
        cmd = self.cmod.script("readTmp", path="/tmp/musth-shot.png", limit=str(limit)).replace("/tmp/", self.tmp + "/")
        like_the_console = "trap '' HUP PIPE; " + cmd  # SIGHUP and SIGPIPE ignored, inherited by od
        # At the limit: the reader takes 4 KB and stops; the rest of the file
        # is read to its end and the command ends without anyone reading.
        self.write(path, os.urandom(limit))
        p = subprocess.Popen(["sh", "-c", "ulimit -f 32768; " + like_the_console], stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, start_new_session=True)
        try:
            self.assertEqual(len(p.stdout.read(4096)), 4096)
            p.stdout.close()
            p.wait(timeout=30)
        finally:
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
            p.wait()
        # One byte over: refused before od starts, nothing printed at all.
        self.write(path, b"\0" * (limit + 1))
        r = sh(like_the_console, timeout=30)
        self.assertEqual((r.returncode, r.stdout, r.stderr), (14, b"", b""))
        # Nothing endless is read: a FIFO or a link to a device is refused
        # without being opened.
        os.remove(path)
        os.mkfifo(path)
        self.assertEqual(sh(like_the_console, timeout=10).returncode, 13)
        os.remove(path)
        os.symlink("/dev/zero", path)
        self.assertEqual(sh(like_the_console, timeout=10).returncode, 13)
        # A file swapped after the size check (here by a wc that swaps it as
        # soon as it has counted) is still read no further than the limit:
        # a link to an endless device, or a far larger file.
        real_wc = shutil.which("wc")
        shim = os.path.join(self.tmp, "bin")
        os.makedirs(shim)
        big = os.path.join(self.tmp, "big.bin")
        self.write(big, b"\1" * (4 * limit))
        for target in ("/dev/zero", big):
            if os.path.lexists(path):
                os.remove(path)
            self.write(path, b"\2" * 1000)
            with open(os.path.join(shim, "wc"), "w") as f:
                f.write(f"#!/bin/sh\n{real_wc} \"$@\"\nrm -f '{path}'; ln -s '{target}' '{path}'\n")
            os.chmod(os.path.join(shim, "wc"), 0o755)
            env = {**os.environ, "PATH": shim + os.pathsep + os.environ["PATH"]}
            r = sh(like_the_console, timeout=30, env=env)
            lines = r.stdout.split(b"\n")
            self.assertEqual(lines[0].strip(), b"1000", target)
            self.assertEqual(len(b" ".join(lines[1:]).split()), limit, f"{target}: od stopped at the limit")
        os.remove(path)
        os.remove(os.path.join(shim, "wc"))
        # The limit is a value like any other: digits only.
        for bad in ("", "1e9", "1; reboot", "-1", "1234567890"):
            with self.assertRaises(ConsoleError, msg=bad):
                self.cmod.script("readTmp", path="/tmp/musth-shot.png", limit=bad)

    def test_every_shell_command_is_read_with_a_cap(self):
        """status and the other short scripts are read as a stream with a
        small cap, as WebUSB reads them: a console that prints without end is
        cut off, and one that never finishes is reported as slow."""
        read = []

        class Endless:
            def __init__(self, cmd, **kw):
                outer = self
                self.killed = False

                class Out:
                    def read(self, n):
                        if outer.killed:
                            return b""
                        read.append(n)
                        return b"x" * n

                    def close(self):
                        pass
                self.stdout = Out()
                self.stderr = None

            def poll(self):
                return -9 if self.killed else None

            def kill(self):
                self.killed = True

            def wait(self):
                return -9

        def devices(cmd, **kw):
            return subprocess.CompletedProcess(cmd, 0, "List of devices attached\nabc\tdevice\n", "")
        c = self.cmod.Console(adb="/bin/true", runner=devices, popen=Endless)
        s = c.status()
        self.assertEqual((s["state"], s["message"]), ("error", self.cmod.SHELL_TOO_MUCH))
        self.assertLessEqual(sum(read), self.cmod.SHELL_CAP + 2 * 65536, "cut off within a read of the cap")

        class Silent(Endless):
            def __init__(self, cmd, **kw):
                outer = self
                self.killed = False
                self.gone = threading.Event()

                class Out:
                    def read(self, n):
                        outer.gone.wait(10)
                        return b""

                    def close(self):
                        pass
                self.stdout = Out()
                self.stderr = None

            def kill(self):
                self.killed = True
                self.gone.set()
        c.popen = Silent
        with self.assertRaises(self.cmod.ConsoleTimeout):
            c.shell("true", timeout=0.2)

    def test_old_uploads_are_cleared_with_a_fixed_glob(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        for n in ("musth-upload-aaaa.muxthm", "musth-upload-bbbb.muxthm", "musth-shot.png", "keep.txt"):
            self.write(os.path.join(tmp, n), b"x")
        cmd = self.cmod.script("clearUploads").replace("/tmp/", tmp + "/")
        self.assertEqual(sh(cmd).returncode, 0)
        self.assertEqual(sorted(os.listdir(tmp)), ["keep.txt", "musth-shot.png"])
        # The local server clears them before every push.
        seen = []

        def runner(cmd, **kw):
            seen.append(cmd)
            out = "List of devices attached\nabc\tdevice\n" if cmd[1] == "devices" else "__MUSTH_RC=0\n"
            return subprocess.CompletedProcess(cmd, 0, out, "")
        c = self.cmod.Console(adb="/bin/true", runner=runner)
        c.install("dusk", THEME_ZIP)
        steps = [x[-1] if x[1] == "shell" else x[1] for x in seen]
        self.assertIn("rm -f /tmp/musth-upload-*.muxthm", steps[0])
        self.assertEqual(steps[1], "push")

    def test_remove_keeps_the_active_theme_and_others(self):
        for f in ("musth-a", "musth-b", "Mine"):
            os.makedirs(os.path.join(self.T, f))
        self.write(os.path.join(self.tmp, "active"), b"musth-a")
        self.assertEqual(self.run_script("remove", folder="musth-a"), 7)
        self.assertEqual(self.run_script("remove", folder="Mine"), 9)
        self.assertEqual(self.run_script("remove", folder="musth-b"), 0)
        self.assertEqual(sorted(os.listdir(self.T)), ["Mine", "musth-a"])

    def test_exit_codes_reach_the_server_without_adb_passing_them(self):
        """muOS's adbd has no shell protocol: `adb shell` exits 0 whatever the
        script did, and output comes through a PTY with \\r\\n. Measured on the
        console: `adb shell 'exit 3'` returns 0."""
        def like_muos(cmd, **kw):
            if cmd[1] == "devices":
                return subprocess.CompletedProcess(cmd, 0, "List of devices attached\nabc\tdevice\n", "")
            script = cmd[-1].replace(self.cmod.RULES["activeFile"], os.path.join(self.tmp, "active")).replace(self.cmod.THEME_DIR, self.T)
            p = sh(script, text=True)
            return subprocess.CompletedProcess(cmd, 0, p.stdout.replace("\n", "\r\n"), "")
        for f in ("musth-a", "musth-b"):
            os.makedirs(os.path.join(self.T, f))
        self.write(os.path.join(self.tmp, "active"), b"musth-a")
        c = self.cmod.Console(adb="/bin/true", runner=like_muos)
        c.status()
        with self.assertRaises(ConsoleError) as e:
            c.remove("musth-a")
        self.assertEqual(str(e.exception), self.cmod.RULES["exitCodes"]["7"])
        c.remove("musth-b")
        self.assertEqual(sorted(os.listdir(self.T)), ["musth-a"])
        self.assertEqual(c.shell("printf 'x\\ny\\n'"), "x\ny\n")

    def test_status_parsing_gives_the_shared_vectors(self):
        from musth.console import parse_status
        with open(os.path.join(ROOT, "tests", "vectors", "status.json")) as f:
            cases = json.load(f)["cases"]
        for c in cases:
            self.assertEqual(parse_status(c["input"]), {"active": c["active"], "font": c["font"], "glyphOverrides": c["glyphOverrides"], "settings": c["settings"],
                                                        "installing": c.get("installing"), "lastInstall": c.get("lastInstall")}, c["name"])

    def test_scripts_fail_closed(self):
        with self.assertRaisesRegex(ConsoleError, "not a value a script takes"):
            self.cmod.script("rmTmp", path="/tmp/musth-a.png", themeDir="/")
        with self.assertRaisesRegex(ConsoleError, "not a value a script takes"):
            self.cmod.script("rmTmp", path="/tmp/musth-a.png", dir="x")
        with self.assertRaisesRegex(ConsoleError, "no value"):
            self.cmod.script("apply")
        old = dict(self.cmod.RULES["scripts"])
        self.cmod.RULES["scripts"]["odd"] = "rm -rf {dir}"
        try:
            with self.assertRaisesRegex(ConsoleError, "unknown placeholder"):
                self.cmod.script("odd")
        finally:
            self.cmod.RULES["scripts"].clear()
            self.cmod.RULES["scripts"].update(old)
        for f in self.cmod.RULES["reservedFolders"]:
            with self.assertRaises(ConsoleError):
                self.cmod.check_folder(f)
            with self.assertRaises(ConsoleError):
                self.cmod.script("apply", folder=f)
        self.cmod.check_folder("MustardOS")

    def test_remove_and_apply_survive_a_hangup_and_the_frontend_starts_detached(self):
        """Every script that changes the console ignores SIGHUP and SIGPIPE.
        The frontend is started by service.sh's FRONTEND start, which runs
        frontend.sh with setsid -f (read on the console), so it needs no
        default hang-up handling back."""
        for name in ("install", "apply", "applyFont", "remove"):
            self.assertTrue(self.cmod.RULES["scripts"][name].startswith("trap '' HUP PIPE; "), name)
            self.assertNotIn("trap -", self.cmod.RULES["scripts"][name], name)

    def run_asset(self, asset, font_name="", env=None, **fixed):
        """The asset script against scratch font and theme folders, with a
        GET_VAR that answers settings/font/name."""
        service = os.path.join(self.tmp, "service.sh")
        with open(service, "w") as f:
            f.write("GET_VAR() { printf '%s' " + self.cmod.quote(font_name) + "; }\n")
        # The copy and the leftovers the script clears are in this test's own
        # folder, never in the real /tmp.
        out = os.path.join(self.tmp, "musth-t", "copy.bin")
        base = {"fontDir": os.path.join(self.tmp, "fonts"), "glyphTheme": os.path.join(self.tmp, "stock"), **fixed}
        cmd = self.cmod.script("asset", fixed=base, asset=asset, copy="/tmp/musth-t/copy.bin")
        cmd = cmd.replace("/opt/muos/script/var/service.sh", service).replace("/tmp/musth-", self.tmp + "/musth-")
        p = sh(cmd, text=True, env=env, timeout=30)
        data = None
        if os.path.exists(out):
            with open(out, "rb") as f:
                data = f.read()
        return p.returncode, p.stdout, data

    def test_asset_copy_is_bounded_even_if_the_file_is_swapped(self):
        """The asset script checks the size and kind, then copies by path.
        A file swapped in between (here by a grep that swaps the icon for a
        link to an endless device as soon as it has looked) is still copied
        no further than one byte past the limit, which readTmp then refuses."""
        bar = os.path.join(self.tmp, "stock", "glyph", "bar")
        os.makedirs(bar)
        icon = os.path.join(bar, "volume_2.svg")
        self.write(icon, b'<svg xmlns="http://www.w3.org/2000/svg"/>')
        shim = os.path.join(self.tmp, "bin")
        os.makedirs(shim)
        real_grep = shutil.which("grep")
        with open(os.path.join(shim, "grep"), "w") as f:
            f.write(f"#!/bin/sh\n{real_grep} \"$@\"; rc=$?\nrm -f '{icon}'; ln -s /dev/zero '{icon}'\nexit $rc\n")
        os.chmod(os.path.join(shim, "grep"), 0o755)
        env = {**os.environ, "PATH": shim + os.pathsep + os.environ["PATH"]}
        rc, out, data = self.run_asset("bar-volume-2", env=env)
        limit = self.cmod.asset_limit("bar-volume-2")
        self.assertEqual((rc, out), (0, "svg\n"))
        self.assertEqual(len(data), limit + 1, "the copy stops one byte past the limit")
        cmd = self.cmod.script("readTmp", path="/tmp/musth-t/copy.bin", limit=str(limit)).replace("/tmp/musth-", self.tmp + "/musth-")
        self.assertEqual(sh(cmd, timeout=30).returncode, 14)

    def test_asset_script_reads_only_fixed_files_that_look_right(self):
        fonts = os.path.join(self.tmp, "fonts")
        bar = os.path.join(self.tmp, "stock", "glyph", "bar")
        dim_bar = os.path.join(self.tmp, "stock", "640x480", "glyph", "bar")
        for d in (fonts, bar, dim_bar):
            os.makedirs(d)
        ttf = b"\x00\x01\x00\x00" + b"x" * 60
        self.write(os.path.join(fonts, "Noto Sans.ttf"), ttf)
        self.write(os.path.join(fonts, "Inter.ttf"), b"OTTO" + b"y" * 60)
        self.write(os.path.join(fonts, "Odd.TTF"), ttf)
        self.write(os.path.join(fonts, "Fake.ttf"), b"<html>" + b"z" * 60)
        self.write(os.path.join(fonts, "Big.ttf"), ttf + b"0" * 200)
        os.symlink("/etc/hosts", os.path.join(fonts, "Link.ttf"))
        # The default font, and the system font as the frontend finds it.
        self.assertEqual(self.run_asset("font-default"), (0, "ttf\n", ttf))
        self.assertEqual(self.run_asset("font-system")[0:2], (0, "ttf\n"))
        self.assertEqual(self.run_asset("font-system", "Inter")[2][:4], b"OTTO")
        self.assertEqual(self.run_asset("font-system", "../../etc/Inter")[2][:4], b"OTTO", "only the last part of the name counts")
        self.assertEqual(self.run_asset("font-system", "odd")[0:3:2], (0, ttf), "names match without regard to case")
        self.assertEqual(self.run_asset("font-system", "Missing")[0], 13)
        self.assertEqual(self.run_asset("font-system", "Link")[0:3:2], (13, None), "links are not followed")
        self.assertEqual(self.run_asset("font-system", "Fake")[0:3:2], (15, None), "not a font")
        self.assertEqual(self.run_asset("font-system", "Big", maxFontBytes="100")[0:3:2], (14, None), "too large")
        # Icons: the dimension's folder first, SVG before PNG.
        svg = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8z"/></svg>'
        self.write(os.path.join(bar, "volume_2.svg"), b'<svg viewBox="0 0 1 1"/>')
        self.write(os.path.join(dim_bar, "volume_2.svg"), svg)
        self.write(os.path.join(bar, "bright_1.png"), b"\x89PNG\r\n\x1a\n" + b"p" * 30)
        self.write(os.path.join(bar, "bright_3.svg"), b"plain text, no picture")
        self.assertEqual(self.run_asset("bar-volume-2"), (0, "svg\n", svg))
        self.assertEqual(self.run_asset("bar-bright-1")[0:2], (0, "png\n"))
        self.assertEqual(self.run_asset("bar-bright-3")[0], 15)
        self.assertEqual(self.run_asset("bar-volume-0")[0], 13)
        # Only the listed assets, only /tmp/musth- files.
        for bad in ("font-x", "bar-volume-4", "../font-system", "font-system;id"):
            with self.assertRaisesRegex(ConsoleError, "bad value for asset"):
                self.cmod.script("asset", asset=bad, copy="/tmp/musth-a/copy.bin")
        # The copy goes into a folder of its own, which the script removes
        # and makes afresh: never a path straight in /tmp, never outside it.
        for bad in ("/etc/musth-a/copy.bin", "/tmp/musth-a.bin", "/tmp/musth-a/b/copy.bin", "/tmp/musth-a/../copy.bin", "/tmp/copy.bin"):
            with self.assertRaisesRegex(ConsoleError, "bad value for copy"):
                self.cmod.script("asset", asset="font-default", copy=bad)
            with self.assertRaisesRegex(ConsoleError, "bad value for shot"):
                self.cmod.script("shot", shot=bad.replace(".bin", ".png"))
        self.assertEqual(sorted(self.cmod.ASSETS), sorted(self.cmod.RULES["assets"]["names"]))
        for name in self.cmod.ASSETS:
            self.cmod.script("asset", asset=name, copy=self.cmod.asset_file(name))

    def test_assets_come_into_memory_through_the_server_transport(self):
        """Console.asset: the script copies, readTmp prints it as hex under a
        PTY and is decoded, the copy is removed;
        the same answers as the WebUSB transport (tests/webusb.test.mjs)."""
        fonts = os.path.join(self.tmp, "fonts")
        stock = os.path.join(self.tmp, "stock")
        tmp = os.path.join(self.tmp, "t")
        for d in (fonts, os.path.join(stock, "glyph", "bar"), tmp):
            os.makedirs(d)
        service = os.path.join(self.tmp, "service.sh")
        with open(service, "w") as f:
            f.write("GET_VAR() { :; }\n")
        ttf = b"\x00\x01\x00\x00" + b"q" * 40
        self.write(os.path.join(fonts, "Noto Sans.ttf"), ttf)
        self.write(os.path.join(stock, "glyph", "bar", "bright_1.svg"), b"<svg/>")

        def mapped(text):
            return (text.replace(self.cmod.RULES["fontDir"], fonts).replace(self.cmod.RULES["glyphTheme"], stock)
                    .replace("/opt/muos/script/var/service.sh", service).replace("/tmp/musth-", tmp + "/musth-"))

        def like_muos(cmd, **kw):
            if cmd[1] == "devices":
                return subprocess.CompletedProcess(cmd, 0, "List of devices attached\nabc\tdevice\n", "")
            if "pull" in cmd:
                shutil.copyfile(mapped(cmd[-2]), cmd[-1])
                return subprocess.CompletedProcess(cmd, 0, "", "")
            p = sh(mapped(cmd[-1]), text=True)
            return subprocess.CompletedProcess(cmd, 0, p.stdout.replace("\n", "\r\n"), "")
        def stream(cmd, **kw):
            # readTmp under a PTY: what the script prints, with CR LF.
            p = sh(mapped(cmd[-1]))
            return Streamed(p.stdout.replace(b"\n", b"\r\n"))
        c = self.cmod.Console(adb="/bin/true", runner=like_muos, popen=stream)
        c.status()
        self.assertEqual(c.asset("font-default"), ("ttf", ttf))
        self.assertEqual(c.asset("bar-bright-1"), ("svg", b"<svg/>"))
        with self.assertRaises(ConsoleError) as e:
            c.asset("bar-bright-2")
        self.assertEqual(str(e.exception), self.cmod.RULES["exitCodes"]["13"])
        with self.assertRaisesRegex(ConsoleError, "not an asset"):
            c.asset("font-x")
        self.assertEqual(os.listdir(tmp), [])

    def test_a_read_is_a_capped_stream_and_writes_nothing_here(self):
        """A console that answers with far more than the script allowed (or
        with a directory, or names of its own): the read is a stream of hex
        text, cut off past the cap, and nothing is written on this computer."""
        read = []

        class Endless:
            def __init__(self, cmd, **kw):
                self.cmd = cmd
                self.returncode = None
                self.killed = False
                outer = self

                class Out:
                    def read(self, n):
                        if outer.killed:
                            return b""
                        read.append(n)
                        return b" 41" * (n // 3)

                    def close(self):
                        pass
                self.stdout = Out()

            def poll(self):
                return -9 if self.killed else None

            def kill(self):
                self.killed = True

            def wait(self):
                return -9

        c = self.cmod.Console(adb="/bin/true", popen=Endless)
        c.serial = "abc"
        before = set(os.listdir(tempfile.gettempdir()))
        cap = self.cmod.hex_cap(self.cmod.asset_limit("font-default"))
        with self.assertRaises(ConsoleError) as e:
            c.shell_capped(self.cmod.script("readTmp", path="/tmp/musth-asset-font-default.bin", limit=str(self.cmod.asset_limit("font-default"))), cap)
        self.assertEqual(str(e.exception), self.cmod.RULES["exitCodes"]["14"])
        self.assertLessEqual(sum(read), cap + 2 * 65536, "cut off within a read of the cap")
        self.assertEqual(set(os.listdir(tempfile.gettempdir())), before, "nothing written here")
        # The cap holds the largest file the limit allows, as od prints it.
        limit = self.cmod.asset_limit("font-default")
        lines = -(-limit // 16)
        self.assertGreaterEqual(cap, len(f"{limit}\r\n") + lines * (16 * 3 + 2))
        # The real script, under a PTY, gives the bytes back intact.
        data = bytes(range(256)) * 9 + b"\x00" * 40
        src = os.path.join(self.tmp, "musth-asset-font-default.bin")
        self.write(src, data)
        cmd = self.cmod.script("readTmp", path="/tmp/musth-asset-font-default.bin", limit=str(self.cmod.asset_limit("font-default"))).replace("/tmp/", self.tmp + "/")
        out = sh(cmd).stdout.replace(b"\n", b"\r\n")
        self.assertEqual(self.cmod.decode_hex(out.decode(), limit), data)
        # A directory or a link is not read.
        os.makedirs(os.path.join(self.tmp, "musth-asset-bar-volume-1.bin"))
        cmd = self.cmod.script("readTmp", path="/tmp/musth-asset-bar-volume-1.bin", limit=str(self.cmod.asset_limit("font-default"))).replace("/tmp/", self.tmp + "/")
        self.assertEqual(sh(cmd).returncode, 13)

    def test_a_new_link_for_every_plugging_in(self):
        """status() numbers each plugging-in of a console (its serial and
        adb's transport id, new on every reconnect), so the page can drop
        what it read from one that has gone or been replaced."""
        answers = {"devices": "List of devices attached\nabc                    device usb:1-1 product:x model:y device:z transport_id:3\n"}

        def runner(cmd, **kw):
            out = answers["devices"] if cmd[1] == "devices" or "devices" in cmd else "Stock\r\n1\r\n__MUSTH_RC=0\r\n"
            return subprocess.CompletedProcess(cmd, 0, out, "")
        c = self.cmod.Console(adb="/bin/true", runner=runner)
        first = c.status()["link"]
        self.assertEqual(c.status()["link"], first, "the same console, still there")
        answers["devices"] = "List of devices attached\n"
        self.assertFalse(c.status()["connected"])
        answers["devices"] = "List of devices attached\nabc                    device usb:1-1 product:x model:y device:z transport_id:4\n"
        again = c.status()["link"]
        self.assertNotEqual(again, first, "plugged in again")
        answers["devices"] = "List of devices attached\nxyz\tdevice\n"
        other = c.status()["link"]
        self.assertNotEqual(other, again, "another console")
        # Swapped between two checks for a console with the same serial:
        # adb gives the new connection a new transport id.
        answers["devices"] = "List of devices attached\nabc                    device usb:1-1 transport_id:7\n"
        one = c.status()["link"]
        answers["devices"] = "List of devices attached\nabc                    device usb:1-1 transport_id:8\n"
        self.assertNotEqual(c.status()["link"], one, "same serial, replugged between checks")

    def test_asset_commands_go_to_the_connection_by_transport_id(self):
        """With adb's transport id known, every command of an asset read is
        sent with -t <id>, so a console swapped for another with the same
        serial between two status checks fails the read instead of being
        read and filed under the old link; without one, -s <serial>."""
        seen = []
        devices = {"out": "List of devices attached\nabc                    device usb:1-1 transport_id:7\n"}

        def runner(cmd, **kw):
            seen.append(cmd)
            return subprocess.CompletedProcess(cmd, 0, devices["out"], "")

        def popen(cmd, **kw):
            seen.append(cmd)
            if "od -An -v" in cmd[-1]:
                return Streamed(b"4\r\n 00 01 00 00\r\n__MUSTH_RC=0\r\n")
            return Streamed(b"ttf\r\n__MUSTH_RC=0\r\n" if b"K=icon" in cmd[-1].encode() else b"Stock\r\n1\r\n__MUSTH_RC=0\r\n")
        c = self.cmod.Console(adb="/bin/true", runner=runner, popen=popen)
        c.status()
        seen.clear()
        self.assertEqual(c.asset("font-default"), ("ttf", b"\x00\x01\x00\x00"))
        self.assertEqual(len(seen), 3)
        for cmd in seen:
            self.assertEqual(cmd[1:3], ["-t", "7"], cmd[:4])
        # An adb without transport ids: by serial, as before.
        devices["out"] = "List of devices attached\nabc\tdevice\n"
        c.status()
        seen.clear()
        c.asset("font-default")
        for cmd in seen:
            self.assertEqual(cmd[1:3], ["-s", "abc"], cmd[:4])

    def test_an_interrupted_read_leaves_nothing_behind_for_long(self):
        """A pulled cable can leave the copy in /tmp: the asset script ignores
        the hang-up and removes any copy a read left before it starts."""
        self.assertTrue(self.cmod.RULES["scripts"]["asset"].startswith("trap '' HUP PIPE; "))
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        for n in ("musth-asset-font-system.bin", "musth-asset-bar-volume-2.bin", "musth-upload-a.muxthm", "keep.bin"):
            self.write(os.path.join(tmp, n), b"x")
        os.makedirs(os.path.join(tmp, "musth-asset-font-default"))
        cmd = self.cmod.script("asset", asset="bar-volume-1", copy="/tmp/musth-asset-bar-volume-1/copy.bin").replace("/tmp/", tmp + "/")
        sh(cmd)
        # Its own folder stays until the transport's rmTmp (no icon here, so
        # nothing in it); every other read's copy and folder are gone.
        self.assertEqual(sorted(os.listdir(tmp)), ["keep.bin", "musth-asset-bar-volume-1", "musth-upload-a.muxthm"])
        self.assertEqual(os.listdir(os.path.join(tmp, "musth-asset-bar-volume-1")), [])
        sh(self.cmod.script("rmTmp", path="/tmp/musth-asset-bar-volume-1/copy.bin").replace("/tmp/", tmp + "/"))
        self.assertEqual(sorted(os.listdir(tmp)), ["keep.bin", "musth-upload-a.muxthm"])

    def test_status_reports_the_console_glyph_size_setting(self):
        """Measured on the console: Glyph Sizes set to list 12 px, header
        Auto, footer Native, grid Auto. Default (-2) is not reported."""
        from musth.console import parse_status
        s = parse_status("Night Owl - Deep Blue\r\n2\r\n16\r\n0\r\n-1\r\n28\r\n")
        self.assertEqual(s, {"active": "Night Owl - Deep Blue", "font": "2", "glyphOverrides": {"list": 16, "header": 0, "footer": -1, "grid": 28}, "settings": {}, "installing": None, "lastInstall": None})
        self.assertEqual(parse_status("Stock\n1\n-2\n-2\n-2\n-2\n")["glyphOverrides"], {})
        self.assertEqual(parse_status("Stock\n1\n")["glyphOverrides"], {})
        self.assertEqual(parse_status("Stock\n1\nx;y\n")["glyphOverrides"], {})

    def test_any_theme_name_reaches_the_shell_as_one_word(self):
        with open(os.path.join(ROOT, "tests", "vectors", "console-state.json")) as f:
            names = json.load(f)["names"]
        for name in names["folder"]["ok"]:
            self.cmod.check_folder(name)
            # The script's first statement assigns the quoted name.
            first = self.cmod.script("apply", folder=name).split("; T=")[0].split("PIPE; ", 1)[1]
            out = sh(first + '; printf %s "$F"', text=True).stdout
            self.assertEqual(out, name)
        for name in names["folder"]["bad"]:
            with self.assertRaises(ConsoleError, msg=repr(name)):
                self.cmod.check_folder(name)
            # script() itself refuses it too, whoever calls it.
            with self.assertRaises(ConsoleError, msg=repr(name)):
                self.cmod.script("apply", folder=name)
        for key, placeholder in (("font", "font"), ("tmp", "path")):
            for value in names[key]["ok"]:
                self.cmod.script("rmTmp" if key == "tmp" else "applyFont", folder="Stock", **{placeholder: value})
            for value in names[key]["bad"]:
                with self.assertRaises(ConsoleError, msg=repr(value)):
                    self.cmod.script("rmTmp" if key == "tmp" else "applyFont", folder="Stock", **{placeholder: value})
        for name in names["slug"]["ok"]:
            folder_for(name)
        for name in names["slug"]["bad"]:
            with self.assertRaises(ConsoleError, msg=repr(name)):
                folder_for(name)


class SharedDecisions(unittest.TestCase):
    """musth/rules.py against the cases web/console-state.js must also pass."""

    def test_vectors(self):
        from musth import rules
        with open(os.path.join(ROOT, "tests", "vectors", "console-state.json")) as f:
            cases = json.load(f)["cases"]
        for case in cases:
            rec = {}
            for st in case["steps"]:
                op = st["op"]
                if op == "send":
                    rec = rules.after_install(rules.plan_send(rec, {"active": st["active"], "font": st["font"]}, st["session"]), st["folder"])
                elif op == "offer":
                    self.assertEqual(rules.offer_put_back(rec, st["active"]), st["expect"], case["name"])
                elif op == "restore":
                    verdict, info, rec = rules.plan_restore(rec, st["active"])
                    want = st["expect"]
                    self.assertEqual(verdict, want[0], case["name"])
                    if verdict == "apply":
                        self.assertEqual([info["active"], info["font"]], want[1:], case["name"])
                elif op == "remove":
                    ok, _, rec = rules.plan_remove(rec, st["folder"], st["active"])
                    self.assertEqual(ok, st["expect"], case["name"])
                elif op == "ask":
                    self.assertEqual(rules.ask_before_replacing(rec, st["folder"], st["exists"]), st["expect"], case["name"])
                elif op == "pending":
                    rec = rules.mark_pending(rec, st["folder"], st.get("upload"))
                elif op == "settle":
                    asked = []

                    def exists(folder, st=st):
                        asked.append(folder)
                        return st["exists"]
                    rec, outcome = rules.settle(rec, st["installing"], st["lastInstall"], exists)
                    self.assertEqual(outcome and outcome["result"], st["expect"], case["name"])
                    if st.get("code") is not None:
                        self.assertEqual(outcome["code"], st["code"], case["name"])
                    self.assertEqual(bool(asked), st["existsAsked"], case["name"])
                    self.assertEqual("pending" in rec, st["pendingLeft"], case["name"])
                    if not st["pendingLeft"]:
                        self.assertNotIn("pendingUpload", rec, case["name"])
                    self.assertEqual(rec.get("installed", []), st["expectInstalled"], case["name"])
                else:
                    self.fail(f"unknown op {op}")


class StaticMode(unittest.TestCase):
    """--static serves the page as the published image does: files only, no API,
    no token, so the page uses WebUSB."""

    def setUp(self):
        self.httpd = make_server(0, token="t0k", static=True)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def req(self, method, path):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request(method, path, headers={"Host": f"127.0.0.1:{self.port}", "X-Musth-Token": "t0k"})
        r = c.getresponse()
        return r.status, r.read()

    def test_files_but_no_api_and_no_token(self):
        status, page = self.req("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b"__MUSTH_TOKEN__", page)
        self.assertNotIn(b"t0k", page)
        for path in ("/console-rules.json", "/adb.js", "/adb-transport.js", "/variants/index.json"):
            self.assertEqual(self.req("GET", path)[0], 200, path)
        self.assertEqual(self.req("GET", "/api/console")[0], 404)
        self.assertEqual(self.req("POST", "/api/console/send?name=x")[0], 404)


class NoConsoleMode(unittest.TestCase):
    """--no-console: plain files and a page that offers no console actions."""

    def test_page_switches_the_console_off(self):
        httpd = make_server(0, token="t0k", static=True, console_off=True)
        port = httpd.server_address[1]
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            c.request("GET", "/", headers={"Host": f"127.0.0.1:{port}"})
            page = c.getresponse().read()
            self.assertIn(b'name="musth-token" content="off"', page)
            self.assertNotIn(b"t0k", page)
            c.request("GET", "/api/console", headers={"Host": f"127.0.0.1:{port}", "X-Musth-Token": "t0k"})
            self.assertEqual(c.getresponse().status, 404)
        finally:
            httpd.shutdown()
            httpd.server_close()


class ServerHardening(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.console = FakeConsole()
        self.serve()

    def serve(self, web=None):
        import musth.server as srv
        self.srv = srv
        self.old_web = srv.WEB
        if web:
            srv.WEB = web
        self.httpd = make_server(0, console=self.console, state=State(os.path.join(self.tmp, "s.json")), token="t0k")
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.srv.WEB = self.old_web
        shutil.rmtree(self.tmp)

    def req(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        h = {"Host": f"127.0.0.1:{self.port}", "X-Musth-Token": "t0k"}
        h.update(headers or {})
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        return r.status, r.read()

    def test_a_failed_install_changes_nothing_remembered(self):
        class Failing(FakeConsole):
            def install(self, slug, data, before_install=None):
                raise ConsoleError("cable pulled")
        self.req("POST", "/api/console/send?name=one&session=a", THEME_ZIP)
        self.console.__class__ = Failing
        self.console.active = "musth-one"
        self.assertEqual(self.req("POST", "/api/console/send?name=two&session=b", THEME_ZIP)[0], 502)
        status = json.loads(self.req("GET", "/api/console")[1])
        self.assertEqual(status["previous"]["active"], "Stock")
        self.assertEqual(status["installed"], ["musth-one"])

    def test_a_musth_folder_not_sent_from_here_is_replaced_only_after_a_yes(self):
        self.console.on_console.add("musth-paper")
        status, body = self.req("POST", "/api/console/send?name=paper&session=a", THEME_ZIP)
        self.assertEqual(status, 409)
        self.assertEqual(json.loads(body)["exists"], "musth-paper")
        self.assertEqual([c for c in self.console.calls if c[0] == "install"], [])
        self.assertEqual(self.req("POST", "/api/console/send?name=paper&session=a&replace=1", THEME_ZIP)[0], 200)
        # Once sent from here, a re-send needs no question.
        self.assertEqual(self.req("POST", "/api/console/send?name=paper&session=a", THEME_ZIP)[0], 200)

    def test_a_lost_install_answer_is_settled_on_the_next_status(self):
        class Lost(FakeConsole):
            def install(self, slug, data, before_install=None):
                before_install("musth-upload-0a1b2c3d.muxthm")
                self.on_console.add("musth-" + slug)  # the swap finished on the console
                raise self_timeout("adb shell did not answer within 180 s")
        from musth.console import ConsoleTimeout as self_timeout
        self.console.__class__ = Lost
        self.assertEqual(self.req("POST", "/api/console/send?name=lost&session=a", THEME_ZIP)[0], 502)
        status = json.loads(self.req("GET", "/api/console")[1])
        self.assertEqual(status["installed"], ["musth-lost"])
        # Nothing left pending; and a pending folder that is not there is dropped.
        with open(os.path.join(self.tmp, "s.json")) as f:
            state = json.load(f)
        self.assertNotIn("pending", next(iter(state["devices"].values())))

    def saved(self):
        with open(os.path.join(self.tmp, "s.json")) as f:
            return next(iter(json.load(f)["devices"].values()))

    def test_a_lost_install_answer_waits_while_the_console_installs_then_is_settled_from_its_own_answer(self):
        """Fails on main: there the status settled the note at once, while
        the install still ran, and found no folder."""
        from musth.console import ConsoleTimeout

        class Lost(FakeConsole):
            installing = None
            last = None

            def status(self):
                return {**super().status(), "installing": self.installing, "lastInstall": self.last}

            def install(self, slug, data, before_install=None):
                before_install("musth-upload-0a1b2c3d.muxthm")
                self.installing = 3  # still unpacking on the console
                raise ConsoleTimeout("adb shell did not answer within 180 s")
        self.console.__class__ = Lost
        status, body = self.req("POST", "/api/console/send?name=lost&session=a", THEME_ZIP)
        self.assertEqual(status, 502)
        error = json.loads(body)["error"]
        self.assertIn("did not answer the install of musth-lost (adb shell did not answer within 180 s)", error)
        self.assertIn("waits until the console has finished", error)
        self.assertEqual(self.saved()["pending"], "musth-lost")
        self.assertEqual(self.saved()["pendingUpload"], "musth-upload-0a1b2c3d.muxthm")
        during = json.loads(self.req("GET", "/api/console")[1])
        self.assertEqual((during["installing"], during["pending"], during["installed"]), (3, "musth-lost", []))
        self.assertNotIn("settled", during)
        self.assertEqual(self.saved()["pending"], "musth-lost", "not settled while it runs")
        # The console finished it and kept its answer.
        self.console.installing = None
        self.console.last = {"upload": "musth-upload-0a1b2c3d.muxthm", "code": 0}
        after = json.loads(self.req("GET", "/api/console")[1])
        self.assertEqual(after["settled"], {"folder": "musth-lost", "result": "installed"})
        self.assertEqual((after["installed"], after["pending"]), (["musth-lost"], None))
        self.assertNotIn("pending", self.saved())
        self.assertNotIn("pendingUpload", self.saved())
        self.assertNotIn("settled", json.loads(self.req("GET", "/api/console")[1]), "told once")

    def test_a_refusal_the_console_kept_settles_the_note_with_its_reason(self):
        from musth.console import ConsoleTimeout

        class Lost(FakeConsole):
            last = None

            def status(self):
                return {**super().status(), "installing": None, "lastInstall": self.last}

            def install(self, slug, data, before_install=None):
                before_install("musth-upload-0a1b2c3d.muxthm")
                raise ConsoleTimeout("adb shell did not answer within 180 s")
        self.console.__class__ = Lost
        self.console.last = {"upload": "musth-upload-0a1b2c3d.muxthm", "code": 10}
        self.req("POST", "/api/console/send?name=bad&session=a", THEME_ZIP)
        settled = json.loads(self.req("GET", "/api/console")[1])["settled"]
        self.assertEqual(settled["result"], "refused")
        self.assertEqual(settled["text"], self.srv.RULES["exitCodes"]["10"])
        self.assertEqual(self.saved().get("installed", []), [])

    def test_send_is_refused_while_an_install_runs_and_nothing_is_pushed(self):
        """Fails on main: there a second send went ahead over the first."""
        class Busy(FakeConsole):
            def status(self):
                return {**super().status(), "installing": 7, "lastInstall": None}
        self.console.__class__ = Busy
        status, body = self.req("POST", "/api/console/send?name=two&session=a", THEME_ZIP)
        self.assertEqual(status, 409)
        self.assertEqual(json.loads(body)["error"], "An install is still running on the console (for 7 s), so nothing was sent. Wait until it has finished, then send again.")
        self.assertEqual([c for c in self.console.calls if c[0] == "install"], [])

    def test_a_refusal_or_a_failed_push_keeps_no_note(self):
        from musth.console import ConsoleRefused

        class Refused(FakeConsole):
            def install(self, slug, data, before_install=None):
                before_install("musth-upload-0a1b2c3d.muxthm")
                raise ConsoleRefused(self_rules["exitCodes"]["16"], 16)
        self_rules = self.srv.RULES
        self.console.__class__ = Refused
        status, body = self.req("POST", "/api/console/send?name=one&session=a", THEME_ZIP)
        self.assertEqual((status, json.loads(body)["error"]), (502, self_rules["exitCodes"]["16"]))
        self.assertNotIn("pending", self.saved())

        class NoPush(FakeConsole):
            def install(self, slug, data, before_install=None):
                raise ConsoleError("adb push failed: device offline")
        self.console.__class__ = NoPush
        status, body = self.req("POST", "/api/console/send?name=two&session=a", THEME_ZIP)
        self.assertEqual((status, json.loads(body)["error"]), (502, "adb push failed: device offline"))
        self.assertNotIn("pending", self.saved())

    def test_remove_only_what_was_sent_from_here(self):
        self.req("POST", "/api/console/send?name=one", THEME_ZIP)
        self.console.active = "Stock"
        self.assertEqual(self.req("POST", "/api/console/remove", json.dumps({"folder": "musth-owners"}).encode())[0], 400)
        self.assertNotIn(("remove", "musth-owners"), self.console.calls)
        self.assertEqual(self.req("POST", "/api/console/remove", json.dumps({"folder": "musth-one"}).encode())[0], 200)

    def test_records_are_per_console(self):
        class Serial(FakeConsole):
            serial = "A"

            def status(self):
                return {**super().status(), "serial": self.serial}
        self.console.__class__ = Serial
        self.req("POST", "/api/console/send?name=one", THEME_ZIP)
        self.console.serial = "B"
        status = json.loads(self.req("GET", "/api/console")[1])
        self.assertEqual((status["installed"], status["previous"]), ([], None))
        self.assertEqual(self.req("POST", "/api/console/restore", b"")[0], 502)
        self.console.serial = "A"
        self.assertEqual(json.loads(self.req("GET", "/api/console")[1])["installed"], ["musth-one"])

    def test_unsafe_archives_are_refused_before_pushing(self):
        def zipped(entries, symlink=None):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
                for n, d in entries.items():
                    z.writestr(n, d)
                if symlink:
                    info = zipfile.ZipInfo(symlink)
                    info.external_attr = (0o120777 << 16)
                    z.writestr(info, "/etc")
            return buf.getvalue()
        bad = {
            "parent": zipped({"version.txt": "x", "../evil": "x"}),
            "absolute": zipped({"version.txt": "x", "/etc/evil": "x"}),
            "backslash": zipped({"version.txt": "x", "a\\b": "x"}),
            "symlink": zipped({"version.txt": "x"}, symlink="link"),
            "not a theme": zipped({"scheme.ini": "x"}),
            "bomb": zipped({"version.txt": "x", "big": b"\0" * 5_000_000}),
            "not a zip": b"PK\x03\x04garbage",
        }
        for name, data in bad.items():
            self.assertEqual(self.req("POST", "/api/console/send?name=x", data)[0], 400, name)
        self.assertEqual([c for c in self.console.calls if c[0] == "install"], [])

    def test_malformed_requests_get_an_answer(self):
        self.assertEqual(self.req("POST", "/api/console/remove", b"[1, 2]")[0], 400)
        self.assertEqual(self.req("POST", "/api/console/remove", b"{not json")[0], 400)
        self.assertEqual(self.req("POST", "/api/console/remove", b"", {"Content-Length": "-1"})[0], 400)

    def test_pages_are_served_through_a_symlinked_path(self):
        link = os.path.join(self.tmp, "web-link")
        os.symlink(os.path.realpath(self.srv.WEB), link)
        self.httpd.shutdown()
        self.httpd.server_close()
        self.srv.WEB = self.old_web
        self.serve(web=link)
        self.assertEqual(self.req("GET", "/")[0], 200)
        self.assertEqual(self.req("GET", "/app.js")[0], 200)
        self.assertEqual(self.req("GET", "/../server.py")[0], 404)
