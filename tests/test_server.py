"""python3 -m unittest discover -s tests"""

import configparser
import http.client
import io
import json
import os
import shutil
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


class FakeConsole:
    def __init__(self):
        self.active = "Stock"
        self.calls = []

    def status(self):
        return {"state": "ok", "adb": True, "connected": True, "active": self.active, "font": "2"}

    def install(self, slug, data):
        self.calls.append(("install", slug, len(data)))
        return "musth-" + slug

    def apply(self, folder, font=None):
        self.calls.append(("apply", folder, font))
        self.active = folder

    def remove(self, folder):
        self.calls.append(("remove", folder))

    def screenshot(self):
        return b"\x89PNG fake"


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

    def test_variants_listed(self):
        status, body = self.req("GET", "/api/variants", headers={"X-Musth-Token": "t0k"})
        self.assertEqual(status, 200)
        self.assertGreaterEqual(len(json.loads(body)), 3)

    def test_send_then_restore(self):
        tok = {"X-Musth-Token": "t0k"}
        status, _ = self.req("POST", "/api/console/send?name=paper", b"PK\x03\x04rest", tok)
        self.assertEqual(status, 200)
        self.assertEqual(self.console.calls[:2], [("install", "paper", 8), ("apply", "musth-paper", None)])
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
        self.req("POST", "/api/console/send?name=one", b"PK\x03\x04", tok)
        # Sends in a row keep the theme from before the first one.
        self.req("POST", "/api/console/send?name=two", b"PK\x03\x04", tok)
        self.assertEqual(json.loads(self.req("GET", "/api/console", headers=tok)[1])["previous"]["active"], "Stock")
        # The owner then switches to a theme of his own (even one named musth-).
        self.console.active = "musth-mine"
        self.assertIsNone(json.loads(self.req("GET", "/api/console", headers=tok)[1])["previous"])
        status, _ = self.req("POST", "/api/console/restore", b"", tok)
        self.assertEqual(status, 502)
        self.assertEqual(self.console.active, "musth-mine")
        self.assertNotIn(("apply", "Stock", "2"), self.console.calls)
        # The next send records his theme, and restore puts exactly that back.
        self.req("POST", "/api/console/send?name=three", b"PK\x03\x04", tok)
        status, body = self.req("POST", "/api/console/restore", b"", tok)
        self.assertEqual((status, json.loads(body)["active"]), (200, "musth-mine"))
        self.assertEqual(self.console.calls[-1], ("apply", "musth-mine", "2"))
        # And then there is nothing left to restore.
        self.assertEqual(self.req("POST", "/api/console/restore", b"", tok)[0], 502)

    def test_a_new_page_does_not_chain_onto_an_older_one(self):
        """Sends from one page form a chain; a send from another page (a
        reload, or the owner's own session) puts back what is active now."""
        tok = {"X-Musth-Token": "t0k"}
        self.req("POST", "/api/console/send?name=one&session=a", b"PK\x03\x04", tok)
        self.req("POST", "/api/console/send?name=two&session=a", b"PK\x03\x04", tok)
        self.assertEqual(json.loads(self.req("GET", "/api/console", headers=tok)[1])["previous"]["active"], "Stock")
        self.req("POST", "/api/console/send?name=three&session=b", b"PK\x03\x04", tok)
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
        self.req("POST", "/api/console/send?name=x", b"PK\x03\x04", tok)
        self.req("POST", "/api/console/restore", b"", tok)
        self.assertEqual(self.console.calls[-1], ("apply", "musth-mine", "2"))

    def test_send_rejects_bad_names_and_non_zip(self):
        tok = {"X-Musth-Token": "t0k"}
        for name in ("../x", "A", "", "x/y", "-x"):
            self.assertEqual(self.req("POST", f"/api/console/send?name={name}", b"PK..", tok)[0], 400, name)
        self.assertEqual(self.req("POST", "/api/console/send?name=ok", b"notzip", tok)[0], 400)
        self.assertEqual(self.console.calls, [])


class ConsoleCommandTest(unittest.TestCase):
    """The shell commands only ever touch musth- theme folders."""

    def run_console(self):
        seen = []

        def runner(cmd, **kw):
            seen.append(cmd)
            out = "List of devices attached\nabc\tdevice\n" if cmd[1] == "devices" else ""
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
        self.assertIn('case "$D" in "/run/muos/storage/theme/musth-"?*) ;; *) exit 9', script)
        self.assertIn('D="/run/muos/storage/theme/musth-dusk"', script)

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
        for part in ("FRONTEND stop", 'SET_VAR config theme/active "musth-dusk"', "settings/advanced/font 1", "FRONTEND start launcher"):
            self.assertIn(part, script)
        with self.assertRaises(ConsoleError):
            c.apply('x"; rm -rf /; "')


def runner_with(devices_out, shell=None):
    def runner(cmd, **kw):
        if cmd[1] == "devices":
            if isinstance(devices_out, Exception):
                raise devices_out
            return subprocess.CompletedProcess(cmd, 0, devices_out, "")
        if shell:
            return shell(cmd, **kw)
        return subprocess.CompletedProcess(cmd, 0, "musth-x\n1\n", "")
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
            def install(self, slug, data):
                entered.set()
                gate.wait(10)
                return super().install(slug, data)

        self.serve(Blocking())
        self.assertEqual(self.get_status()[1]["active"], "Stock")

        def send():
            c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
            c.request("POST", "/api/console/send?name=x", body=b"PK..",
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
            with tempfile.TemporaryDirectory() as tmp:
                out = os.path.join(tmp, "t.muxthm")
                subprocess.run(["node", os.path.join(ROOT, "tools", "export.mjs"), os.path.join(vdir, name), out],
                               check=True, capture_output=True)
                with zipfile.ZipFile(out) as z:
                    self.assertIsNone(z.testzip())
                    for ini in [n for n in z.namelist() if n.endswith(".ini")]:
                        cp = configparser.ConfigParser(interpolation=None, strict=True)
                        cp.optionxform = str
                        cp.read_file(io.StringIO(z.read(ini).decode()))
                        self.assertTrue(cp.sections(), ini)


if __name__ == "__main__":
    unittest.main()
