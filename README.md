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
  icon line width and tinting, moving background, long names (scroll or
  wrap) and counter auto-hide.
- **Click to edit**: hovering the preview outlines the part under the mouse;
  a click opens a small editor next to it with only that part's controls
  (kept in sync with the left panel). Esc or a click elsewhere closes it.
- **Your own icons**: click any icon in the preview and choose an SVG or
  PNG; `Built-in` goes back. SVGs are cut down to what the console draws
  (no text, filters, masks, patterns, style blocks or external links) and
  are only ever shown as images. With tinting on, the console recolours an
  icon to a single colour, and so does the preview.
- **Moving background**: Drift or Tide, two built-in loops painted in the
  theme's colours, or your own H.264 MP4 or a set of numbered pictures. The
  page encodes the video itself (the browser's VideoEncoder; recent Chrome)
  and the preview plays it. It costs about 150 KB for a 10 s built-in loop
  plus a 300–350 KB first-frame picture.
- **Preview**: 640×480 canvas, keys `1` `2` `3` switch screens, arrow keys move
  the focus; long names scroll as the console's default does. The preview uses the same layout numbers the exporter writes.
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
glyph/{muxlaunch,muxconfig,muxplore,footer,header}/*.svg     line icons (.png for your own PNGs)
640x480/image/wall/muxlaunch.mp4, .png   moving background on the main menu, and its first frame
640x480/image/background.mp4, wall/default.png   ... or on every screen
640x480/image/screensaver.mp4        when the moving background is also the screensaver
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
- Moving backgrounds play only when the console's Customisation has Video
  Wallpaper on; otherwise the first frame shows.

## Per-part colours

Every colour a part draws that 2606.0 lets a theme set on its own can be
changed in that part's quick editor. Until then it follows the palette
(shown as "= Accent" and so on); a changed colour shows "Link to …" to
follow the palette again, and "Link all back" in the left panel resets
them all. Saved JSON, variants and exports keep them under `overrides`.

| Part | Own colours | Not separate in the format |
| --- | --- | --- |
| Background | colour, gradient end (palette) | per-screen colours |
| Header bar | bar colour and opacity, title text | border, gradient |
| Clock | text | its own background |
| Battery | normal, charging, low; Wi-Fi/Bluetooth on and off | the percentage text (uses the battery colour); Wi-Fi and Bluetooth are set together here |
| Footer bar | bar colour and opacity | `FOOTER_TEXT` exists but 2606.0 does not use it |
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

Each part's quick editor also has the geometry 2606.0 lets a theme set and
actually applies; "auto" values are worked out by the builder and can be
handed back with Auto. Shared keys say so in both editors.

| Part | Radius | Padding | Margin / position | Size | Border |
| --- | --- | --- | --- | --- | --- |
| Background | – | – | – | – | – |
| Header bar | no (square) | title left/right; text top/bottom (shared with clock and battery) | no | height | no |
| Clock | – | left/right; text top/bottom (shared) | left/centre/right | font size | – |
| Battery | – | left/right; text top/bottom (shared) | opposite the clock | the icon is as tall as the header | – |
| Footer bar | no (square) | button text top/bottom | no | height | no |
| Button hints | – | spacing; text top/bottom | left/centre/right (first hint 12 px in, fixed) | icon size | – |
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
