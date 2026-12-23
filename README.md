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

Sending to a console needs `adb` (Android platform-tools) and a muOS console
with adb over USB enabled. The server looks for adb in `$MUSTH_ADB`, then
`PATH`, then the usual Android SDK locations.

## What it does

- **Controls**: colours (background, text, muted, accent, focused item and
  text, item fill, header and footer bars, icons), wallpaper (flat, gradient,
  or your own image, cropped to 640×480 and optionally darkened), typeface and
  sizes, list look (items per screen, padding, radius, focus fill, focus mark
  left/under/frame, item fill, side margin, icons on/off, list width next to
  box art), main menu layout (list, 4×2 grid, a centred row of 3 or 5, or a
  rail of icons down the left with the focused name large beside it),
  header and footer (heights, bars, clock position, battery, button hints),
  icon line width.
- **Preview**: 640×480 canvas, keys `1` `2` `3` switch screens, arrow keys move
  the focus. The preview uses the same layout numbers the exporter writes.
- **Export**: `Export .muxthm` downloads the archive. On the console, put it in
  an `ARCHIVE` folder on the SD card and install it with Archive Manager; it
  then shows up in Theme Picker.
- **Send to console**: builds the archive, installs it as `musth-<name>` in the
  console's theme folder, makes it active the way Theme Picker does, and
  captures the console screen next to the preview. `Put back` returns the
  console to the theme it had before the first send; `Remove sent themes`
  deletes only the `musth-` folders sent from this machine.
- **Variants**: four starting points in `variants/`, one per main menu
  layout (Paper: list, Mustard: grid, Noir: row, Rail: icon rail with the
  name beside it), loaded from the Variant list. `Save JSON` / `Open JSON` keep your own.

## What goes into the archive

```
version.txt                  2606.0
name.txt, credits.txt
musth.json                   the editor settings, to reopen later
font/default.ttf, OFL.txt    the chosen typeface (TTF is loaded directly)
font/panel/default.ttf       the same face with a scaled em square, for list text (see below)
font/panel/grid/default.ttf  the original again, for the main menu grid labels
640x480/scheme/default.ini   every scheme key, so nothing falls back to stock colours
640x480/scheme/muxlaunch.ini main menu grid or row
640x480/scheme/muxplore.ini, muxhistory.ini, muxcollect.ini   list width beside box art
640x480/preview.png          Theme Picker preview
640x480/image/wall/default.png       only with an image wallpaper
640x480/image/grid/muxlaunch/*.svg   only with a grid or row main menu
glyph/{muxlaunch,muxconfig,muxplore,footer,header}/*.svg     line icons
```

Screens other than those three use the system's own glyphs (muOS falls back
to its internal icon set) with the theme's colours.

## Limits

- One resolution, 640×480. Other screen sizes scale the theme.
- muOS settings win over the theme: whether the screen title, clock, battery
  percentage or network icon show, box art position and size, and the
  selection animation are console settings (Configuration, Interface Options).
- Only the main menu gets the grid or row; other screens stay lists.
- 2606.0 sizes list text with its "panel" font section, which outside grid
  mode is always 20 px at 640×480 and ignores `FONT_LIST_SIZE`. The export
  works around it with a copy of the font whose em square is scaled so that
  20 px renders at the chosen list size.
- No sounds, boot logo, charging or shutdown images, alternates, or per-screen
  wallpapers.

## Fonts and icons

Fonts are SIL Open Font License 1.1, each with its `OFL.txt` in
`web/fonts/<id>/`. To add one: put a static (not variable) TTF and its licence
in a new folder there and add a line to `web/fonts.js`. No conversion is
needed; 2606.0 reads TTF from a theme's `font/` folder.

The icons are drawn for this project (`web/icons.js`) and ship with it.

## Tests

```sh
node --test tests/
python3 -m unittest discover -s tests
```

`tools/export.mjs` exports a theme JSON from the command line (without the
preview image).
