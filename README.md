# musth

A small theme builder for muOS (MustardOS) 2606.0 "Andromeda" on 640×480
handhelds. Open a page, turn a handful of knobs, see the main menu, a content
list and a settings list redrawn at once, export a `.muxthm`, or send it
straight to a console over USB.

## Start

```sh
python3 server.py
```

Then open http://127.0.0.1:8686/. No build step and no packages: plain
HTML/CSS/JS and a Python 3 standard-library server. Editing, preview, export
and JSON save/load work with no console attached.

Sending to a console works two ways, and the page picks one by itself (the
console line says which):

- **Through the local server** (the page served by `python3 server.py`): needs
  `adb` (Android platform-tools). The server looks for adb in `$MUSTH_ADB`,
  then `PATH`, then the usual Android SDK locations.
- **Straight from the browser over WebUSB** (the page served as plain files,
  as at https://musth.adz.pm/, or by `python3 server.py --static --port 8687`):
  needs desktop Chrome, Edge, Opera or another Chromium browser (Firefox and
  Safari have no WebUSB) and no desktop adb server holding the console (run
  `adb kill-server` first). Press **Connect…** and pick the console in the
  browser's list. By default the page forgets the console again when it is
  done with it (see "The browser's USB permission" below), so Connect asks
  again next time unless you choose to remember it.

Either way the console needs ADB over USB switched on, and muOS 2606.0 has
it off. On the console:

1. On the Main Menu, open **Configuration**.
2. Move to **General** but do not open it, and press X (**Advanced**). A
   **Warning** opens with **Cancel** chosen: press Up for **I Understand**,
   then A.
3. Press R1 until the top row says **Storage**, go down to **USB Function**
   and press Right or Left until it says **Android Debug Bridge**.
4. Press B. If it asks about **Unsaved Changes**, keep **Save** and press A.

In short: Configuration › General, press X › Advanced › Storage › USB Function: Android Debug Bridge.
The other values are Disabled (the default) and Media Transfer Protocol. The
change applies when you leave Advanced and save, with no restart: muOS then
starts its USB gadget with adbd. While Configuration › Connectivity › Direct
Link › USB Cable is on, USB Function is paused; set USB Cable to Disabled.
The console then shows up in the browser's USB list under its board name in
capitals (such as RG35XX-H), made by MustardOS. Its USB ids are 1d6b:0105;
a console switched to ADB from Media Transfer Protocol keeps 1d6b:0100 until
it restarts, since muOS keeps the USB gadget it made for MTP. On Linux the
browser and adb need a udev rule to open it. Save it as
`/etc/udev/rules.d/51-musth-console.rules` (numbered below 73, or systemd
does not apply `TAG+="uaccess"`, which gives the logged-in user access on
systemd distributions; elsewhere your user must be in the plugdev group),
run `sudo udevadm control --reload-rules` and plug the console in again:
`SUBSYSTEM=="usb", ATTR{idVendor}=="1d6b", ATTR{idProduct}=="0105|0100", MODE="0664", GROUP="plugdev", TAG+="uaccess"`.
All of this is read from the muOS 2606.0 sources (MustardOS/frontend and
MustardOS/internal at the tag 2606.0_Andromeda); `web/adb-guide.js` names
the files and lines, and the page's guide (see The page) shows the same
steps from there.

`python3 server.py --no-console` serves the page as a preview with every
console action switched off.

The page is plain files with relative paths, so it works from any folder and
any host, at a sub-path or at `/` of a domain of its own.

It is published at https://musth.adz.pm/ from a container image: a small Go
server (standard library only, `docker/server/`) on a distroless base serves
`web/` without `web/classic/`, which needs the local server
(`docker/Dockerfile`). The page is on port 8080; port 8081 serves only
`/healthz`, for health probes, and stays answerable when the page's port has
all the connections it takes.

A release happens one way: a tag `vX.Y.Z` pushed to GitHub runs
`.github/workflows/release.yml`. It refuses a tag whose commit is not on
`main`, runs the node, python and Go tests on that commit, builds the image
for linux/amd64 and linux/arm64, runs and scans it, and only then pushes
`registry.adz.pm/adzpm/musth:X.Y.Z`. That one tag is all it pushes: no
`latest`, and no `X.Y` or `X` tags that move. Releases run one at a time.
`scripts/rehearse-release.sh` runs the same checks on your machine from the
committed files and never pushes. `.github/workflows/ci.yml` runs the tests,
builds the image and checks it as a running container, lints the workflows
with actionlint and zizmor, and scans for secrets with Trivy.

## The preview

The preview draws what the console draws live the way muOS 2606.0 draws it:
the console's drawing rules are re-implemented in `web/exact/`. Each rule is
one of these:

- **Exact**: ported from the C code the console runs and checked bit for
  bit against that code (`tests/vectors/`): text rasterisation
  (stb_truetype), text layout (LVGL's line breaking and dots), LVGL's
  corner and border shapes and gradient strips, SVG icons (plutosvg and
  plutovg) for the SVG features the port reads, and TrueType and OpenType
  (CFF) outlines.
- **Derived**: read from the frontend's and LVGL's source and checked
  against captures of a real console where one shows it: where labels and
  icons are centred, the focused row's fill, the screen's own gradient, how
  a content list scrolls and dims the rows cut off at its edges, how the
  counter reads its separator, the help window's layout, and how gradient
  backgrounds are drawn (opaque, rounded ones in parts; no capture shows a
  gradient cell yet), and the content grid: its cells, where its pictures,
  labels and name bar go, how a long label wraps upwards (the frontend's
  LVGL measures the first line it draws without its ending spaces, so that
  line sits half a space further right), the window of rows and the
  carousel.
- **Fitted**: how the console's GPU rounds a blended pixel (fitted to screen
  captures of one console; on another device the edge pixels of text and
  corners may differ by one level), and where two kinds of labels sit
  (measured on captures).
- **Not yet drawn that way** (PNG icons, SVG icons that use features the
  port does not read, pictures from files, moving backgrounds, and the
  console's own fonts and icons while no console is connected) is drawn by
  the browser, and a note in the messages panel says so.

The pictures musth makes itself (the picture-menu pictures, the wallpapers
it writes as PNGs, the boot, charge, reboot and shutdown pictures and the
Theme Picker preview) are composed as they always were (`web/compose.js`):
the console shows a PNG as it is, so there is no console rule for them,
only the design. The preview shows them as the console shows a PNG, placed
as they are, with the console's live parts drawn over them. Checked against
captures from a real console. The content grid's tiles are drawn the same
way, by `web/tiles.js`, and shown at their own size where the console
places them.

The reference test (`tests/reference.test.mjs`) holds the whole frame to
captures of muOS 2606.0 at 640×480: sixteen screens of each of the nine
variants (the main menu at every focus, Configuration, a content folder,
the help window, the keyboard over the Search screen it opens from, and the
volume overlay), drawn by the exact engine from the themes as they were
exported and compared pixel by pixel. `tests/reference/states.json` records
what each capture shows and, for every state, the boxes left out (the
console's clock, battery, help text, the Search screen's rows and its own
volume icon, all blanked in the captures) as numbers, and how many pixels
differ, which the test asserts exactly; what those pixels are is described
by kind of screen. `tools/reference.mjs` made the committed set
from the captures and the exported archives, and wrote those numbers.

`tests/reference-grid.test.mjs` does the same for the content grid: 18
states of eight themes (Mustard, Frost and Noir as bundled, and five with
their grid changed: the name bar under the header, a narrow name bar, 4 × 4
and 6 × 5 tiles, two pictures of one's own), each a folder named Musth Grid
Test holding the preview's sixteen folders, with the focus moved by the
D-pad as recorded. `tests/reference/grid/states.json` records them with the
boxes left out (the clock, the battery and the Bluetooth and Wi-Fi icons the
console had on) and the counts the test asserts; `tools/reference-grid.mjs`
made the set. No pixel differs by more than one level.

## The page

One window in three columns:

- **Left**: `Start from` is a drop-down list of the nine variants, each with
  a small picture of its main menu (closed, it shows the one the theme
  started from); it is a list box for the keyboard too (arrows, Home, End,
  first letters, Enter, Esc). Picking one when
  the theme has changes (since it was last loaded, opened or saved) asks
  first, in the page, and Cancel or Esc keeps everything; `Open…` asks the
  same way. Undo goes back across the switch. `Screens` is a list, one row
  per screen (the main menu, content list, applications, settings,
  information and passcode screens) with a small live picture, the name and
  its key, then the icon and sound libraries; `Over the screen` a list in the
  same form of every window muOS draws over a screen
  (click again to hide; a window the console never shows over the current
  screen, such as the keyboard over the passcode screen, is greyed out and
  says why). Up and down move between the rows, Enter opens one. And
  `Parts on this screen` is a list of the parts the current screen draws, so a
  part can be found without hunting for it.
  Each section folds and remembers whether it is open; the column scrolls on
  its own.
- **Middle**: the preview, drawn at the console's 640×480 and then scaled.
  Hovering outlines the part under the pointer and names it; a click selects
  it.
- **Right**: the inspector. With a part selected it shows that part's
  Colour, Shape and Text sections (each folds and remembers its state),
  `Reset` to put the part back as the variant or file you started from had
  it, and short notes behind small `i` marks where the format limits what a
  theme can do. With nothing selected it shows the theme: your named colours,
  wallpaper and moving background, font, lists, main menu, header and footer,
  icons, preview-only switches and the generated scheme files. Every
  settings row has a small icon before its label that says what kind of
  setting it is (a fill, a border, a radius, a gap, a size, an opacity, a
  font…); the same kind has the same icon everywhere, and the label stays
  its name. The kinds and their icons are declared beside the settings in
  `web/defs.js`; the icons are Bootstrap Icons from the same pinned release
  as the built-in icon set, listed after the line `editor` in
  `tools/bootstrap-icons.txt` and generated into `web/icons/editor.js`, a
  file of their own that never reaches a theme.

The top bar is in groups, and every control in it says what it does:

- **The theme**: its name, `Undo` and `Redo` (also ⌘Z / ⇧⌘Z), then its
  file: `Open…` and `Save` (theme JSON) and `Export .muxthm`. While the
  theme is too large for the browser to keep, a mark stands beside its name,
  "Not kept after a reload", with `Save to a file`, and the browser asks
  before the page is closed or reloaded with changes in it.
- `Find a setting` (or `/`).
- **The console**: a `Console` button showing its state (a dot and the
  active theme, or why there is none) that opens the console menu, with
  the whole status line on top and the console actions under it (see Send
  to console), and beside it `Send to console`, or `Connect…` while there is
  no console to send to. `Remember this console` (WebUSB) is a checkbox item
  of that menu.

In a narrower window, or with more in it, the bar gives way in steps and
keeps every control. The steps come in this order: the console's short
state is cut, the draft mark's words go, the short state goes, the three
file actions fold into a `File` menu, `Send to console` becomes `Send`, the
gaps and the search field narrow, the brand goes, and `Messages` keeps its
bell and count. The page applies them one after another, measuring, until
every control is inside the bar and none is drawn over another, and takes
them back when there is room again: on every change of the bar's width
(a ResizeObserver) and of its contents (the console's state, the count, the
draft mark). So the short state shows whenever there is room for it, and
whatever the texts are the bar fits from 1000 px. When a step hides a
control that has the focus, or the button of an open menu, the focus moves
to the control that stands in for it.
- **The page**: `Messages` and `Help`. Messages opens the messages panel:
  every note about the preview, warning and error, newest first, each with
  its kind, what it is about and when it happened (a theme too large to keep
  after a reload, with `Save to a file`; the console's own icon sizes; a
  console that cannot be reached; the result of an action, which a toast
  also shows for a moment; what the preview could not draw the console's
  way, which also shows as a small mark on the bar above the preview while
  that screen is shown, and comes back to the top of the panel each time it
  is). The button counts the warnings and errors not seen yet; opening the
  panel marks them seen, and `Clear` empties it but for the warnings whose
  cause still holds, which go when it ends. Questions that need an
  answer at once (before replacing a theme, before discarding changes) are
  still asked in the page. Help (a panel, not a menu) lists the keys, opens
  the guide to connecting a console, holds the switch for counting visits
  (see Counting visits) and, with the local server, links to
  the classic page at `/classic/` (the previous layout, kept for now).

**Connecting a console.** `How to connect a console…` in the Console menu
(its first item while there is no console), in Help, and on a console
problem in the messages panel opens a guide: a window of its own in the
middle of the page, with the editor dimmed behind it and out of reach
(inert) while it is open, so the focus stays in the window. Everything the
person needs is inside it, `Connect…` and `Send to console` included. Across
its top, the path on the console as chips in one line, one per screen with
the option and its value at the end, large enough to read from across a
desk. On the left a live checklist, each step showing what the page knows
of it; on the right the console's screen, drawn in the page with its real
labels and the row to pick highlighted, for the step of the walk on the
console chosen in the list (or with Previous and Next), and that step in
large words under it. At 1280×800 it fits without scrolling; in a smaller
window it scrolls inside itself, never the page. The steps:

- **The browser** (WebUSB): whether it can reach USB. Without WebUSB the
  guide says plainly that sending is not possible in this browser, and that
  Export .muxthm works in any browser. With the local server: whether it
  has found adb.
- **Switch on ADB on the console**: the walk from Start, step by step,
  each with its drawn screen; it folds away once the console answers.
- **Plug it into this computer**, with a cable that carries data.
- **Choose it in the browser** (`Connect…`, the browser's list) or **adb
  finds the console** (local server), with what to do when it is held by
  the desktop adb, asks for a key, stops answering, is one of several or
  is lost.
- **Connected**: the step ticks, the guide says so, and the window then
  says that one thing: connected, what the console shows, and `Send to
  console`. The path and the drawn walk step aside (`Show the steps on the
  console` brings them back). A send started there closes the guide: the
  send then reports in the editor as every send does (its toasts, the
  console's screen captured after it, the messages), which the window would
  cover.

The page cannot see the console's setting or the cable, so those are
things to do until the console answers, or until it has seen a device with
ADB that it could not use (held by the desktop adb, asking for a key, not
answering, not authorised): then ADB is on and the cable carries data, and
both steps tick. While the guide is open and no console is connected, the
page checks every few seconds; one check runs at a time, on either
transport. Apart from the guide, the page also checks at once when a
console the browser already allows is plugged in or out (WebUSB's connect
and disconnect events), instead of at its next check. `It still does
not show up` lists the causes in the order they happen: a cable that only
charges, ADB not switched on, on Linux a missing udev rule, another program
holding the console, a browser without WebUSB; the one the page's state
points to is marked. When `Connect…` comes back without a console (the
list cancelled or empty), a small note under the button offers the guide.
It leaves the focus where it was, so the next key is still the person's,
and a live region already in the page reads it out. `Show the guide` opens
the window. Answered (`Show the guide`, `No thanks`, or Esc in it), it
never comes back. Unanswered, it goes with the next click elsewhere (another
`Connect…` included) or Esc, and is offered at most once per page load.
Esc or × closes the window and gives the focus back to what opened it.
While it is open no key reaches the editor behind it, wherever the focus
is (a click on the window's text or on the dimmed page keeps it in the
window), and Esc always closes it.
Nothing in it calls anywhere. The steps and the console's words live in one place,
`web/adb-guide.js`; `tests/guide.test.mjs` holds this README to it.

Until the editor is usable (its code, the variants and the fonts loaded and
the first frame drawn) the page shows a loading screen instead of a
half-built editor. It appears only when loading takes a moment, so a fast
load never flashes it. If the page's code or the variants cannot be loaded,
it says what failed and offers a reload (`web/boot.js`, a small script that
runs before the editor's modules; the screen itself is markup and CSS in the
page, as the content security policy wants).

Code: `web/app.js` lays out the page, `web/ui.js` holds the state and the
controls, `web/defs.js` says which control edits which part, `web/sfx.js`
makes the built-in sounds, `web/soundlib.js` is the sound library and the
preview's playing, `web/sound-rules.js` says which sound the console plays
when, `web/zoom.js`
and `web/history.js` are the zoom maths and the undo stack, `web/reset.js`
resets a part, `web/adb-guide.js` and `web/guide.js` are the guide to
connecting a console (its steps and words, and the window), `web/console.js`
is the only place that talks to a console (a transport with status, send,
capture, put back and remove: the local
server's, or WebUSB from the browser). The classic page lives in
`web/classic/` and only shares the model, renderer and definitions; removing
it is deleting that folder and the link in the Help menu.

`tests/page.test.mjs` uses the page as a person does: it opens
`web/index.html` in headless Chrome (the browser `tools/polish.mjs` finds)
and drives it with real mouse and key events through the DevTools protocol
(`tests/page-driver.mjs`), each test with its own server, browser and
temporary profile, and checks what the page shows. It waits on conditions
on the page, never on a clock.

`tests/counting.test.mjs` holds the counting: no request from a local
address, the three ways of saying no, the list of events and the shape of
every request, the caps, and a page that works the same with the service
failing. The page tests hold every request to the counting service in the
browser and answer it themselves; on a local address any such request
fails the test, and the published address is answered from `web/` the same
way (`tests/page-driver.mjs`, `published: true`).

`tests/guide.test.mjs` holds the guide to connecting a console: what each
step says for every transport and console state, this README against
`web/adb-guide.js`, and the page itself in the same way as
`tests/page.test.mjs`, with a stand-in for WebUSB in the page whose
consoles play adbd's side (`tests/page-usb.mjs` over the WebUSB tests'
`tests/fake-adbd.mjs`) and the local server's answers given by the test.

Everything loads by relative paths and the variants are plain files in
`web/variants/`, so `web/` also works from any static host or sub-path:
editing, variants, open, save and export work there, and sending goes over
WebUSB (see Start).

A first visit, in a browser that has kept no draft, opens with Mustard
(`FIRST_VARIANT` in `web/scheme.js`): the theme as the variant is, with
nothing to undo and nothing to ask about before starting from another.
Start from lists the nine in their usual order.

The page remembers the theme, the screen, the overlay, the zoom, whether the
preview plays sounds and which sections are open between reloads (browser
storage; a theme too big for it, such as one with a long video, keeps only
the page state and says so).

### Counting visits

The published site, https://musth.adz.pm/, counts its visits anonymously,
so that it can be seen how the builder is used: how many people opened it,
connected a console, sent a theme or exported one, and how long a visit
lasts. It goes to the owner's own Umami server, `stats.adz.pm`, and nowhere
else (`web/counting.js` is the only code that talks to it). Help says, by
the switch "Count visits anonymously":

> On musth.adz.pm, visits are counted on musth’s own server: that the page was opened, which actions were used (connect, send, export, save, open, a variant, the overview, the guide, put back) and how long it stayed open. The server keeps the country, region and city and the kind of browser, system and device, nothing that names you, and never your theme, files or console.

- **What is sent:** a page view when the editor is ready (the address is
  always `/`; the site the visitor came from, as its origin only, such as
  `https://forum.example`; the browser's language and screen size), and one
  event per action, each at most five times per page load and 15 requests
  in all, the page view included: `console-connected` (`transport`: `usb` or `server`), `theme-sent`
  (`transport`, and `result`: `ok`, `cancelled`, `busy`, `lost` or
  `failed`), `theme-exported`, `theme-saved`, `theme-opened`,
  `variant-picked` (`variant`: the file, such as `2-mustard`),
  `overview-opened`, `guide-opened` (`from`: `console-menu`, `help`,
  `messages` or `offer`), `put-back` (`result`: `ok` or `failed`), and
  `page-hidden` when the page is hidden or closed (`seconds` in the
  foreground since the last such report, rounded to ten with the rest
  carried on; at most four while the page lives, apart from the actions'
  budget, and one more as the page goes; one leave makes one report). So a
  page load sends at most 20 requests, within the service's burst limit.
- **What is never sent:** anything of the theme (its name, colours, files,
  sizes), file names, the console's name, serial or anything read from it,
  text typed anywhere, error messages, the page's query or fragment, or the
  full address of the page the visitor came from. No cookie, and no
  identifier of the page's own.
- **What the server keeps:** Umami sees, as every server does, the
  visitor's address and what the browser says it is. From those it derives
  and keeps the country, region and city, and the browser, operating system
  and device type; the address itself is not stored. It tells visits apart
  by a hash of the address and the browser with a salt it renews each
  month.
- **When nothing is sent:** anywhere but https://musth.adz.pm/ (the local
  server, a copy on another host, a file, the tests: no request is made at
  all), when the browser asks not to be tracked (Do Not Track, Global
  Privacy Control), when `localStorage['umami.disabled']` is set, or when
  "Count visits anonymously" in Help is off (it sets that same key; turned
  off, it holds at once for the visit even if the browser will not keep
  the choice, and Help then says so).
- **It never gets in the way:** nothing waits for it, nothing is retried,
  the first failure ends it for that page load, and the page works the same
  with the server blocked or down. The content security policy allows that
  one origin for connections and nothing else new; the local server's own
  policy keeps connections to itself.

### Overview

`Screen` and `Overview` above the preview switch between the editor's one
screen (the default) and every screen and every window over the screen of
the theme at once (`web/overview.js`). Each tile is a 640×480 frame of the
exact engine, the same frame the preview draws, scaled down to fit:

- The tile under the pointer, or with the keyboard focus, is lifted to the
  console's own size (640×480 CSS pixels, or as much as the area allows)
  above its neighbours, which do not move. The lifted picture lets the
  pointer through, so the tile whose own place is under the pointer is
  always the one that lifts and the one a click opens. When the pointer
  leaves, the tile with the keyboard focus is lifted again. A lifted tile
  stays inside the area, at its corners and when the area scrolls.
- The tiles drift a little, a slow movement by transform only that the
  browser's compositor runs, with no script per frame. The one under the
  pointer and those out of view keep still. They come to rest half a minute
  after the last move of the pointer or a key, and at once when the window
  is in the background, so an overview left open costs next to nothing;
  with reduced motion they keep still.
- It is a simulation: the arrows, Enter, Backspace and M are the console's
  buttons on the focused tile, as in the editor. A key on a tile first makes
  it the editor's current screen. Entering an item goes where the console
  goes, from the main menu into the content list, Applications and so on,
  and moves the focus to that screen's tile. Back returns, and M opens the
  help window, whose tile then has the focus.
- The overview is one Tab stop. Page Down and Page Up (Home, End) move the
  focus from tile to tile: keys the console does not have, so its own stay
  its own. Moving the focus changes nothing in the editor until a console
  key or a click.
- A click on a tile opens that screen (or window) in the editor.
- An edit redraws the tiles: each at most once per frame, within a budget
  per frame, the editor's own tile first (its parts are listed beside), then
  the lifted one, then the others in view; the rest when they scroll into
  view.

### Zoom

`−`, `+`, the percentage, `Fit` and `100%` above the preview; ⌘ or Ctrl with
the mouse wheel and trackpad pinch over the preview; keys `+`, `−` and `0`
(100%). Above 100% the steps are whole numbers (200%, 300%, 400% … 800%) and
the bitmap is scaled nearest-neighbour (`image-rendering: pixelated`), so
every console pixel is a hard square; `Fit` may land between steps; it is
unsmoothed above 100% too and is rounded down to a whole number of screen
pixels per console pixel (on a 2× display 150%, 200%, 250% …), so the
squares are even. Below 100% (down to 25%) the browser's smooth
downscaling is used, which keeps thin lines readable. Wallpaper pictures and
videos are drawn into the same 640×480 bitmap, so they scale the same way.
A zoomed preview larger than its area scrolls; space + drag or the middle
button pans; zooming keeps the point under the pointer in place. Outlines and
the part name are drawn on a separate layer in screen pixels, so they stay
thin at any zoom.

### What undo covers

Every change to the theme: settings, part colours and links, the named
colours (add, rename, change, remove), icon replacements, the sounds and
their settings, wallpaper pictures and videos, the name, starting from a variant and opening a file. Moves of
one slider in quick succession are one step. Not covered: the screen,
overlay, zoom and preview-only switches (page state, not the theme) and
console actions (a theme sent to the console stays sent; `Put back` undoes
that on the console). Undo history starts afresh on reload.

## What the builder sets

- **Controls**: named colours, wallpaper (flat, gradient, or your own image,
  cropped to 640×480 and optionally darkened), typeface and sizes, list look
  (items per screen, padding, radius, focus fill, focus mark left/under/frame,
  item fill, side margin, icons on/off, list width next to box art), main menu
  layout (list, 4×2 grid, a centred row of 3 or 5, or a rail of icons down
  the left with the focused name large beside it), content list layout
  (list, tiles with a picture per system folder, or centred labels; see
  Content grid), header and footer
  (heights, bars, clock position, battery, button hints), icon set (Bootstrap
  Icons or musth's line icons), line width (line icons only), button glyphs
  filled or outlined, tinting, moving background, long names (scroll or wrap) and counter
  auto-hide; per part, its colours, geometry and text placement.
- **Your own icons**: select an icon in the preview and choose `Replace…`,
  or click any icon in the icon library; `Built-in` goes back. An SVG is
  never used as it came: the page reads it with a strict XML reader
  (`web/svg-xml.js`) and builds a new SVG from what it understood, by
  allow-list (`web/svg-rebuild.js`): shapes, groups, fill and stroke and
  their properties, opacity, colours, transforms, viewBox and size, and
  gradients it writes itself. Numbers, path data, colours and transforms
  are parsed and printed again; inline styles and simple style rules are
  read into the same properties; a `use` is expanded, within a budget, so
  the new SVG holds no references but to its own gradients. Text, pictures,
  clipping, masks, filters, markers, patterns, scripts, links and anything
  outside the SVG namespace are left out, and the page says so. The rebuilt
  SVG is the icon everywhere: in the preview, the kept draft, a saved theme
  and the export. A theme saved earlier carries the rebuilt form once it is
  opened. With tinting on, the console recolours an icon to a single
  colour, and so does the preview.
- **Icon library** (key `5`): every icon a theme can supply, grouped by
  screen, with a filter: the ones of the theme's icon set, and every other
  name 2606.0 looks up, which the console otherwise takes from its own set.
  `web/glyphs.js` is generated by `tools/glyph_names.py` from the 2606.0
  frontend source plus the file names of the system icon set in the public
  MustardOS/internal repository (names only; no icon files are copied).
- **Moving background**: Drift or Tide, two built-in loops painted in the
  theme's colours, or your own H.264 MP4 or a set of numbered pictures. The
  page encodes the video itself (the browser's VideoEncoder; recent Chrome)
  and the preview plays it. It costs about 150 KB for a 10 s built-in loop
  plus a 300–350 KB first-frame picture.
- **Preview keys**: `1`–`4` switch screens, `5` opens the icon library,
  `6` the sound library, arrow keys move the focus, Enter, Backspace and `M`
  are the console's A, B and Menu, Esc lets go of the part; long names scroll
  as the console's default does. The preview uses the same layout numbers the
  exporter writes, and plays the theme's sounds as the console would (see
  Sounds).
- **Sounds**: six built-in sets that musth synthesises itself, shaped by
  tune, level, pitch, length, brightness and space; each of the twelve sounds can
  also be your own WAV or silent, in the sound library (key `6`).
- **Preview switches**: the screen title, and the Bluetooth and Wi-Fi icons
  the console shows in the header's status row (before the battery, when its
  Interface Options show them and the radio is on), can be switched on in
  the preview to check a theme with them; a theme cannot switch them on.
  The preview shows them as connected, with a full Wi-Fi signal, and the
  battery at 86 %. On the console a radio that is on but not connected
  shows its "normal" icon in the theme's off colour, and a weak Wi-Fi
  signal weakens the icon's colour towards white; the percentage's width
  moves both icons, since the row is laid out from the right. The content
  grid's reference captures hold this for both radios on with the row on
  the right.
- **Export**: `Export .muxthm` downloads the archive, with the Theme Picker
  picture and the moving background. On the console, put it in an `ARCHIVE`
  folder on the SD card and install it with Archive Manager; it then shows up
  in Theme Picker.
- **Send to console**: builds the archive, installs it as `musth-<name>` in the
  console's theme folder, makes it active the way Theme Picker does, and
  shows a capture of the console screen in the corner of the preview. The
  capture is never pulled as a file: the console's own capture tool writes
  it to `/tmp`, the fixed `readTmp` script prints it back as hex text (which
  a terminal's line ends cannot corrupt), and both transports read that
  stream with a cap (1.5 MB, more than a 640x480 PNG can be) and decode it
  in memory; nothing from the console is written on this computer. The
  script checks the file's size against the cap on the console before it
  prints anything, so what it prints ends by itself even if nobody reads it
  any more (a command on the console is not certain to end when its reader
  goes away). The
  console menu has `Capture console screen`, `Put back` (the theme that was
  active right before this page's first send; a reload starts afresh), one
  `Remove musth-… from the console` item per theme sent from this machine
  (never the active one; each is removed only when you pick it) and `Check
  again`.
- **Variants**: nine starting points in `web/variants/`, each with its own
  main menu layout: Paper (list), Mustard (grid), Noir (row), Rail (icon rail
  with the name beside it), and five picture menus: Marquee (title and icon
  strip), Frost (4×2), Orbit (carousel), Ledger (3 + 5) and Amber (prompt
  list). Three show their content lists as a content grid, each its own:
  Mustard tiles 3 × 2 with labels under, Frost tiles 4 × 2 without labels
  and with the name bar, Noir centred labels, seven rows as a carousel; the
  others keep lists.
  Each has a palette of named colours built in OKLCH with a role for
  every colour, and every part of every screen and window links to one of
  them; see "Variant rules" below.

## The console

Sending, capturing, putting back and removing go through one of two
transports with the same interface (`web/console.js`): the local server's
(`musth/console.py` runs the desktop adb) or WebUSB (`web/adb-transport.js`
over `web/adb.js`, a small adb client written for this page: connection,
streams, shell, and sync push and pull). They are kept from drifting apart
like this:

- **One rules file**, `web/console-rules.json`: the patterns, the shell
  scripts with their placeholders, which pattern each placeholder needs,
  what the exit codes mean, the archive limits, how status output is read.
  Python and JavaScript both read it; neither has its own copy of a script.
  Both fail closed: a value for anything but a listed placeholder, a value
  for a fixed key, or a placeholder the rules do not list is refused.
- **The decisions** (what to put back, when to refuse, what may be removed)
  are small pure functions, `musth/rules.py` and its twin
  `web/console-state.js`, and both must pass the same cases in
  `tests/vectors/console-state.json`, which also lists names and values both
  must accept or refuse.
- **The archive check** (`check_archive` and `web/zipcheck.js`) must give the
  same verdicts on the zips in `tests/vectors/archives/`, and status parsing
  the same results on `tests/vectors/status.json`.
- The WebUSB transport is tested end to end against a fake console
  (`tests/fake-adbd.mjs` plays adbd's side of the USB protocol and runs the
  real scripts in a real shell over a scratch folder).

The rules:

- **Nothing unchecked reaches a shell.** Every value is checked against the
  pattern its placeholder names, by the function that builds the command, so
  no caller can skip it (a sent theme is `musth-` plus lower-case letters,
  digits and dashes; a theme to put back may have any name but no `/`,
  control character, `.` or `..`; a font setting is one digit; temporary
  files are `/tmp/musth-…`), and then placed into the script as one
  single-quoted shell word. Theme files, opened JSON, the address bar and the
  browser's stored records (what to put back) never supply a command; a
  tampered record is refused, not run.
- **An archive is checked before it is pushed**, like muOS's own install
  does: no absolute or `..` paths, no backslashes, NUL or links, a limit on
  files, size and compression, a central directory that agrees with its end
  record and with the local headers (busybox unzip reads those), and it must
  have `version.txt`. PNGs from an opened file are drawn again by the browser
  before they go to the console. When a file is opened (and when the kept
  draft is restored), every picture is decoded first; one that cannot be
  decoded is left out with a note, and one bad picture never stops the
  preview, the thumbnails or the export.
- **A re-send never breaks the active theme**: the new copy is unpacked into
  a hidden folder beside it, checked, and only then swapped in; the old copy
  is put back if the swap fails. The theme is made active only after that.
  The install, apply and remove scripts ignore the hang-up a pulled cable
  (or a closed page) causes, so they finish rather than stop half-way; the
  frontend is started detached (`setsid -f` in muOS's own service script), so
  a hang-up during an apply cannot leave it stopped. Closing the page during
  a send leaves the old copy or the new one, and the active theme unchanged
  unless the apply had already started.
- **Put back** returns the console to the theme it showed right before this
  page's first send, with its font setting, and only while the console still
  shows the theme the builder applied. A reload starts a new chain.
- **Remove** deletes only a `musth-` theme sent from this machine to this
  console (records are kept per console, by adb serial: by the server, or by
  the browser for WebUSB), never the active one.
- **WebUSB asks for a device only when Connect… is clicked**, through the
  browser's own chooser, filtered to adb interfaces; the page never picks a
  device by itself. It does not do adb's key sign-in: a console that asks
  for a key is reported, and the local server is the way to reach it. Every
  wait and every write has a time limit, so a stalled or pulled cable ends
  with a message, never a hung page. Commands use adb's shell protocol when
  the console offers it, as desktop adb does. Actions wait their turn behind
  a running status check. A second tab of the page says that another tab has
  the console. A page shown inside another page (a frame) offers no console
  at all, and the page carries a content security policy that allows only
  its own files (and `data:`/`blob:` pictures and video it makes itself).
- **Replacing someone's theme needs a yes.** A `musth-` folder already on the
  console that was not sent from this browser (or this machine, through the
  local server) is replaced only after the page asks.
- **One install at a time.** The install script takes a lock on the console
  (`/tmp/musth-install.lock`) before it touches the theme folder and lets it
  go on every way out. A second install while it is held is refused and
  changes nothing, and the page refuses Send before pushing anything while
  the console reports an install running; the status line says so. The lock
  names the console's boot and the shell holding it: a lock left by a
  console that lost power or restarted (another boot id), or by an install
  killed outright (its holder gone), no longer counts and is replaced by the
  next install; one older than an hour of uptime is never trusted. While
  its unzip runs, the lock also names that unzip, so one that outlives a
  killed install keeps the lock held until it has finished. Every way out
  of an install removes its upload, and the clean-up of old uploads before
  a push leaves them alone while an install runs. Nothing
  with a fixed name in `/tmp` is written through whatever is there: the
  install's own answer, each asset copy and the screenshot are written
  inside a folder that the script removes and makes afresh, root's alone
  (`mkdir -m 700`, which refuses anything in its way, a link included).
  Nothing is removed recursively: what is at one of those names goes only
  as a name (a file, a link, a FIFO) or, in a folder of root's own, as its
  one known file and then the empty folder. A folder someone else left at
  one of those names is never walked into: until it is removed or the
  console restarts, captures fail with a message that says so, the
  console's own fonts and icons are not read (the preview shows its
  stand-ins and says they were not read), and installs still go through
  without keeping their answer. A folder holding anything at the lock's
  name, `/tmp/musth-install.lock`, is left alone too, and every install is
  then refused with that same message until it is removed or the console
  restarts.
- **A lost answer is settled once the console has finished.** If the answer
  to an install does not arrive (a time limit, a pulled cable, a closed page
  that comes back), the page says so and that it will wait. The note is
  settled only when the console no longer reports an install running: from
  the console's own answer for that install when it kept one (the script
  writes its upload's name and exit code on the way out), otherwise from
  whether the folder is there; the page then says which, once. Uploads left
  in the console's RAM by an install that never ran are cleared before the
  next push.
- **Reserved entries are not themes**: `active` and `override` in the theme
  folder are refused wherever a theme name is taken. (The stock theme,
  MustardOS, can be put back.)
- **What the preview reads from a connected console stays in memory.** Its
  further settings (clock, screen title, battery display, list icons, and in
  System font mode its font sizes and scale, read by the status script) and
  a few of its own files: the system font it uses in System font mode, the
  font of the passcode digits, and the volume and brightness icons of its
  own theme. Each file is copied by the fixed `asset` script from a fixed
  folder to a `/tmp/musth-…` file, read back and removed; the script refuses
  links, files over the size limit (2 MB for a font, 256 KB for an icon)
  and files that do not start like a font or an icon, and the page checks a
  font as it checks your own font and rebuilds an SVG as it rebuilds your
  own icon (only the rebuilt form is kept and drawn).
  Nothing read is put in the theme, the kept draft, an export or a saved
  file, and nothing is sent anywhere. What is read belongs to the connection
  it was read on: when the console is unplugged, forgotten or replaced, all
  of it is dropped at once, and a read that answers later is discarded, so
  one console's files never stand in for another's. A PNG icon is judged by
  its header first (no larger than the console's screen) and kept redrawn
  at the size the preview uses. The copy is never pulled as a path: the
  fixed `readTmp` script prints its size and its bytes as hex text, which
  a terminal's line ends cannot corrupt, and both transports read that
  stream with a cap and decode it, refusing anything that is not exactly
  the size it says; no name or folder from the console reaches this
  computer. A copy a pulled cable leaves in the
  console's `/tmp` is removed by the next read. A note in the messages
  panel says what was read.
- **What is not read, and stays a stand-in.** The icons of the console's
  applications: the preview lists invented applications, and reading the
  console's would need a command that lists what is installed on it, which
  musth does not add (it would bring the owner's own content into the
  page). The terminal's font: reading it would need another fixed path and
  command, which this stage does not add; the terminal overlay says it
  shows a stand-in. Also not read: the language font of font mode 0 and the
  console's own content.
- **The local server listens on 127.0.0.1 only** and every request needs the
  token in the page it serves. Anyone who can log in to this computer can read
  that page, and with it control the console as root over adb; keep that in
  mind on a shared machine.

### The browser's USB permission

WebUSB permission belongs to the page's *origin*: the scheme and host,
without the path. https://musth.adz.pm/ is an origin of its own, but a copy
hosted elsewhere may share its origin with other pages (a sub-path of a
shared host, for example). While the browser keeps the permission, any page
on that origin could reach the console (root over adb) without asking, and
every page on it can read and write the browser storage the page uses. So:

- **The page forgets the console by default** (`USBDevice.forget()`, Chrome
  101 and later): when it is unplugged, when the page is closed or frozen in
  the background, after ten minutes without console actions, when another
  console is chosen instead, and on "Forget this console now". That covers a
  console chosen through Connect that never connected (the desktop adb
  holding it, for example). The next
  session asks through Connect and the browser's chooser again. A permission
  that is not kept cannot be misused after the page has forgotten it.
- **"Remember this console in this browser"** (the console menu, off by
  default) keeps the permission between sessions; while it is on, any other
  page on the same origin could reach the console. In a browser without
  `forget()`, the page says so and how to remove the permission in the site
  settings.
- **Everything read from storage is treated as untrusted**: the theme draft
  goes through the same checks as an opened file, the page state is checked
  key by key (`web/saved.js`), and what to put back is checked again before
  any command; a tampered value is refused, never run.
- Someone who hosts their own copy should give it an origin of its own (its
  own domain or subdomain, with nothing else on it).

## What goes into the archive

```
version.txt                  2606.0
name.txt, credits.txt
musth.json                   the editor settings, to reopen later
font/default.ttf, OFL.txt    the chosen typeface (TTF is loaded directly)
font/panel/default.ttf       the same face with a scaled em square, for list text (see below)
font/panel/grid/default.ttf  the original again, for the main menu grid labels
font/muxcharge.ttf           only with a charging screen font of its own
640x480/scheme/default.ini   every scheme key, so nothing falls back to stock colours
640x480/scheme/muxlaunch.ini main menu grid or row
640x480/scheme/muxplore.ini, muxhistory.ini, muxcollect.ini   list width beside box art; [grid] with a content grid
640x480/scheme/muxapp.ini    only with the labels layout on Applications too
catalogue/Folder/grid/<system or folder>.png, <name>_focused.png   tiles: built-in and your own
catalogue/{Folder,Collection}/grid/default.png, default_focused.png  tiles: the default
catalogue/{Folder,Collection,Application}/grid/default_focused.svg   labels: a transparent focused picture
640x480/preview.png          Theme Picker preview
640x480/image/wall/default.png       with an image wallpaper or a decoration on every screen
640x480/image/wall/<module>.png      one per module of each screen with its own wallpaper (see Wallpapers)
640x480/image/grid/muxlaunch/*.svg   only with a grid or row main menu
glyph/{muxlaunch,muxconfig,muxplore,footer,header}/*.svg     the icon set's icons (.png for your own PNGs)
glyph/LICENSE-bootstrap-icons.txt    with Bootstrap Icons
640x480/image/wall/muxlaunch.mp4, .png   moving background on the main menu, and its first frame
640x480/image/background.mp4, wall/default.png   ... or on every screen
640x480/image/screensaver.mp4        when the moving background is also the screensaver
640x480/image/{bootlogo,charge,reboot,shutdown}.png, <role>.json   only for pictures that are not the console's own
sound/<name>.wav                     the built-in set's or your own; none for a silent one, none at all with sounds off
```

Screens other than these use the system's own glyphs (muOS falls back to
its internal icon set) with the theme's colours.

## Limits

- One resolution, 640×480. Other screen sizes scale the theme, except the
  boot, charge, reboot and shutdown pictures: those are written for 640×480
  only (the console looks for them under its own screen size first), so on
  other screen sizes the console shows its own.
- The console's Glyph Sizes (Configuration › Customisation) win over the
  theme's icon sizes unless left at Default; the page reads them and says
  when they make the console's icons differ from the preview.
- muOS settings win over the theme: whether the screen title, clock, battery
  percentage or network icon show, box art position and size, and the
  selection animation are console settings (Configuration, Interface Options).
- Only the main menu gets the row, rail or pictures. The content lists (and,
  with labels, Applications) can be a grid; the other screens stay lists.
- 2606.0 sizes list text with its "panel" font section, which outside grid
  mode is always 20 px at 640×480 and ignores `FONT_LIST_SIZE`. The export
  works around it with a copy of the font whose em square is scaled so that
  20 px renders at the chosen list size.
- No alternates.
- The boot logo and the charge picture take effect when the theme is chosen
  in Theme Picker on the console and the console is then shut down or
  restarted from its menu, or when the archive is installed on the console;
  Send to console and Put back leave the boot partition alone.
- Moving backgrounds play only when the console's Customisation has Video
  Wallpaper on; otherwise the first frame shows.

## Colours

The colour list (the inspector's Theme view, `Colours`) is a list you manage: add a colour, name it, change it,
remove it. These named colours work as variables. Every part colour, in the
inspector, either uses one of them (pick it by name;
changing that colour then changes every part that uses it) or is the part's
own colour, set with the picker or a hex value. Renaming keeps the links.
Removing a colour that parts use says how many first; they keep the colour
as their own.

Opacity stays per part, where the format has it. The export resolves every
link to a plain value, so the muOS files are the same as with own colours.
In the saved JSON the list is `colors` (`id`, `name`, `value`), links are
`links` (part colour to colour id) and own colours are `overrides`. Files
saved with the earlier fixed palette still open: its roles become named
colours with the same names, and earlier per-part colours become own
colours. Each variant ships its own list, named for its look; loading a
variant replaces the list.

| Part | Own colours | Not separate in the format |
| --- | --- | --- |
| Background | colour, gradient end, the two colours of a moving background | per-screen colours |
| Header bar | bar colour and opacity, title text | border, gradient |
| Clock | text | its own background |
| Battery | normal, charging, low; Wi-Fi/Bluetooth on and off | the percentage text (uses the battery colour); Wi-Fi and Bluetooth are set together here |
| Footer bar | bar colour and opacity | `FOOTER_TEXT` only colours the video player's and games' corner labels; it is on the Video player overlay |
| Button hints | icon and text for all, and per button | the Start hint shares Menu's colours |
| List items | text, fill and opacity, unavailable text, mark and its opacity | fill gradient end (always the screen background); the mark width and side are shared with the focused item |
| Focused item | fill and opacity, text, mark | its own mark width or side |
| List icons | normal, focused | per icon |
| Counter | text, fill and opacity | (border exists, not exposed) |
| Box art area | tint and strength | the picture itself |
| Menu cells | fill, fill bottom, label text, frame and its opacity | frame width (shared with the focused cell) |
| Focused cell | fill, fill bottom, opacity, frame, label text | its own frame width |
| Menu icons | normal, focused | per icon |
| Name label | text, fill, fill bottom, opacity | (border and shadow exist, not exposed) |

Text shadows (`*_SHADOW_*`) exist in the format but need offsets this
builder keeps at zero, so they are not offered.

## Per-part sizes and spacing

Each part's inspector also has the geometry 2606.0 lets a theme set and
actually applies; "auto" values are worked out by the builder and can be
handed back with Auto. Shared keys say so in both editors.

| Part | Radius | Padding | Margin / position | Size | Border |
| --- | --- | --- | --- | --- | --- |
| Background | – | – | – | – | – |
| Header bar | no (square) | title left/right; text top/bottom (shared with clock and battery) | no | height | no |
| Clock | – | left/right; text top/bottom (shared) | left/centre/right | font size | – |
| Battery | – | left/right; text top/bottom (shared) | opposite the clock | icon size ([glyph] HEADER; the header height when 0), Bluetooth and Wi-Fi 3/4 of it | – |
| Footer bar | no (square) | button text top/bottom | no | height | no |
| Button hints | – | spacing; text top/bottom | left/centre/right (12 px plus spacing from the edge) or spread | icon size | – |
| List items | radius (shared with focused row) | left (shared with list icons), right of the text | side margin, top offset | rows per screen; 2 px gap fixed | mark width for rows without focus |
| Focused item | shared radius | as list items | as list items | as list items | mark width |
| List icons | – | left (shared), gap to text | – | icon size | – |
| Counter | yes | one value for all sides | left/centre/right, from side, from top | fits its text | width and colour |
| Box art area | yes | ignored when the console sets a box art alignment, so not offered | list width beside it | console setting | – |
| Menu cells | yes (shared with focused cell) | label from bottom, label sides; icon from top | move across/down, gap | cell size (shared) | frame width (shared) |
| Focused cell | shared | shared | shared | shared | shared frame width |
| Menu icons | – | icon from top (labels under icons) | – | icon size | – |
| Name label | yes | left, right, top, bottom | move across/down | width, height | width and colour |

A border in 2606.0 narrows the inside of a box on all four sides, whichever
sides it is drawn on, so a list mark moves the text right by its width;
the preview does the same.

## Text placement

Every part's inspector has a Text section: where that part's text sits,
with the keys 2606.0 has for it, and a note saying what it does not allow.

| Part | Alignment | Padding / offset | Not possible in 2606.0 |
| --- | --- | --- | --- |
| Screen title | left/centre/right (HEADER_TEXT_ALIGN) | left/right; top/bottom shared with the clock (FONT_HEADER_PAD_*) | vertical alignment |
| Clock | left/centre/right/off (DATETIME_ALIGN) | left/right; top/bottom shared with the title | vertical alignment |
| Button hints | left/centre/right, or spread around/between/evenly (ALIGNMENT) | spacing; text top/bottom (FONT_FOOTER_PAD_*) | spreading keeps icon and text together: each is spread on its own |
| List items and focused item (shared) | content lists only: rows shrink to their names and line up left/centre/right of the screen (CONTENT_ALIGNMENT, CONTENT_SIZE_TO_CONTENT) | text top (FONT_LIST_PAD_TOP, cuts as much off the bottom), right, icon left padding and gap | text alignment in the main menu and settings; FONT_LIST_PAD_LEFT is replaced by the icon paddings and FONT_LIST_PAD_BOTTOM only trims option values |
| Counter | the badge left/centre/right | from side, from top, padding around | the text is always centred in its badge |
| Menu cell labels | – | from bottom, sides | always centred at the bottom of the cell |
| Name label | left/centre/right, or auto (CURRENT_ITEM_LABEL_TEXT_ALIGNMENT) | left, right, top, bottom; move across/down | vertical alignment (centred, top/bottom padding shifts it) |
| Message box | – | top/bottom (FONT_MESSAGE_PAD_*) | always left-aligned, 4 px from the sides |
| Help window, confirm dialog, progress window | – | – | centred titles and options, fixed padding |
| Keyboard | – | – | typed text starts 6 px in from the field's top-left; key labels centred |
| Loading screen | – | band offset (VERBOSE_BOOT_Y_POS) | text is centred across at the top of its band |
| Charging screen | – | band offset (CHARGER_Y_POS) | lines centred |
| Volume and brightness bar | no text | | |
| Passcode digits | – | – | centred in their roller |
| Terminal, video player labels | – | text size (terminal) | fixed places |

Every key also exists per screen in the format (`scheme/<module>.ini`); the
builder writes one value for all screens, except the content list
alignment, which only the content list screens get.

## Overlays

`Over the screen` in the left column draws a window over the preview the
way 2606.0 does; click the window in the preview to inspect it.

| Overlay | Own colours | Geometry | Fixed in 2606.0 |
| --- | --- | --- | --- |
| Message box (toasts, notices) | fill, border, text, success/warning/error border | radius, text padding top/bottom | width (screen − 25), place (5 px above the footer), 2 px border |
| Help window | fill, border/lines, title, text (shared with progress) | radius (shared with progress) | 90% size, dark veil, padding, border widths |
| Confirm dialog | fill, border/lines, title, text, chosen option text and fill, screen dimming (shared with progress) | radius, chosen option radius | 60% width, padding, 1 px border; text shadows not offered |
| Volume and brightness bar (one set of keys) | fill, border, icon tint, track, level (track and level shared with progress) | width, height, from top, radius, track width/height/radius | 2 px border; the icon is the system bar icon |
| Progress window | none of its own: help, bar and dialog keys | – | 80% width |
| Keyboard | fill, border, key, focused key, key text, key borders | radius, key radius | 5/6 × 5/9 size, gaps, border widths; key shadows not offered |
| Loading screen (muxmessage) | fill, text | text band offset from centre | full screen, band a third tall |
| Charging screen | fill, text | text band offset from centre | full screen, band a quarter tall |
| Terminal (muxterm) | background, text | text size (`[terminal] FONT_SIZE`) | the console's monospace font; its own terminal options win |
| Video player (and games' corner labels) | time and status text (`FOOTER_TEXT`); bar track and level shared | – | black boxes at 140 with 4 px corners; footer font; the badge icon is the system one unless replaced |

## Picture main menu

Main menu → Layout: **Pictures** draws the main menu as eight full-screen
pictures, one per item (explore, collection, history, apps, info, config,
reboot, shutdown). The console shows the focused item's picture
(`image/wall/muxlaunch/<item>.png`) over the real list, which stays for focus
and navigation but is made invisible in `muxlaunch.ini` (every list text,
glyph, background, indicator and shadow alpha 0, grid counts 0).

- **Drawn or your own.** Each picture is drawn by musth from a template, or
  replaced by your own picture (other sizes are scaled and cropped to
  640×480). Drawn pictures are never stored: they are drawn again from the
  scene, so changing a named colour redraws all eight.
- **Scenes.** A template is a list of layers (backdrop, backdrop picture,
  rectangle or pill, line, text that is fixed or shows the focused item's
  name or description, item tiles laid out as a row, a sliding strip or a
  4×2 grid with a normal and a focused style, position dots). Each layer is
  a part: click it in the preview, or pick it under "Parts on this screen",
  to set its colours and shape. Icons are the theme's own; fonts are the
  theme's font.
- **Templates.** Choosing one also picks the D-pad pattern that fits it.
  - "Title and icon strip": the focused item's name large, with a line of
    description, over a strip of the eight icons (left and right).
  - "4×2 with description": a panel with a 4×2 grid of labelled tiles and a
    description line.
  - "Carousel": cards in a row, the focused one larger and centred, its
    neighbours cut by the screen edge (left and right).
  - "3 + 5": three large cards above five small buttons, the focused one
    marked, with a caption line (3 on top, 5 below).
  - "Prompt list": a heading line and the eight names one under another,
    the focused one marked with `> `; with a monospace theme font it reads
    like a terminal (up and down).
- **D-pad.** The five patterns the 2606.0 frontend has without a grid
  (`[misc] NAVIGATION_TYPE`): up and down one by one (0), left and right one
  by one (1), 4×2 with up and down jumping a row (2), 4×2 wrapping inside
  each row (4), and 3 on top with 5 below (5). The preview's arrow keys move
  the focus exactly as the console does (`web/scene.js` `navMove`, from
  `muxlaunch.c` and `grid_nav.c`); the inspector warns when a pattern does
  not match the drawing, such as a 4×2 picture with left and right only.
- **Main-menu switches.** Button hints, screen title and footer text can be
  turned off for the main menu alone; they are written into `muxlaunch.ini`
  only. The clock, battery and hints are still drawn live on top.
- **Moving background.** The console plays the video in place of any
  wallpaper, so with a moving background the pictures go to
  `image/static/muxlaunch/<item>.png` with `STATIC_ALIGNMENT=3` (full screen,
  behind the list) and are drawn without their backdrop, so the video shows
  around them. The preview shows the same.
- Text drawn into the pictures does not follow the console's language or
  font setting.
- The menu pictures, drawn or your own, are made by the page (it draws the
  scenes and re-encodes your own), so `tools/export.mjs` refuses a Pictures
  theme instead of passing stored bytes on.

## Wallpapers

The Wallpaper group sets the wallpaper of every screen. Any of these screens
can have its own instead:

| Slot | Writes | Preview screen |
| --- | --- | --- |
| Every screen | `image/wall/default.png` (only for a picture or a decoration) | all of them |
| Main menu | `image/wall/muxlaunch.png` | Main menu |
| Content lists | `image/wall/muxplore.png`, `muxcollect.png`, `muxhistory.png` (the same picture) | Content list |
| Applications | `image/wall/muxapp.png` | Applications |
| Settings | `image/wall/muxconfig.png` | Settings |
| Information | `image/wall/muxinfo.png` | Information |
| Charging | `image/wall/muxcharge.png` | Charging (over the screen) |

- **Kinds.** A slot is "same as every screen" (the default, nothing written),
  a flat fill, a gradient, or your own picture (other sizes are scaled and
  cropped to 640×480; it is stored once in the theme and shared by undo).
  Fill and gradient colours are named-colour slots like every other colour.
  A slot is set from the screen's Background part ("This screen: same as
  every screen / own") or, for Charging, from its overlay; the Wallpaper
  group lists which screens have their own.
- **Decoration.** A wallpaper can carry a decoration drawn into it: lines
  under the header and above the footer, a pill or bar inside the footer
  under the live button hints, a corner text, a frame, and a panel behind
  the list. Each is a part ("Parts on this screen", or click it in the
  preview) with its own named-colour slots. Decorations and fills are drawn
  by the page at export and never stored as pictures; changing a named
  colour redraws them. Your own picture is drawn again by the page at export
  too, so `tools/export.mjs` refuses any screen with a wallpaper of its own
  (fill, gradient, picture or decoration) rather than pass stored bytes on.
- **Lookup.** muOS 2606.0 (`get_wallpaper_path` in `common/ui/image.c`)
  takes `image/wall/<module>.png` first and falls back to
  `image/wall/default.png`, then to the theme's background colour. On
  Applications a content catalogue wallpaper for the focused application
  wins over both.
- **Charging.** muxcharge draws the screen background, then a panel in the
  charger background colour at its opacity with the wallpaper in it, then
  the text band. The wallpaper is tinted with the list's picture recolour
  when its opacity is above 0. The preview draws the same order.
- **Moving background.** With Video Wallpaper on and a theme video, the
  console looks for the video before any picture: `image/wall/muxlaunch.mp4`
  hides the main menu's own wallpaper, and `image/background.mp4` (moving
  background on every screen) hides every own wallpaper, Charging included.
  The preview shows the video there and the inspector says which own
  wallpaper would be hidden. With Video Wallpaper off the pictures show.

## Content grid

Content list → Layout shows Explore's levels of folders (the systems at the
top), Collections and History as a grid instead of a list:

- **Tiles**: columns and rows of cells with a picture each and the folder's
  name under it (or no label, the picture centred).
- **Labels**: one column of centred names, without pictures; with
  "Applications as labels too" the Applications screen gets it as well.
  The console shows the focused cell's focused picture whatever the theme's
  picture opacity says, so musth writes a transparent `default_focused.svg`
  for it. Being an SVG it is found before any PNG the console's own
  catalogue may hold; what still comes first is an SVG there named after
  the folder or system with `_focused`, an app's own grid glyph
  `<icon>_focused`, and on levels of games (with Content Grid Mode on) the
  console's art for the game, which a theme cannot supply. Those then show
  on the focused cell over its name.

The controls set the counts, the cell size (worked out from the counts
unless set), the space between cells, radius, frame, cell fill and where
the label sits; the cells' colours are the parts "Content cells" and
"Focused cell" (click them in the preview). The grid is written as `[grid]`
in `muxplore.ini`, `muxcollect.ini` and `muxhistory.ini` (and `muxapp.ini`),
so the other screens keep their lists. The rules the frontend follows are
written beside the code: `web/tiles.js` (when a level is a grid, how a
cell's picture is found, the D-pad and the window of rows) and
`web/scheme.js` `contentGridLayout` (the numbers).

- **When the console shows it.** A level that holds folders and no games
  is a grid; a level of games only when the console's Content Grid Mode
  (Interface Options) is on, and History likewise. A folder with a `.nogrid`
  file in it stays a list. Applications are a grid whenever the theme gives
  them one. With one column (or one row) and an odd number of cells the
  console turns the grid into a carousel: the focused item stays in the
  middle and the list wraps round it, so a short list shows its items more
  than once; the preview does the same.
- **Pictures.** The console looks a folder's picture up under the folder's
  name (cut at its last dot, without regard to case) and then under the
  catalogue name of the system muOS assigned the folder to ("Game Boy",
  "gb" and "GameBoy" all become "Nintendo Game Boy"), then `default`. musth
  writes a drawn tile for every system of muOS 2606.0's core manifest under
  its catalogue name, so it shows on any folder assigned to that system
  whatever the folder is called, and the default tile; each in the tile ink
  and again in the focused ink as `<name>_focused.png`, which the focused
  cell shows in place of the normal one. The console looks the focused
  picture up on its own (`<folder>_focused`, `<system>_focused`,
  `default_focused`) and uses the normal one only when that finds nothing,
  so every picture gets its focused copy. A tile is the system's kind as a
  Bootstrap icon with a short name, in the theme font. Built-in system tiles
  can be switched off (the whole set is about 770 KB at the default size).
  Pictures the console's own catalogue holds for a folder or system (on the
  SD card) come before the theme's default.
- **Your own pictures.** Type a folder or system name (or `default`) and
  choose a picture: PNG, JPEG or WebP (told by its first bytes; anything
  else is refused before it is decoded), 20 MB at most, drawn again by the
  page at most 384 px on its longer side and kept as that PNG (512 KB at
  most, 64 pictures at most), then drawn again at the tile's size at
  export. A name the SD card or the console could not use is refused with
  the reason: a dot, `/ \ : * ? " < > |`, control or invisible format
  characters, half a character, a name ending in `_focused`, or another
  spelling of a name you already have (the SD card compares names without
  regard to case, and accented letters written apart look the same). Your
  picture replaces the built-in tile of the same name, and is written again,
  byte for byte the same, as `<name>_focused.png` so the focused lookup
  finds it too; the focus shows as the cell's own focused fill and frame
  around it.
- **Name bar.** The focused folder's name can show in a bar of its own,
  above the footer or under the header and counter (`CURRENT_ITEM_LABEL_*`,
  the frontend's bar for it, the same object as the main menu's name
  label). It shows the name as the console shows it (Friendly Folder Names
  included), in the menu label size, centred up and down and cut with dots
  when too long: the frontend never scrolls it. It is drawn over the cells
  and under the header, footer and counter, and the grid makes room for it.
  Its width, height, corners, frame, colours and the name's alignment can
  be set. Useful where the cells show no names, as on Frost.
- **Sizes.** A tile is at least 48 px across and down, and its picture box at
  least 24 px: the space between tiles and the margin round the picture
  give way first. With labels under the pictures the box leaves room for
  two lines of label, or one when two would leave it under 24 px; when even
  one line would, the labels are left out. A name longer than the lines left
  for it still wraps upwards over the picture, as on the console (in 4 × 4
  tiles, up to three lines). The page says so next to the controls when the
  room is down to one line or none.
- **The preview.** The Content list screen shows invented system folders at
  the top of Explore, with the picture each would get by the console's
  lookups, under the names Friendly Folder Names (on by default) gives them
  and in the order Explore sorts those names. "Content list: a
  folder of games" (Preview only) shows a folder of games instead, a list as
  on the console. The arrow keys move the focus as the console's D-pad does.
- `tools/export.mjs` cannot draw the tiles, so it refuses a theme with the
  tiles layout; the labels layout exports from the command line.

## Passcode screen

The Passcode screen (key `4`) draws the screen muOS shows before a protected action
(module muxpass): six digit rollers between the header and footer. Click a
column to edit it.

| Part | Colours | Geometry | Fixed in 2606.0 |
| --- | --- | --- | --- |
| Passcode digits | digits, chosen digit (all columns), chosen row fill, each with opacity | chosen row radius (`ROLL_RADIUS`) | rollers 80 × 320, spread evenly, 24 px line gap; the digits use the console's own font at 32 px |
| Focused column | chosen row fill and opacity, outline and opacity | chosen row radius (`ROLL_SELECT_RADIUS`), outline radius (`ROLL_BORDER_RADIUS`) | outline 2 px, 5 px outside the roller |

The preview draws the digits in a plain sans serif, since the theme cannot
set their font.

## Screens a theme styles

Every screen of 2606.0 that a theme can style is drawn, or is made of parts
that are:

| Screen | Where |
| --- | --- |
| Main menu (list, grid, row, rail) | Main menu screen |
| Content explorer, collections, history | Content list screen (same keys, counter and box art) |
| Settings and every other list, including option lists with values on the right | Settings screen: values use the list text colours and the text padding right and top |
| Applications, Information | Applications and Information screens (list parts as on Settings; the names are examples, the console's own icons are not drawn) |
| Passcode | Passcode screen |
| Messages, help, confirm, volume and brightness, progress, keyboard, loading, charging | Over the screen |
| Terminal, video player and games' corner labels | Over the screen |
| In-game and video player menus | made of list, dialog, keyboard and bar parts already drawn |

Not set by musth, so nothing in the builder changes them: the install
splash picture, screensaver pictures and
slideshows,
the "no box art" picture, per-item static pictures, and the terminal's own
font or background picture.

## Animations

What a 2606.0 theme controls: the moving background (an MP4 video, and so
its speed), the main menu row as a carousel, whether long names scroll or
wrap, and whether the item counter hides after a moment.

Console settings a theme cannot change: selection animation and its style,
screen and dialogue transitions, box art transitions, the fade to black, the
speed and style of name scrolling, reduced motion, Video Wallpaper on or
off, the screensaver type and speed.

In the format but not used by 2606.0: the `[animation]` keys
(`ANIMATION_DELAY`, `_REPEAT`, `_FOREGROUND`, `_POSITION`, `_ALPHA`) and
`ANIMATED_BACKGROUND` / `RANDOM_BACKGROUND` are read and then ignored.

## Boot, charge, reboot and shutdown pictures

Four pictures are shown outside the menus. Each is the console's own (the
default, nothing written), drawn by musth from the theme (the theme name or
your own text, a line and a caption in the theme font and colours, a scene
like the decoration, so a named colour change redraws it), or your own
picture. They are under "Over the screen" (Boot logo, Reboot, Shutdown,
Charge at boot), and listed together in the Theme view.

What the console does with them (internal `script/var/theme.sh` at
2606.0_Andromeda, `mux/quit.sh`, `package/theme.sh`, frontend
`module/musplash.c`):

| Picture | Written as | Used by the console |
| --- | --- | --- |
| Boot logo | `640x480/image/bootlogo.png`, `bootlogo.json` | `UPDATE_BOOTLOGO` composites the PNG onto the `bootlogo.json` colours with ImageMagick and writes it as a 24-bit BMP3 to the boot partition (`bootlogo.bmp`), which the bootloader shows and the frontend shows again at start-up. A theme without one gets the console's own logo copied there |
| Charge at boot | `640x480/image/charge.png`, `charge.json` | The same, to `bat/battery_charge.bmp`, shown by the bootloader while the console charges switched off. Without one the console copies the boot logo |
| Reboot, Shutdown | `640x480/image/reboot.png`, `shutdown.png` and their JSON | `SHOW_SPLASH` (musplash) draws the PNG over the JSON colours while the console restarts or switches off; read straight from the theme, nothing is converted |

`UPDATE_BOOTLOGO` runs when a theme is installed from an archive, and at the
next restart or shutdown from the menu after a theme was picked in Theme
Picker (Theme Picker leaves `/tmp/btl_go`; `mux/quit.sh` acts on it). The
page's Send to console sets the theme the way Theme Picker does but does not
leave that file, so the boot partition only changes with the next Theme
Picker choice or archive install. The previous logo is not kept anywhere: the
console works the boot logo out again from whichever theme is active.

The page always writes a 640×480 PNG it drew or encoded itself (your own
picture is drawn again through a canvas when chosen and at export); the
command-line export refuses these pictures. ImageMagick keeps the size of the
PNG it is given, so an exact 640×480 keeps the BMP the size the bootloader
expects. musth never writes a BMP. The pictures are written for 640×480
screens only: `theme.sh` looks under `<theme>/<width>x<height>/image` and then
`<theme>/image`, and musth writes only the first for 640×480.

## Sounds

The twelve sounds `common/platform/audio.c` loads: navigate, confirm, back,
option, error, info_open, info_close, keypress, muos, startup, reboot,
shutdown, written as `sound/<name>.wav`. The console plays them only when its
Navigation Sound (Configuration › Customisation) is set to Theme; on a new
console it is Disabled.

**Built-in sets.** musth makes six sets itself (`web/sfx.js`), each of all
twelve sounds as a family: navigation short and quiet, a key press shorter
still, confirm and back as a rising and a falling pair, an error lower and
softer rather than harsh, help opening as a rise and closing as a fall, and
short start-up, reboot and shutdown signatures. Nothing is recorded or
sampled: every sound is synthesised from oscillators, envelopes, noise from a
seeded generator and simple filters.

| Set | Its voice | Its own tune |
| --- | --- | --- |
| Tick | noise bursts through a resonant band-pass, with a small damped body | Ratchet: clicks that speed up into two rung clacks, or slow down into a knock |
| Soft | sines with a touch of the second and third harmonic, each rising a semitone and a half into its pitch | Bloom: a chord that opens note by note |
| Chip | band-limited pulse waves stepping in frames of 1/60 s, a 15-bit noise register; chords are fast arpeggios | Fanfare: a four-note fanfare with an echo; shutdown slides two octaves down |
| Wood | a marimba bar (modes 1 : 3.93 : 9.24) and hollow wood blocks | Steps: a phrase that lands on a chord |
| Glass | inharmonic bell partials with a slightly detuned twin that beats slowly | Chime: rising bells that settle on a sixth |
| Air | noise through a moving band-pass, with a soft whistle on its centre | Breath: swishes that glide between the notes |

**Tunes.** Start-up, reboot, shutdown and the confirm and back pair are
tunes: notes and their timing, which any set plays in its own voice. There
are nine (the six above and Echo, Abacus and Beeper), and no two share a
melody (the same intervals, in any key) or a rhythm (as many notes, every gap
within 20 %) in any of those five sounds; the nine variants each have their
own. The other seven sounds belong to the set.

Every set plays every tune whole:
- **Register.** On a set other than the one it was written for, a tune
  moves by whole octaves to where most of its notes fall in that set's
  range (its melody and rhythm stay the same).
- **Ties.** A tie is a glide on Air and Chip. On the sets that cannot glide
  (Soft, Wood, Glass, Tick) it is a run of quieter notes a minor third apart,
  ending on the tied note.
- **Tick.** On a tune other than its own Ratchet, Tick rings every click a
  little so the melody carries.

The tests hold all 54 pairs of set and tune to the same rules as the
variants.

The controls shape the whole set at once, as line width does the icons:
**Tune**, **Level** (−18 to 0 dB), **Pitch** (±12 semitones), **Length**
(50–200 %, every decay and ring), **Brightness** (the tone and a low-pass from
2.8 to 8.4 kHz) and **Space** (a small room; navigate, key press and option
get little of it, so a roomy set still scrolls cleanly). Each sound has a
longest length (navigate 0.2 s, key press 0.12 s … start-up 1.6 s); Length
and Space stop there with a fade over the last quarter: at the defaults 2 of
the 72 sounds of the six sets reach it, at Length 200 35, at Space 100 45. At
the top of Level, Tick's sharp clicks meet the −1 dBFS ceiling, so the last
dB or two of Level make little difference there.

Each sound is held to the same craft:
- **Loudness as a handheld hears it.** Every sound is matched on the
  loudest 50 ms of what a small speaker plays: a second-order high-pass at
  800 Hz (Q 0.9), a second-order low-pass at 7 kHz and the ear's A-weighting
  (over that band a first-order high-pass at 738 Hz). Each sits at the set's
  level, navigate and option 3 dB lower and key press 5 dB lower, so a low
  error is not the sound that vanishes.
- every sample under −1 dBFS;
- a fourth-order high-pass at 280 Hz (little energy where a handheld's
  speaker only rattles, and no DC);
- nothing piercing (pitches above 4 kHz rise ever more slowly, partials
  above 6 kHz are softened);
- raised-cosine fades, so the first and last samples are zero.

`Sounds on` off writes no sound at all.

The synthesis is plain arithmetic, so the same settings give the same bytes
in every engine: sine, exp, log, square root, powers, floor, round, abs, min
and max are all the file's own, written with plain operators (the standard
leaves the last bit of most maths functions to the engine).
`tests/sounds.test.mjs` reads `web/sfx.js` as tokens:
- no identifier or string may name `Math`, the global object
  (`globalThis`, `window` and the like) or a way round to them;
- it refuses the `**` operator and dynamic imports;
- its only import is the sound names.

As a second line, the checksums of every sound for 75 settings (each set's
defaults and far ends, every variant, every set with every other tune) are
checked in Node, in Chrome and Firefox (on CI, both required there) and in
JavaScriptCore (`jsc`, where it is found, as on macOS). Web Audio only plays
them.

**What is exported.** Built-in sounds are made again at export, by the page
and by `tools/export.mjs` alike; the theme file and the kept draft hold only
the choices (`sound`: on, set, the controls, the silent ones). A theme file
from before built-in sets opens as it was: its own WAVs, no set. They are
16-bit mono PCM at 22050 Hz, exactly half the console's 44100 Hz:
`Mix_LoadWAV` converts each chunk to the output (44100 Hz stereo, 32-bit
float) when it loads, resampling by an exact 2:1 with SDL's own filter and
copying the one channel to both. The energy of every sound lies under 8.4
kHz (at most 0.2 % above 8 kHz in a bundled sound; the Chip pulses' aliases
sit at 9–10 kHz, 20 dB and more under the note), well inside what 22050 Hz
holds. A bundled variant's twelve sounds weigh 175–330 KB, stored
uncompressed like every WAV.

**Your own files.** Optional WAVs for any of the twelve, from the sound
library: SDL_mixer converts any plain PCM file to the console's output; the
page accepts PCM 8, 16, 24 or 32-bit and 32-bit float, mono or stereo, 8000
to 96000 Hz, at most 5 seconds (the console waits at most that long for the
reboot and shutdown sounds) and 1 MB, and says why a file is refused.

Every own sound is rebuilt by the page, whether it was picked with the file
chooser or came in an opened theme file: the console gets a canonical WAV
this page wrote (one format chunk and one data chunk, 16-bit PCM at the
file's own rate and channels, nothing before or after the data), never the
bytes it was given. A file with two format chunks, a compressed format or a
sound that cannot be rebuilt within the limits is refused with the reason.
WAVs are stored in the archive without compression; nothing in an archive
musth writes is packed past 100:1, so neither muOS's own install check
(1000:1, `script/var/zip.sh`) nor musth's (200:1) can refuse it.

**Sound library** (key `6`): the twelve sounds grouped by when the console
plays them, each with when it sounds in plain words, its waveform in the
theme's colours, its length, a play button and what the console gets:
`Built-in`, `Your file…` or `Silent` (no file: nothing plays). Click a row
to replace its sound with a WAV; Space on a row plays it. `Play all` plays
them in turn.

**The preview plays them.** With `Sound on` (above the preview; remembered
with the page), the preview plays what the console would: arrows are the
D-pad, Enter is A, Backspace is B, `M` is Menu, and windows shown from Over
the screen sound as the console does when it shows or leaves them. A moves
from the main menu into its screens and B back out, as on the console.
Nothing plays until a key is pressed or something is clicked; if the browser
still holds sound back, the page says so and plays nothing rather than a
burst later. It sounds only where the console does:

- **Arrows.** An arrow sounds, and moves the preview's focus, only where the
  console's would step: up and down on every list; left and right on a main
  menu laid out as a grid, row or rail, and on picture menus as their D-pad
  pattern moves; never on the content, applications, settings and
  information lists, which ignore them. On the passcode screen every arrow
  sounds: up and down change a digit, left and right move between digits.
- **Passcode.** A plays done for the code shown when the screen opens, and
  the error once a digit has been changed.
- **Dialogues.** A confirm dialogue opens with No focused, as the preview
  draws it. Up and down move between No and Yes, with navigate, and A then
  answers with confirm for Yes or help-closes for No. The preview's drawing
  keeps No focused.
- **Not reached in the preview:** option (no preview screen has values; it
  plays from the library).

Where the preview simplifies:
- Menu on the content list opens the console's actions dialogue, which
  sounds the same as the help window the preview shows.
- B on the passcode screen returns the preview to the main menu. The console
  returns to whatever asked for the code.

When the 2606.0 frontend plays each (tag `2606.0_Andromeda`; every one of
the twelve is played somewhere):

| Sound | When | Where in the frontend |
| --- | --- | --- |
| navigate | the D-pad steps the focus: up and down in lists, every arrow on a grid main menu or as the D-pad pattern moves, a dialogue's buttons (one axis), keyboard keys, passcode digits; B on the main menu, which moves to the first item. Silent where an arrow does nothing (left and right on a list) | `module/muxshare.c` gen_step_movement, `muxlaunch.c` list_nav_move and handle_left/right, `common/ui/navigation/list_nav.c`, `common/ui/dialogue.c` dialogue_handle_dpad, `osk.c` key_up…, `muxpass.c` |
| confirm | A opens an item; yes in a dialogue; A on a keyboard field | `muxlaunch.c`, `muxplore.c` process_load, `muxconfig.c`, `muxapp.c`, `muxinfo.c` handle_a, `dialogue.c` dialogue_play_dismiss |
| back | B leaves a screen (not the main menu, not the boot passcode); the keyboard closes | `muxplore.c`, `muxconfig.c`, `muxapp.c`, `muxinfo.c`, `muxpass.c` handle_b, `osk.c` close_osk |
| option | left and right change a setting's value; the keyboard's layout key | `common/ui/nav.c` move_option, `osk.c` key_swap |
| error | something that cannot be done: a wrong passcode, a game-only action on a folder, a full text field | `muxpass.c` handle_a, `muxplore.c` handle_x / handle_y, `osk.c` key_space, … |
| info_open | Menu opens the help window or an item's information | `muxlaunch.c`, `muxplore.c`, `muxconfig.c` handle_help, `muxshare.c` show_content_information |
| info_close | the help window or a message closes; no or B in a dialogue | `muxshare.c` handle_msgbox_dismiss, `dialogue.c` dialogue_play_dismiss |
| keypress | a key, backspace or space on the on-screen keyboard | `osk.c` key_backspace / key_space, `muxnetprofile.c`, `muxrtc.c` |
| muos | the right passcode; something removed (a theme, an archive, a screenshot, a collection or history entry) | `muxpass.c` handle_a, `muxtheme.c`, `muxarchive.c`, `muxshot.c`, `muxcollect.c`, `muxhistory.c` |
| startup | once per boot, only with Startup Chime on (Customisation; off by default) and no boot passcode | `module/muxfrontend.c` init_audio |
| reboot, shutdown | with the reboot or shutdown picture, before the console restarts or switches off; it waits for the sound, 5 s at most | `muxfrontend.c` module_exit, `common/platform/audio.c` play_sound_wait |

**Hearing them on the console.** Set Configuration › Customisation ›
Navigation Sound to Theme (and Startup Chime on, to hear start-up), choose
the theme in Theme Picker, then: the D-pad anywhere (navigate), A on a main
menu item (confirm), B in a list (back), left or right on a value in
General Settings (option), Menu (help opens) and B (help closes), a wrong
passcode (error) and the right one (done) on a passcode screen, typing in
Wi-Fi network's keyboard (key press), Reboot or Shutdown on the main menu,
and a restart for start-up. The page reads no sound setting from the
console: Navigation Sound is not among what its status check reads.

## Fonts and icons

Fonts are SIL Open Font License 1.1, each with its `OFL.txt` in
`web/fonts/<id>/`. To add one: put a static (not variable) TTF and its licence
in a new folder there and add a line to `web/fonts.js`. No conversion is
needed; 2606.0 reads TTF from a theme's `font/` folder.

Two built-in icon sets, a theme choice (`Icons` › `Icon set`):

- **Bootstrap Icons** (https://github.com/twbs/icons, MIT, © The Bootstrap
  Authors), the set the nine bundled variants use, and the icons of the
  content grid's drawn tiles. Only the icons used are
  shipped, as path data in `web/icons/bootstrap.js`, generated by
  `tools/bootstrap-icons.mjs` from the release pinned with its SHA-256 sums
  in `tools/bootstrap-icons.txt` (1.13.2); the licence is
  `web/icons/LICENSE-bootstrap-icons.txt`, and an exported theme carries it as
  `glyph/LICENSE-bootstrap-icons.txt` and names it in `credits.txt`. To
  regenerate, fetch the release once (`curl -LO` the tarball URL in the list)
  and run `node tools/bootstrap-icons.mjs bootstrap-icons-1.13.2.tgz`; it works
  offline, checks every sum, and refuses SVG features it does not convert.
  The same run writes the editor's own icons (the list after the line
  `editor`) to `web/icons/editor.js`, under the same licence; those are the
  page's and never go into a theme.
  Drawn for musth on Bootstrap's shapes, and credited as such: the A, B, X,
  Y, Z, Menu and D-pad button marks (`BUTTON_MARKS`; Bootstrap letters only
  C, H, P and R in circles) on its own circle, to the weight of its letters;
  the Bluetooth rune as a 1-unit line (`BLUETOOTH_RUNE`; Bootstrap's only
  Bluetooth icon is a solid lozenge); and the battery levels between empty,
  half and full, `battery-full`'s outline with a bar like its own. Which
  icon fills which slot is `BOOTSTRAP_MAP` in `web/icons.js`; `CENTRING`
  holds the measured offset that centres an icon whose ink is not centred
  (Reboot's `arrow-clockwise`), applied to its placement, not its paths.
- **musth line icons**, drawn for this project (`web/icons.js`), stroked at
  the theme's line width. A theme file without an icon set (every file saved
  before there was a choice) uses these and exports exactly as before.

When the list text size is not 20 px, the export also writes a copy of the
font with a changed em size for list text (`font/panel/default.ttf`). That is
a modified font, so it gets its own family name (`musth panel <n>`) instead
of the original one, which the OFL reserves for some fonts (Lato, Varela
Round), and the theme's `credits.txt` says it is a modified copy under the
OFL. The console reads the file, not the name.

**Your font.** "Your font…" in the Font section takes a TTF or OTF (at most 2
MB and 12000 glyphs; it must be a single sfnt with the tables the console's
renderer, LVGL tiny_ttf on stb_truetype, needs). It is used in the preview,
written as `font/default.ttf` with the list copy renamed `musth panel own`,
and named in `credits.txt` as the theme author's own; its licence is the
author's business and musth does not bundle it. It is kept once in the theme
and shared by undo steps, and counts towards what the browser keeps.

**Fonts are passed through.** Pictures and sounds are drawn or rebuilt by the
page, but a font cannot be: it reaches the console byte for byte, and the
console runs it through stb_truetype, which says of itself "no security
guarantee, do not use on untrusted font files". So:

- every own font must pass a strict check of everything stb_truetype reads:
  no duplicate or overlapping tables, table checksums (head excepted: many
  shipping fonts carry a head checksum no tool agrees with), head, hhea,
  maxp, hmtx, loca and every glyph (contours, flags, coordinates, composites
  without cycles), or the CFF indexes (CID-keyed CFF fonts are refused),
  the character map stb_truetype picks (every glyph it can return exists),
  kern and GPOS offsets and counts, `numberOfHMetrics` within the glyph
  count, and a sane line height for the em size;
- every own font must also be quick enough to draw: the work of drawing
  each character the page may draw, at the largest size it draws text, is
  estimated from the outlines, TrueType or CFF (`web/exact/stbtt.js`
  `fontDrawWork`), and a font past the limit for one letter or for all of
  them is refused (the console would take seconds per letter). The bundled
  fonts come in at a quarter of it or less;
- a font picked in the page with the file chooser is taken after the check;
- a font inside an opened theme file, or in the draft the browser kept, is
  not taken silently: the page asks, naming the font, and leaving it out is
  the default (keep it only if you trust where the file came from). For the
  kept draft the answer holds for the browser tab, by a hash of the font
  bytes: a reload in the same tab does not ask again, a new tab or a draft
  whose font changed does; the structural check runs on every load;
- `tools/export.mjs` refuses an own font unless given `--accept-own-font`
  (and, the same way, your own PNG icons unless given `--accept-own-icons`:
  the page draws those again, the command line cannot).

Drawing the console's way is bounded as it goes: the glyph rasteriser
counts its work inside its loops and leaves out a letter past its limit,
the SVG port does the same for an icon (the browser draws one past its
limit, with a note), and one redraw of the preview stops after 1.5 seconds of drawing (the
letters it had no time for come in the next frame). A font that keeps a
redraw over its time is shown in a stand-in font from then on, with a
note; the browser is not given it either, as it can be as slow there.

A theme that fails to draw does not lock the page: if the kept draft throws,
takes more than 5 seconds to draw, or froze the page the last time, the page
starts from a built-in theme and offers the draft as a file.

**Charging screen font.** `font/muxcharge.ttf`: the charging screen draws its
lines with the sectionless font lookup, which asks for the module's name
before `default` (`common/ui/font.c` `find_theme_font`), so this file wins
there and nowhere else.

A theme font shows only when the console's Font Picker (Configuration ›
Customisation) is set to Theme; the page says so when a connected console is
set otherwise.

Not offered: a box art placeholder switch. 2606.0 looks for the placeholder
only in the active theme (`module/muxshare.c` `resolve_none_box_fallback`)
and leaves the box empty when the theme has none, so a musth theme already
shows nothing there.

## Licence

The code is MIT (`LICENSE`). The bundled fonts are under the SIL Open Font
License 1.1, each with its licence file beside it in `web/fonts/<id>/`, and
so are the fonts the tests use, unmodified, in `tests/fonts/<id>/`, except
`tests/fonts/musth-cff/`: two small fonts made for the tests
(`tools/exact/cff-test-font.py`), under the code's licence.
`web/exact/` re-implements rules of LVGL (MIT) and stb_truetype (public
domain), whose notices are in `web/exact/LICENSE-LVGL.txt`, and of plutosvg
and plutovg (MIT), whose notice is in `web/exact/LICENSE-plutovg.txt`.
Portions of this software are copyright © The FreeType Project
(www.freetype.org). All rights reserved. They are used under the FreeType
License (`web/exact/FTL.txt`).
`tests/vectors/exact-svg-bootstrap.json` keeps a few Bootstrap Icons
(https://github.com/twbs/icons, MIT) as test inputs, with their licence.

## Tests

```sh
node --test 'tests/*.test.mjs'
python3 -m unittest tests.test_server
(cd docker/server && go vet ./... && go test ./...)
```

`tests/exact.test.mjs` checks the console-exact drawing against reference
output of the C originals (stb_truetype 1.26, LVGL 8.4, plutosvg 0.0.8 and
plutovg 1.3.3) kept in
`tests/vectors/exact-*.json`. The SVG vectors cover the built-in icons and
a few filled Bootstrap Icons (evenodd fills, arcs, several paths, circles).
`tools/exact/make-vectors.sh` rebuilds them (it needs a C compiler and
fetches the pinned sources and icons); the test runs it too and is skipped
where no compiler is available.

The exported pictures must not change: the same test holds `web/compose.js`
to main's renderer and, in the browser build named in
`tests/vectors/picture-exports.json` (canvas text differs between builds),
exports every variant and a set of edited themes covering each picture
kind and compares every PNG with main's (`tools/picture-exports.mjs`).
Elsewhere, CI included, that comparison is skipped. What runs everywhere is
the record of drawing operations: `tools/picture-ops.mjs` draws every
exported picture of the same themes in Node with a canvas that only writes
down each call and setting (`web/pictures.js` through `web/compose.js`),
and the test compares that with `tests/vectors/picture-ops/`, one text file
per theme. The same files hold the archive the export assembles from the
pictures (`web/pictures.js` `exportMedia` and `exportEntries`, run as the
page runs them): which file holds which picture and in which format, and
every other file by size and hash. A change that moves anything in an
exported picture or archive regenerates those files in the same commit
(`node tools/picture-ops.mjs web tests/vectors/picture-ops`), so its diff
shows what moved.

`tests/grid.test.mjs` holds the content grid: its scheme keys, the
pictures' paths and how names are matched, the limits, the preview frame in
Node, and exports of themes without the grid, which must be exactly what
main exported before the grid existed (`tests/vectors/no-grid-exports.json`,
made by `tools/no-grid-exports.mjs` from main's `web/`).

`scripts/check-image.sh http://127.0.0.1:8080 http://127.0.0.1:8081` checks a
running image from outside: status, headers, MIME types, the ETag, `/healthz`,
404s and a 405, and that the health port serves only `/healthz`.
`scripts/rehearse-release.sh` runs the tests, builds, runs, checks and scans
the image from the committed files, without pushing.

### Variant rules

The bundled variants are held to rules the tests check on the theme data
(`tools/variant-rules.mjs`, `tests/vectors/variant-design.json`): every
colour comes from the variant's palette, and each named colour is the OKLCH
colour its design names; every text, icon and indicator clears its contrast
floor (4.5:1 for text, 3:1 for quiet or large text and for icons and
indicators) against what is really behind it; the focused row differs by
lightness; rows fill the list; text sizes come from the variant's type scale
and sizes, paddings and radii are on its unit; text sits on the optical
middle of its row and bars; the counter clears the box art; the eight
picture-menu states differ only where the focus is. Icons: one set
(Bootstrap Icons) for every slot of every variant; sizes on its 16-unit grid
(whole pixels per unit; half units only for solid button discs); no icon
larger than the box the layout gives it (row, cell or tile); each icon's ink
centred on its label's cap height within a pixel, and each drawn button
mark centred in its circle within a quarter unit; equal weight within every
row, the status row included (stroke width of outlines, or the share of the
box a solid disc fills, at most 1.35 apart); and no detail that fades at the
size drawn (every piece of an icon reaches 60 % coverage somewhere, and
every counter or mark cut out of a solid shape stays 60 % open somewhere). The
shipped path data is checked against hashes pinned beside the source files.
`tools/icon-geom.mjs` measures the paths without a browser.

`node tools/sounds.mjs --out DIR` writes every built-in set and every
variant's sounds as WAVs, with a waveform and spectrogram of each and a page
of their lengths, levels and spectra; `--sums tests/vectors/sound-sums.json`
records the checksums the tests hold the sounds to, after a deliberate change
to a sound. The sound tests render them again in Chrome, in Firefox over WebDriver
BiDi and in JavaScriptCore's `jsc` (`tools/engines.mjs`), each when it is
found (`$MUSTH_FIREFOX`, `$MUSTH_JSC`); CI has Chrome and Firefox and
requires both.

`node tools/polish.mjs --out DIR` draws every screen and window of every
variant with the page's renderer at 640×480 and writes the PNGs, 1× and 3×
contact sheets and the layout numbers, using a Chromium-based browser it
finds (Playwright's cached headless shell, Chromium or Chrome; or
`$MUSTH_CHROME`) over the DevTools protocol, with nothing to install.
`tools/polish.mjs zoom` and `ink` enlarge a crop of a render and measure
where its ink is.

`tools/export.mjs` exports a theme JSON from the command line (without the
preview image). It renders the built-in sounds as the page does, to the same
bytes (see Sounds). It cannot draw or re-encode pictures, so it refuses a theme
with own pictures, drawn pictures, own wallpapers or boot pictures. Two kinds
of media it can only pass on as they are need a flag that says you accept
them: a font of the theme's own (`--accept-own-font`, see Fonts and icons)
and your own PNG icons (`--accept-own-icons`; the page draws those again).
