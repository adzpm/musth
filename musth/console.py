"""Talk to a muOS 2606.0 console over adb.

Installing mirrors what the frontend does for a .muxthm (extract.sh unzips it
into the theme folder) and applying mirrors Theme Picker (muxtheme.c): write
config theme/active, set the font mode the same way, restart the frontend.
Theme Picker also runs script/mux/tweak.sh, which re-applies device settings
(hotkeys, brightness, USB gadget) and has nothing to do with the theme; it is
skipped because it can restart the USB gadget that adb is using.

Safety: this module only ever creates, replaces or removes theme folders whose
name starts with PREFIX, and only changes the two config values Theme Picker
changes.
"""

import os
import re
import shutil
import subprocess
import tempfile

PREFIX = "musth-"
THEME_DIR = "/run/muos/storage/theme"
UPLOAD = "/tmp/musth-upload.muxthm"
SHOT = "/tmp/musth-shot.png"
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,63}$")

# Sourcing service.sh gives FRONTEND, SET_VAR and GET_VAR, as the system
# scripts use them.
ENV = ". /opt/muos/script/var/service.sh"


class ConsoleError(Exception):
    pass


def find_adb():
    """adb from $MUSTH_ADB, then PATH, then the usual Android SDK places."""
    candidates = [os.environ.get("MUSTH_ADB"), shutil.which("adb")]
    for var in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
        if os.environ.get(var):
            candidates.append(os.path.join(os.environ[var], "platform-tools", "adb"))
    candidates.append(os.path.expanduser("~/Library/Android/sdk/platform-tools/adb"))
    candidates.append(os.path.expanduser("~/Android/Sdk/platform-tools/adb"))
    for c in candidates:
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    return None


def folder_for(slug):
    if not SLUG_RE.match(slug or ""):
        raise ConsoleError("theme name must be lower-case letters, digits and dashes")
    return PREFIX + slug


class ConsoleTimeout(ConsoleError):
    pass


class Console:
    def __init__(self, adb=None, runner=subprocess.run):
        self._adb_path = adb
        self.run = runner

    @property
    def adb(self):
        # Looked up again until found, so installing adb needs no restart.
        if not self._adb_path:
            self._adb_path = find_adb()
        return self._adb_path

    def _adb(self, *args, timeout=60, check=True):
        if not self.adb:
            raise ConsoleError("adb not found (install Android platform-tools or set MUSTH_ADB)")
        try:
            proc = self.run([self.adb, *args], capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise ConsoleTimeout(f"adb {args[0]} did not answer within {timeout} s")
        except OSError as e:
            raise ConsoleError(f"could not run adb: {e}")
        if check and proc.returncode != 0:
            raise ConsoleError((proc.stderr or proc.stdout or "adb failed").strip())
        return proc

    def devices(self):
        """(serial, state) pairs; state is 'device', 'unauthorized', 'offline', ..."""
        out = self._adb("devices", timeout=15).stdout
        pairs = []
        for ln in out.splitlines():
            parts = ln.split("\t")
            if len(parts) == 2 and not ln.startswith(("*", "List of")):
                pairs.append((parts[0].strip(), parts[1].strip()))
        return pairs

    def shell(self, script, timeout=60):
        proc = self._adb("shell", script, timeout=timeout, check=False)
        if proc.returncode != 0:
            raise ConsoleError((proc.stderr or proc.stdout or "command failed").strip())
        return proc.stdout

    def status(self):
        """What is going on with the console, as one of these states:
        no-adb, no-device, several, unauthorized, offline, slow, error, ok.
        A slow or failed call is reported as such, never as adb missing."""
        if not self.adb:
            return {"state": "no-adb", "adb": False, "connected": False}
        base = {"adb": True, "connected": False}
        try:
            devs = self.devices()
        except ConsoleTimeout as e:
            return {**base, "state": "slow", "message": str(e)}
        except ConsoleError as e:
            return {**base, "state": "error", "message": str(e)}
        ready = [d for d in devs if d[1] == "device"]
        if not devs:
            return {**base, "state": "no-device"}
        if len(ready) > 1:
            return {**base, "state": "several"}
        if not ready:
            return {**base, "state": devs[0][1] if devs[0][1] in ("unauthorized", "offline") else "error",
                    "message": f"device is {devs[0][1]}"}
        try:
            out = self.shell(
                f'{ENV}; printf "%s\\n%s\\n" "$(GET_VAR config theme/active)" '
                '"$(GET_VAR config settings/advanced/font)"',
                timeout=20,
            )
        except ConsoleTimeout as e:
            return {**base, "state": "slow", "message": str(e)}
        except ConsoleError as e:
            return {**base, "state": "error", "message": str(e)}
        lines = (out.splitlines() + ["", ""])[:2]
        return {**base, "state": "ok", "connected": True, "active": lines[0].strip(), "font": lines[1].strip()}

    def install(self, slug, archive_bytes):
        """Unpack the archive into THEME_DIR/musth-<slug>, replacing an older copy."""
        folder = folder_for(slug)
        with tempfile.NamedTemporaryFile(suffix=".muxthm", delete=False) as f:
            f.write(archive_bytes)
            local = f.name
        try:
            self._adb("push", local, UPLOAD, timeout=120)
        finally:
            os.unlink(local)
        dest = f"{THEME_DIR}/{folder}"
        # The rm is guarded twice: the folder name is checked above and the
        # shell re-checks the prefix before touching anything.
        self.shell(
            f'D="{dest}"; case "$D" in "{THEME_DIR}/{PREFIX}"?*) ;; *) exit 9 ;; esac; '
            f'rm -rf "$D" && mkdir -p "$D" && unzip -o -q "{UPLOAD}" -d "$D"; rc=$?; '
            f'rm -f "{UPLOAD}"; sync; exit $rc',
            timeout=180,
        )
        return folder

    def apply(self, folder, font=None):
        """Make `folder` the active theme the way Theme Picker does, then restart
        the frontend so it is drawn. `font` forces settings/advanced/font (used
        when restoring); otherwise the Theme Picker rule applies."""
        if not NAME_RE.match(folder or "") or "/" in folder:
            raise ConsoleError("bad theme folder name")
        if font is None:
            font_step = (
                f'if [ -d "{THEME_DIR}/{folder}/font" ]; then SET_VAR config settings/advanced/font 1; '
                'elif [ "$(GET_VAR config settings/advanced/font)" = 1 ]; then SET_VAR config settings/advanced/font 2; fi'
            )
        else:
            if not re.match(r"^[0-9]$", str(font)):
                raise ConsoleError("bad font value")
            font_step = f"SET_VAR config settings/advanced/font {font}"
        self.shell(
            f'[ -f "{THEME_DIR}/{folder}/version.txt" ] || exit 8; {ENV}; FRONTEND stop; '
            f'SET_VAR config theme/active "{folder}"; {font_step}; sync; FRONTEND start launcher',
            timeout=90,
        )

    def remove(self, folder):
        if not folder.startswith(PREFIX):
            raise ConsoleError("only musth- themes can be removed")
        folder_for(folder[len(PREFIX):])
        self.shell(
            f'D="{THEME_DIR}/{folder}"; case "$D" in "{THEME_DIR}/{PREFIX}"?*) ;; *) exit 9 ;; esac; '
            '[ "$(cat /opt/muos/config/theme/active)" = "' + folder + '" ] && exit 7; rm -rf "$D"; sync'
        )

    def screenshot(self):
        """PNG of what the console shows now (the frontend's own capture tool)."""
        self.shell(f"rm -f {SHOT}; /opt/muos/frontend/mufbset -g {SHOT}", timeout=30)
        with tempfile.TemporaryDirectory() as tmp:
            local = os.path.join(tmp, "shot.png")
            self._adb("pull", SHOT, local, timeout=30)
            self.shell(f"rm -f {SHOT}")
            with open(local, "rb") as f:
                return f.read()
