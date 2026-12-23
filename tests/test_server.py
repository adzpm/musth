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
        return {"adb": True, "connected": True, "active": self.active, "font": "2"}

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

    def test_variants_listed(self):
        status, body = self.req("GET", "/api/variants", headers={"X-Musth-Token": "t0k"})
        self.assertEqual(status, 200)
        self.assertGreaterEqual(len(json.loads(body)), 5)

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


@unittest.skipUnless(shutil.which("node"), "node not installed")
class ArchiveCrossCheck(unittest.TestCase):
    """Python's own zip and INI readers accept what the exporter writes."""

    def test_variants_open_with_stdlib(self):
        vdir = os.path.join(ROOT, "variants")
        for name in sorted(os.listdir(vdir)):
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
