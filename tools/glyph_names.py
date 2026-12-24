#!/usr/bin/env python3
"""List the glyph names muOS 2606.0 looks up, per screen (module).

    python3 tools/glyph_names.py FRONTEND [SYSTEM_LIST] > web/glyphs.js

FRONTEND is a checkout of MustardOS/frontend at tag 2606.0_Andromeda.
SYSTEM_LIST is optional: the file names of the system icon set, one per
line, as listed by the public MustardOS/internal repository at the same tag:

    gh api "repos/MustardOS/internal/git/trees/<tag commit>?recursive=1" \
      --jq '.tree[].path | select(startswith("share/theme/MustardOS/glyph/"))'

(or, on a console, `cd /opt/muos/share/theme/MustardOS/glyph && find . -type f`).

Many names reach the lookup through variables (tables, directory names,
option values), so the source scan alone finds only part of them; the
system set's file names fill in the rest. Each name records where it was
found: "s" for the source, "y" for the system set. Only names are used,
never the system's icon files.

From the source it reads module/, common/, retro/, video/ and terminal/
and collects the string literals
passed as the glyph argument to the calls and macros that look glyphs up:
INIT_STATIC_ITEM / INIT_OPTION_ITEM / INIT_VALUE_ITEM (5th argument),
apply_theme_list_glyph (4th), get_glyph_path and gen_label (2nd), plus
`*glyph*[] = { ... }` name arrays. Names are attributed to the module the
file sets as mux_module (module/<name>.c, or a module name it assigns
explicitly). Footer and header names come from create_footer_glyph and the
battery, network and bluetooth status code.
"""

import json
import os
import re
import sys

CALLS = {
    "INIT_STATIC_ITEM": 4,
    "INIT_OPTION_ITEM": 4,
    "INIT_VALUE_ITEM": 4,
    "apply_theme_list_glyph": 3,
    "get_glyph_path": 1,
    "gen_label": 1,
}
LITERAL = re.compile(r'"((?:[^"\\]|\\.)*)"')
NAME = re.compile(r"^[a-z0-9_]+$")


def strip_comments(src):
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    return re.sub(r"//[^\n]*", "", src)


def call_args(src, start):
    """Split the argument list starting at src[start] == '(' (balanced)."""
    depth = 0
    args = []
    cur = []
    i = start
    in_str = False
    while i < len(src):
        ch = src[i]
        if in_str:
            cur.append(ch)
            if ch == "\\":
                cur.append(src[i + 1])
                i += 1
            elif ch == '"':
                in_str = False
        elif ch == '"':
            in_str = True
            cur.append(ch)
        elif ch in "([{":
            depth += 1
            if depth > 1:
                cur.append(ch)
        elif ch in ")]}":
            depth -= 1
            if depth == 0:
                args.append("".join(cur))
                return args
            cur.append(ch)
        elif ch == "," and depth == 1:
            args.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
        i += 1
    return args


def names_in(text):
    return [m for m in LITERAL.findall(text) if NAME.match(m)]


def scan_file(path):
    src = strip_comments(open(path, encoding="utf-8", errors="replace").read())
    found = set()
    for fn, idx in CALLS.items():
        for m in re.finditer(r"\b%s\s*\(" % fn, src):
            if src[m.start() - 7 : m.start()].strip().endswith("define"):
                continue
            args = call_args(src, m.end() - 1)
            if len(args) > idx:
                found.update(names_in(args[idx]))
    for m in re.finditer(r"\b\w*glyph\w*\s*\[\s*\w*\s*\]\s*=\s*\{", src):
        args = call_args(src, m.end() - 1)
        for a in args:
            found.update(names_in(a))
    modules = set(re.findall(r'snprintf\(\s*mux_module\s*,[^;]*?"%s"\s*,\s*"(\w+)"', src))
    return found, modules


def scan_literal_module_calls(root):
    """Calls that name their module as a literal, e.g.
    apply_theme_list_glyph(&theme, icon, "muxretro", "option")."""
    calls = {"apply_theme_list_glyph": (2, 3), "get_glyph_path": (0, 1), "gen_label": (0, 1), "update_glyph": (1, 2)}
    out = {}
    for sub in ("module", "common", "retro", "video", "terminal"):
        for dirpath, _, files in os.walk(os.path.join(root, sub)):
            for f in files:
                if not f.endswith(".c"):
                    continue
                src = strip_comments(open(os.path.join(dirpath, f), encoding="utf-8", errors="replace").read())
                for fn, (mi, ni) in calls.items():
                    for m in re.finditer(r"\b%s\s*\(" % fn, src):
                        args = call_args(src, m.end() - 1)
                        if len(args) <= max(mi, ni):
                            continue
                        mod = LITERAL.fullmatch(args[mi].strip())
                        if mod and NAME.match(mod.group(1)):
                            out.setdefault(mod.group(1), set()).update(names_in(args[ni]))
    return out


def main(root):
    out = {}
    for mod, names in scan_literal_module_calls(root).items():
        out.setdefault(mod, set()).update(names)
    mod_dir = os.path.join(root, "module")
    for name in sorted(os.listdir(mod_dir)):
        if not name.endswith(".c"):
            continue
        found, modules = scan_file(os.path.join(mod_dir, name))
        if not found:
            continue
        for module in {name[:-2]} | modules:
            out.setdefault(module, set()).update(found)
    # Footer buttons and header status glyphs (common/ui/common.c, battery.c).
    footer = set()
    common = strip_comments(open(os.path.join(root, "common/ui/common.c"), encoding="utf-8").read())
    for m in re.finditer(r"\bcreate_footer_glyph\s*\(", common):
        args = call_args(common, m.end() - 1)
        if len(args) > 2:
            footer.update(names_in(args[2]))
    out["footer"] = footer
    header = {f"capacity_{n}" for n in range(0, 101, 10)} | {f"capacity_charging_{n}" for n in range(0, 101, 10)}
    header |= {"network_active", "network_normal", "bluetooth_active", "bluetooth_normal"}
    out["header"] = header
    return {k: v for k, v in out.items() if v}


def merge(source, system_lines):
    system = {}
    for line in system_lines:
        line = line.strip()
        line = line.split("share/theme/MustardOS/glyph/", 1)[-1].lstrip("./")
        if "/" not in line or "." not in line.rsplit("/", 1)[1]:
            continue
        group, name = line.split("/", 1)
        name = os.path.splitext(name)[0]
        if NAME.match(group) and NAME.match(name):
            system.setdefault(group, set()).add(name)
    out = {}
    for group in sorted(set(source) | set(system)):
        names = sorted(set(source.get(group, ())) | system.get(group, set()))
        out[group] = [
            [n, ("s" if n in source.get(group, ()) else "") + ("y" if n in system.get(group, set()) else "")] for n in names
        ]
    return out


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit("usage: glyph_names.py FRONTEND [SYSTEM_LIST]")
    source = main(sys.argv[1])
    lines = open(sys.argv[2]).read().splitlines() if len(sys.argv) == 3 else []
    sys.stdout.write("// Generated by tools/glyph_names.py from the 2606.0 frontend source and the\n")
    sys.stdout.write("// system icon set's file names; do not edit by hand.\n")
    sys.stdout.write("// { group: [[name, found]] }, found: s = source, y = system icon set.\n")
    sys.stdout.write("export const GLYPHS = ")
    json.dump(merge(source, lines), sys.stdout, indent=None, separators=(",", ":"))
    sys.stdout.write(";\n")
