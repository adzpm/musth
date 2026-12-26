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

import json
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import io
import threading
import zipfile

# The rules (patterns, scripts, exit codes) are shared with the browser's
# adb transport: web/console-rules.json is the one place they are written.
RULES_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))), "web", "console-rules.json")
with open(RULES_FILE) as _f:
    RULES = json.load(_f)

PREFIX = RULES["prefix"]
THEME_DIR = RULES["themeDir"]
# fullmatch everywhere: in Python "$" also matches before a final newline.
SLUG_RE = re.compile(RULES["patterns"]["slug"])
FOLDER_RE = re.compile(RULES["patterns"]["folder"])
FONT_RE = re.compile(RULES["patterns"]["font"])
TMP_RE = re.compile(RULES["patterns"]["tmp"])
SHOT = RULES["shotFile"]
SHOT_LIMIT = int(RULES["maxShotBytes"])


# What a script other than readTmp may print before it is cut off.
SHELL_CAP = 65536
SHELL_TOO_MUCH = "the console printed far more than that command prints, so it was cut off"


class _Answer:
    """A finished adb call read as a stream (see _runner_popen)."""

    def __init__(self, proc):
        out, err = proc.stdout or b"", proc.stderr or b""
        self.stdout = io.BytesIO(out.encode() if isinstance(out, str) else out)
        self.stderr = io.BytesIO(err.encode() if isinstance(err, str) else err)

    def poll(self):
        return 0

    def kill(self):
        pass

    def wait(self):
        return 0


def _runner_popen(runner):
    """A popen for a runner given in place of subprocess.run (the tests' fake
    adb): the call runs to its end and its output is then read like a
    stream. A timeout it raises is a timeout."""
    def popen(cmd, **kw):
        return _Answer(runner(cmd, capture_output=True, text=True, timeout=None))
    return popen


def hex_cap(limit):
    """How much of readTmp's output may be read for a file of `limit`
    bytes: its size line, then 16 bytes a line as " xx" each, with CR LF
    line ends (the twin of hexCap in web/console-rules.js)."""
    return -(-limit // 16) * 50 + 256


_HEX2 = re.compile(r"[0-9a-f]{2}")


def decode_hex(text, limit):
    """readTmp's output as bytes, or ConsoleError: the size line, then
    exactly that many two-digit hex tokens, no more than `limit`. Anything
    else (a PTY's stray bytes, od eliding a repeat with *, a short read) is
    refused rather than guessed at. The twin of decodeHex in
    web/console-rules.js; tests/vectors/hex-decode.json holds both to it."""
    body = str(text).replace("\r", "")
    nl = body.find("\n")
    first = (body if nl < 0 else body[:nl]).strip(" \t")
    if not re.fullmatch(r"[0-9]{1,9}", first):
        raise ConsoleError("the console answered with something that is not the file")
    size = int(first)
    if size > limit:
        raise ConsoleError(RULES["exitCodes"]["14"])
    tokens = [t for t in re.split(r"[ \n]+", "" if nl < 0 else body[nl + 1:]) if t]
    if len(tokens) != size or not all(_HEX2.fullmatch(t) for t in tokens):
        raise ConsoleError("the file did not arrive intact")
    return bytes(int(t, 16) for t in tokens)


def quote(value):
    """A single-quoted shell word for any string."""
    return "'" + str(value).replace("'", "'\\''") + "'"


PLACEHOLDER_RE = {k: re.compile(RULES["patterns"][v]) for k, v in RULES["placeholders"].items()}
FIXED = {k: RULES[k] for k in RULES["fixedKeys"]}
PATTERN_RE = {k: re.compile(v) for k, v in RULES["patterns"].items()}
SETTING_INT = re.compile(r"[0-9]{1,4}")
ASSETS = RULES["assets"]["names"]
# What an asset may be, by the file name the script found it under.
# Where an asset is copied before it is pulled, what it may be and how
# large: all from assets in the rules, as web/console-rules.js reads them.
ASSET_KINDS = {k: tuple(v) for k, v in RULES["assets"]["kinds"].items()}


def asset_file(name):
    """The /tmp file an asset is copied to before it is pulled."""
    return RULES["assets"]["file"].replace("{name}", name)


def asset_limit(name):
    return int(RULES[RULES["assets"]["limits"]["font" if name.startswith("font-") else "icon"]])


RESERVED = set(RULES["reservedFolders"])
ASCII_INT = re.compile(r"-?[0-9]{1,4}")


def _check_value(key, value):
    pattern = PLACEHOLDER_RE.get(key)
    if pattern is None:
        raise ConsoleError(f"refused: {key} is not a value a script takes")
    if not (isinstance(value, str) and pattern.fullmatch(value)):
        raise ConsoleError(f"refused: bad value for {key}")
    if key == "folder" and value in RESERVED:
        raise ConsoleError(f"refused: {value} is not a theme")


def script(name, fixed=None, **values):
    """A rules script with each {placeholder} replaced by a quoted value.
    Fails closed: every value must be for a placeholder the rules list and
    match its pattern; values for the fixed keys are refused; a {name} that
    is neither fixed nor a listed placeholder is refused. `fixed` replaces
    the fixed values (the tests point them at a scratch folder)."""
    for key, value in values.items():
        _check_value(key, value)
    base = {**FIXED, **(fixed or {})}

    def sub(m):
        k = m.group(1)
        if k in base:
            return quote(base[k])
        if k not in PLACEHOLDER_RE:
            raise ConsoleError(f"refused: the {name} script has an unknown placeholder {{{k}}}")
        if k not in values:
            raise ConsoleError(f"refused: no value for {{{k}}}")
        return quote(values[k])

    return re.sub(r"\{(\w+)\}", sub, RULES["scripts"][name])


def check_folder(folder):
    """Any existing theme folder name (Put back can be any theme), but never
    a path, a control character, '.', '..' or an entry of the theme folder
    that is not a theme (active, override)."""
    if not isinstance(folder, str) or not FOLDER_RE.fullmatch(folder) or folder in RESERVED:
        raise ConsoleError("bad theme folder name")
    return folder


def _eocd(data):
    """(entry count, directory size, directory offset) from the end record."""
    import struct
    at = data.rfind(b"PK\x05\x06", max(0, len(data) - 22 - 65535))
    if at < 0 or at + 22 > len(data):
        raise ValueError("not a zip archive (no end record)")
    _, _, _, _, count, size, offset, _ = struct.unpack("<IHHHHIIH", data[at:at + 22])
    return count, size, offset


def check_archive(data):
    """What muOS's own SAFE_ARCHIVE check refuses, refused before pushing:
    absolute or parent paths, backslashes, NUL, symlinks, too many entries,
    too much unpacked data, extreme compression; and it must be a theme. The
    end record's count must agree with the central directory, and each local
    header must carry the same name as its directory entry (busybox unzip
    reads the local headers)."""
    import io
    import struct
    limits = RULES["archive"]
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
        infos = z.infolist()
        count, _, _ = _eocd(data)
    except (zipfile.BadZipFile, ValueError, struct.error) as e:
        raise ValueError(f"not a zip archive ({e})")
    if count != len(infos):
        raise ValueError("not a zip archive (the end record and the directory disagree)")
    if len(infos) > limits["maxEntries"]:
        raise ValueError("too many files in the archive")
    total = 0
    names = set()
    for info in infos:
        n = info.orig_filename  # zipfile cuts filename at a NUL; the original keeps it
        if n.startswith("/") or "\\" in n or ".." in n.split("/") or "\x00" in n:
            raise ValueError(f"unsafe path in the archive: {n!r}")
        if (info.external_attr >> 16) & 0o170000 == 0o120000:
            raise ValueError(f"symbolic link in the archive: {n!r}")
        off = info.header_offset
        head = data[off:off + 30]
        if len(head) < 30 or head[:4] != b"PK\x03\x04":
            raise ValueError(f"not a zip archive (no local header for {n!r})")
        nlen = struct.unpack("<H", head[26:28])[0]
        local = data[off + 30:off + 30 + nlen]
        if local != n.encode("utf-8" if info.flag_bits & 0x800 else "cp437", "surrogateescape"):
            raise ValueError(f"unsafe archive: the local name of {n!r} differs")
        total += info.file_size
        if info.compress_size and info.file_size > 1_000_000 and info.file_size / info.compress_size > limits["maxRatio"]:
            raise ValueError(f"suspiciously compressed file in the archive: {n!r}")
        names.add(n)
    if total > limits["maxTotalBytes"]:
        raise ValueError("the archive unpacks to too much data")
    if "version.txt" not in names:
        raise ValueError("not a theme archive (no version.txt)")


def _ascii_strip(s):
    return s.strip(" \t\r")


def parse_status(out):
    """active, font, the console's own glyph sizes and the further settings
    (statusLines and settingLines in the rules): any that is not the default overrides the theme, so the console
    can draw icons at another size than the preview. Split on \\n only; the
    active line loses trailing \\r only (folder names may end in spaces),
    the others lose spaces, tabs and \\r; numbers are ASCII digits. The
    twin of parseStatus in web/console-rules.js (tests/vectors/status.json)."""
    names = RULES["statusLines"]
    lines = out.split("\n") + [""] * len(names)
    values = {}
    for name, line in zip(names, lines):
        values[name] = line.rstrip("\r") if name == "active" else _ascii_strip(line)
    glyphs = {}
    for key, part in (("glyphList", "list"), ("glyphHeader", "header"), ("glyphFooter", "footer"), ("glyphGrid", "grid")):
        v = values.get(key, "")
        if ASCII_INT.fullmatch(v) and int(v) != RULES["glyphSettings"]["default"]:
            glyphs[part] = int(v)
    # The further settings (settingLines): integers only as ASCII digits
    # within their range, text only when it matches its pattern.
    settings = {}
    for name, rule in RULES["settingLines"].items():
        if name == "comment":
            continue
        v = values.get(name, "")
        if "pattern" in rule:
            if PATTERN_RE[rule["pattern"]].fullmatch(v):
                settings[name] = v
        elif SETTING_INT.fullmatch(v) and rule["min"] <= int(v) <= rule["max"]:
            settings[name] = int(v)
    # A held install lock (its age in seconds) and the last install's own
    # answer as the console kept it ({"upload", "code"}), or None.
    v = values.get("installing", "")
    installing = int(v) if re.fullmatch(r"[0-9]{1,9}", v) else None
    m = PATTERN_RE["lastInstall"].fullmatch(values.get("lastInstall", ""))
    last = {"upload": m.group(1), "code": int(m.group(2))} if m else None
    return {"active": values["active"], "font": values["font"], "glyphOverrides": glyphs, "settings": settings,
            "installing": installing, "lastInstall": last}


def message(name, **values):
    """A message of the rules with its {names} filled in."""
    return re.sub(r"\{(\w+)\}", lambda m: str(values.get(m.group(1), "")), RULES["messages"][name])


class ConsoleError(Exception):
    pass


def _adb_says(stderr):
    """adb's own complaint (its lines start with "adb:" or "error:"), as a
    short addition to a message; nothing the console printed."""
    for line in (stderr or "").splitlines():
        line = line.strip()
        if line.startswith(("adb: ", "error: ")):
            return f" ({line[:120]})"
    return ""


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
    if not SLUG_RE.fullmatch(slug or ""):
        raise ConsoleError("theme name must be lower-case letters, digits and dashes")
    return PREFIX + slug


class ConsoleTimeout(ConsoleError):
    pass


class ConsoleRefused(ConsoleError):
    """A script that answered with a non-zero exit code: the console's own
    refusal, unlike an answer lost on the way."""

    def __init__(self, message, code):
        super().__init__(message)
        self.code = code


class Console:
    def __init__(self, adb=None, runner=subprocess.run, popen=None):
        self._adb_path = adb
        self.run = runner
        # Every shell command is read as a stream with a cap. A runner given
        # without a popen (the tests' fake adb) is read through it the same way.
        self.popen = popen or (subprocess.Popen if runner is subprocess.run else _runner_popen(runner))
        # The one device status() found; every later command goes to it.
        self.serial = None
        # Which plugging-in of which console that is: a new number when the
        # device changes or comes back after it was gone. Status answers and
        # assets carry it, so the page drops what it read from a console that
        # has since gone.
        self.link = 0
        self._linked = None
        self.transports = {}

    @property
    def adb(self):
        # Looked up again until found, so installing adb needs no restart.
        if not self._adb_path:
            self._adb_path = find_adb()
        return self._adb_path

    def _pin(self):
        """How adb is told which device: by adb's transport id when it is
        known (a console swapped for another with the same serial between two
        status checks then fails the command instead of being read), else by
        serial."""
        tid = self.transports.get(self.serial) if self.serial else None
        if tid:
            return ["-t", tid]
        return ["-s", self.serial] if self.serial else []

    def _adb(self, *args, timeout=60, check=True, pin=None):
        if not self.adb:
            raise ConsoleError("adb not found (install Android platform-tools or set MUSTH_ADB)")
        if pin is None:
            pin = ["-s", self.serial] if self.serial and args and args[0] != "devices" else []
        try:
            proc = self.run([self.adb, *pin, *args], capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise ConsoleTimeout(f"adb {args[0]} did not answer within {timeout} s")
        except OSError as e:
            raise ConsoleError(f"could not run adb: {e}")
        if check and proc.returncode != 0:
            raise ConsoleError((proc.stderr or proc.stdout or "adb failed").strip())
        return proc

    def devices(self):
        """(serial, state) pairs; state is 'device', 'unauthorized', 'offline', ...
        adb's transport id of each (`devices -l`), new on every reconnect, is
        kept in self.transports."""
        out = self._adb("devices", "-l", timeout=15).stdout
        pairs = []
        self.transports = {}
        for ln in out.splitlines():
            if ln.startswith(("*", "List of")):
                continue
            m = re.match(r"^(\S+)\s+(\S+)(.*)$", ln.strip())
            if not m:
                continue
            pairs.append((m.group(1), m.group(2)))
            t = re.search(r"(?:^|\s)transport_id:([0-9]{1,9})(?:\s|$)", m.group(3))
            self.transports[m.group(1)] = t.group(1) if t else None
        return pairs

    def shell(self, command, timeout=60, pin=None):
        """Run a script; its exit code comes back on the last line. muOS's adbd
        has no shell protocol, so `adb shell` itself always exits 0 there, and
        it runs commands under a PTY (\r\n line ends). The output is read
        with a cap (SHELL_CAP), as WebUSB reads it: none of these scripts
        prints more than a few lines."""
        return self.shell_capped(command, SHELL_CAP, timeout=timeout, too_much=SHELL_TOO_MUCH, pin=pin)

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
        self.serial = ready[0][0] if len(ready) == 1 else None
        # A connection is the serial and adb's transport id, which adb gives
        # anew on every reconnect, so a replug between two checks (even of
        # another console with the same serial) is a new link.
        ident = (self.serial, self.transports.get(self.serial)) if self.serial else None
        if ident is None:
            self._linked = None
        elif self._linked != ident:
            self._linked = ident
            self.link += 1
        if not devs:
            return {**base, "state": "no-device"}
        if len(ready) > 1:
            return {**base, "state": "several"}
        if not ready:
            return {**base, "state": devs[0][1] if devs[0][1] in ("unauthorized", "offline") else "error",
                    "message": f"device is {devs[0][1]}"}
        try:
            out = self.shell(script("status"), timeout=20)
        except ConsoleTimeout as e:
            return {**base, "state": "slow", "message": str(e)}
        except ConsoleError as e:
            return {**base, "state": "error", "message": str(e)}
        return {**base, "state": "ok", "connected": True, "serial": self.serial, "link": self.link, **parse_status(out)}

    def install(self, slug, archive_bytes, before_install=None, timeout=180):
        """Unpack the archive beside THEME_DIR/musth-<slug>, check it, then swap
        it into place; an older copy (even the active one) is only replaced
        once the new one is complete. before_install(upload name) is called
        once the archive is on the console, right before the install script
        starts (the server keeps its pending note then)."""
        folder = folder_for(slug)
        upload = f"/tmp/musth-upload-{secrets.token_hex(4)}.muxthm"
        with tempfile.NamedTemporaryFile(suffix=".muxthm", delete=False) as f:
            f.write(archive_bytes)
            local = f.name
        try:
            # Uploads left behind by an install that never ran (cable pulled
            # after the push) are cleared first: they sit in the console's RAM.
            self.shell(script("clearUploads"), timeout=30)
            self._adb("push", local, upload, timeout=120)
        finally:
            os.unlink(local)
        if before_install:
            before_install(upload[len("/tmp/"):])
        self.shell(script("install", folder=folder, upload=upload), timeout=timeout)
        return folder

    def exists(self, folder):
        """Whether the theme folder is on the console."""
        return self.shell(script("exists", folder=folder), timeout=20).strip() == "yes"

    def apply(self, folder, font=None):
        """Make `folder` the active theme the way Theme Picker does, then restart
        the frontend so it is drawn. `font` forces settings/advanced/font (used
        when restoring); otherwise the Theme Picker rule applies."""
        check_folder(folder)
        if font is None:
            command = script("apply", folder=folder)
        else:
            if not FONT_RE.fullmatch(str(font)):
                raise ConsoleError("bad font value")
            command = script("applyFont", folder=folder, font=str(font))
        self.shell(command, timeout=90)

    def remove(self, folder):
        if not isinstance(folder, str) or not folder.startswith(PREFIX):
            raise ConsoleError("only musth- themes can be removed")
        folder_for(folder[len(PREFIX):])
        self.shell(script("remove", folder=folder))

    def asset(self, name):
        """(kind, bytes) of one of the console's own files the rules list
        (assets in the rules), read into memory: copied by the asset script
        from its fixed folder into a fresh /tmp/musth- folder, read back as hex text by
        readTmp with a cap on what is read, decoded, and removed. Nothing
        is written on this computer: no name or tree from the console
        reaches its filesystem."""
        if name not in ASSETS:
            raise ConsoleError("refused: not an asset musth reads")
        path = asset_file(name)
        # Every command of one read goes to the same connection (by transport
        # id when adb gives one).
        pin = self._pin()
        try:
            kind = self.shell(script("asset", asset=name, copy=path), timeout=30, pin=pin).strip().lower()
            allowed = ASSET_KINDS["font" if name.startswith("font-") else "icon"]
            if kind not in allowed:
                raise ConsoleError("the console answered with an unexpected file")
            text = self.shell_capped(script("readTmp", path=path, limit=str(asset_limit(name))), hex_cap(asset_limit(name)), timeout=60, pin=pin)
            return kind, decode_hex(text, asset_limit(name))
        finally:
            try:
                self.shell(script("rmTmp", path=path), pin=pin)
            except ConsoleError:
                pass

    def screenshot(self):
        """PNG of what the console shows now (the frontend's own capture tool),
        written to /tmp on the console, read back by readTmp as hex text with
        a cap on what is read, decoded in memory, and removed. Nothing is
        written on this computer. Every command goes to the same connection
        (by adb's transport id when it gives one)."""
        pin = self._pin()
        try:
            self.shell(script("shot", shot=SHOT), timeout=30, pin=pin)
            text = self.shell_capped(script("readTmp", path=SHOT, limit=str(SHOT_LIMIT)), hex_cap(SHOT_LIMIT), timeout=30, pin=pin)
            return decode_hex(text, SHOT_LIMIT)
        finally:
            try:
                self.shell(script("rmTmp", path=SHOT), pin=pin)
            except ConsoleError:
                pass

    def shell_capped(self, command, cap, timeout=60, too_much=None, pin=None):
        """Run a script with its output read as a stream and stopped past
        `cap` bytes (the console is cut off, not waited for). Returns the text
        before the exit marker; a non-zero exit code is an error, and no
        answer within `timeout` is a ConsoleTimeout."""
        if not self.adb:
            raise ConsoleError("adb not found (install Android platform-tools or set MUSTH_ADB)")
        marker = RULES["exitMarker"]
        if pin is None:
            pin = ["-s", self.serial] if self.serial else []
        try:
            proc = self.popen([self.adb, *pin, "shell", f'({command}); echo "{marker}$?"'],
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        except subprocess.TimeoutExpired:
            raise ConsoleTimeout(f"adb shell did not answer within {timeout} s")
        except OSError as e:
            raise ConsoleError(f"could not run adb: {e}")
        timed_out = threading.Event()

        def stop():
            timed_out.set()
            proc.kill()
        timer = threading.Timer(timeout, stop)
        timer.daemon = True
        timer.start()
        # adb's own messages (device offline and the like), kept short; read
        # beside stdout so neither pipe can fill and stall the other.
        err = []

        def read_err():
            kept = 0
            stream = getattr(proc, "stderr", None)
            while stream:
                chunk = stream.read(4096)
                if not chunk:
                    break
                if kept < 4096:
                    err.append(chunk[:4096 - kept])
                    kept += len(err[-1])
        reader = threading.Thread(target=read_err, daemon=True)
        reader.start()
        chunks, total = [], 0
        try:
            while True:
                chunk = proc.stdout.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > cap + len(marker) + 8:
                    raise ConsoleError(too_much or RULES["exitCodes"]["14"])
                chunks.append(chunk)
        finally:
            timer.cancel()
            if proc.poll() is None:
                proc.kill()
            proc.wait()
            reader.join(5)
            for f in (proc.stdout, getattr(proc, "stderr", None)):
                if f:
                    f.close()
        if timed_out.is_set():
            raise ConsoleTimeout(f"adb shell did not answer within {timeout} s")
        out = b"".join(chunks).decode("utf-8", "replace").replace("\r", "")
        stderr = b"".join(err).decode("utf-8", "replace").strip()
        at = out.rfind(marker)
        if at < 0:
            # Never what the console printed (a read's hex stream, say): only
            # adb's own complaint, when it gave one.
            raise ConsoleError("the console did not finish the command (was the cable pulled?)" + _adb_says(stderr))
        m = re.match(r"[0-9]+", out[at + len(marker):])
        rc = int(m.group()) if m else 255
        body = out[:at]
        if rc != 0:
            known = RULES["exitCodes"].get(str(rc))
            raise ConsoleRefused(known or f"the command failed on the console (exit {rc})", rc)
        return body

