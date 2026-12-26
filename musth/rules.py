"""What the builder remembers about one console, and the decisions made from
it, without any I/O. The browser's adb transport makes the same decisions in
web/console-state.js; tests/vectors/console-state.json holds the cases both
must agree on.

A record per device (keyed by adb serial):
  previous   {"active", "font"}: the theme to put back
  applied    the musth- folder this builder applied last
  session    the page load that applied it
  installed  musth- folders sent from this machine to this device
  pending    a folder whose install was started but not answered yet
  pendingUpload  the name of that install's upload (its answer on the console)
"""


def plan_send(rec, before, session):
    """The record after a send is accepted, before anything is installed.
    What to put back is read from the console right before the apply: the
    theme active before this page's run of sends. A chain of sends from the
    same page keeps the first one; anything else starts afresh."""
    prev, ours = rec.get("previous"), rec.get("applied")
    keep = bool(prev and ours and before["active"] == ours and session == rec.get("session"))
    new = dict(rec)
    if not keep:
        new["previous"] = {"active": before["active"], "font": before.get("font", "")}
    new["session"] = session
    return new


def after_install(rec, folder):
    new = {k: v for k, v in rec.items() if k not in ("pending", "pendingUpload")}
    installed = list(new.get("installed", []))
    if folder not in installed:
        installed.append(folder)
    new["installed"] = installed
    new["applied"] = folder
    return new


def offer_put_back(rec, active):
    """Put back is offered only while the console shows what this builder applied."""
    prev = rec.get("previous")
    return prev if prev and active and active == rec.get("applied") else None


def plan_restore(rec, active):
    """("apply", previous, new_rec) or ("refuse", message, new_rec)."""
    prev, ours = rec.get("previous"), rec.get("applied")
    cleared = {k: v for k, v in rec.items() if k not in ("previous", "applied")}
    if not prev or not ours:
        return ("refuse", "nothing to restore: no theme was applied from this machine", rec)
    if active != ours:
        # Someone chose another theme since; putting ours back would override
        # their choice. Forget the stale record instead.
        return ("refuse", f"not restoring: the console shows {active}, not {ours} that this builder applied", cleared)
    return ("apply", prev, cleared)


def plan_remove(rec, folder, active):
    """(ok, message, new_rec): only folders sent from here, never the active one."""
    installed = rec.get("installed", [])
    if folder not in installed:
        return (False, f"{folder} was not sent from this builder to this console", rec)
    if folder == active:
        return (False, f"{folder} is the active theme", rec)
    new = dict(rec)
    new["installed"] = [f for f in installed if f != folder]
    return (True, "", new)


def ask_before_replacing(rec, folder, exists):
    """A musth- folder already on the console that this machine did not send
    is someone's own: replacing it needs the user's yes."""
    return bool(exists) and folder not in rec.get("installed", [])


def mark_pending(rec, folder, upload=None):
    """Kept right before the install script starts, with the name of its
    upload, so an answer lost on the way (cable pulled, time limit) can be
    settled from the console later."""
    new = {k: v for k, v in rec.items() if k != "pendingUpload"}
    new["pending"] = folder
    if upload:
        new["pendingUpload"] = upload
    return new


def _with_installed(rec, folder):
    new = dict(rec)
    installed = list(new.get("installed", []))
    if folder not in installed:
        installed.append(folder)
    new["installed"] = installed
    return new


def settle(rec, installing=None, last_install=None, exists=lambda folder: False):
    """A pending install note on a status answer: (rec, outcome). While the
    console reports an install running, nothing is settled (outcome
    result "installing"). Then the note is settled from the console's own
    answer for that install when it kept one (its upload's name matches):
    "installed" (the folder is recorded) or "refused" with the exit code;
    otherwise from whether the folder is there ("there", recorded;
    "missing"), which exists() is asked only then."""
    folder = rec.get("pending")
    if not folder:
        return rec, None
    if installing is not None:
        return rec, {"folder": folder, "result": "installing", "age": installing}
    upload = rec.get("pendingUpload")
    rest = {k: v for k, v in rec.items() if k not in ("pending", "pendingUpload")}
    if upload and last_install and last_install.get("upload") == upload:
        if last_install.get("code") == 0:
            return _with_installed(rest, folder), {"folder": folder, "result": "installed"}
        return rest, {"folder": folder, "result": "refused", "code": last_install.get("code")}
    if exists(folder):
        return _with_installed(rest, folder), {"folder": folder, "result": "there"}
    return rest, {"folder": folder, "result": "missing"}
