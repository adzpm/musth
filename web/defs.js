// Control definitions shared by the builder page and the layout concepts:
// which theme paths each control edits, what a click on each part of the
// preview edits, the text placement rows and the per-part notes. Pure data;
// each page draws its own controls from these specs.

import { FONTS } from './fonts.js';
import { SOUND_SETS, SOUND_RANGES, TUNES, SET_TUNE } from './sfx.js';
import { MENU_ITEMS, TEMPLATES, NAV, PROPS, LAYER_PARTS, layerPath, DECOR, DECOR_PROPS, DECOR_PARTS, SPLASH, SPLASH_PROPS, SPLASH_PARTS, SPLASH_ROLES } from './scene.js';

const pics = (t) => t.launcher.layout === 'pictures';
const lineIcons = (t) => t.icons.set !== 'bootstrap';
const bootstrapIcons = (t) => t.icons.set === 'bootstrap';
const builtIn = (t) => t.sound.on && t.sound.set !== 'none';
const cells = (t) => !['list', 'pictures'].includes(t.launcher.layout);
const cgrid = (t) => t.contentGrid.layout !== 'list';
const cTiles = (t) => t.contentGrid.layout === 'tiles';
const cLabels = (t) => t.contentGrid.layout === 'labels';
const cgridOf = (L) => L.cgrid || {};
const cBar = (t) => cgrid(t) && t.contentGrid.bar !== 'off';
const barOf = (L) => (L.cgrid && L.cgrid.bar) || {};

// Each control edits one path of the theme model.
export const GROUPS = [
  ['Colours', [
    ['colors', 'palette', 'Colours', null, null,
      'Your colours. Every part colour either uses one of these by name, so changing it here changes every part that uses it, or has a colour of its own.'],
  ]],
  ['Wallpaper', [
    ['wallpaper.mode', 'seg', 'Kind', [['flat', 'Flat'], ['gradient', 'Gradient'], ['image', 'Image']]],
    ['screen.background', 'slot', 'Background'],
    ['screen.gradient', 'slot', 'Gradient to', null, (t) => t.wallpaper.mode === 'gradient'],
    ['wallpaper.direction', 'seg', 'Direction', [['vertical', 'Down'], ['horizontal', 'Across']], (t) => t.wallpaper.mode === 'gradient'],
    ['wallpaper.image', 'file', 'Image', null, (t) => t.wallpaper.mode === 'image'],
    ['wallpaper.darken', 'range', 'Darken', [0, 200, 5], (t) => t.wallpaper.mode === 'image'],
    ['wallpaper.motion.kind', 'seg', 'Moving', [['none', 'Off'], ['drift', 'Drift'], ['tide', 'Tide'], ['video', 'Own video']]],
    ['wallpaper.motion.video', 'video', 'Video or frames', null, (t) => t.wallpaper.motion.kind === 'video',
      'An H.264 MP4 (as the stock theme uses), or several pictures in order, which become one at 12 frames a second.'],
    ['wallpaper.motion.seconds', 'range', 'Loop length, s', [3, 30, 1], (t) => ['drift', 'tide'].includes(t.wallpaper.motion.kind)],
    ['motion.colour', 'slot', 'Moving colour', null, (t) => ['drift', 'tide'].includes(t.wallpaper.motion.kind) && t.wallpaper.mode !== 'gradient'],
    ['motion.light', 'slot', 'Moving light', null, (t) => ['drift', 'tide'].includes(t.wallpaper.motion.kind)],
    ['wallpaper.motion.scope', 'seg', 'Plays on', [['main', 'Main menu'], ['all', 'Every screen']], (t) => t.wallpaper.motion.kind !== 'none'],
    ['wallpaper.motion.saver', 'check', 'Also as screensaver', null, (t) => t.wallpaper.motion.kind !== 'none',
      'Used when the console\'s screensaver is set to play the theme video. Moving backgrounds need Video Wallpaper on in the console\'s Customisation; with it off the first frame shows.'],
    ['preview.playMotion', 'check', 'Play in preview', null, (t) => t.wallpaper.motion.kind !== 'none'],
    ['wallpaper.decor', 'check', 'Decoration', null, null,
      'Lines, a footer pill, a panel, a frame or a word drawn into the wallpaper (click them in the preview to edit). The wallpaper is then written as a picture. Applies to every screen without a wallpaper of its own.'],
    ['wallpaper.screens', 'wallSlots', 'Screens with their own wallpaper', null, null,
      'Each screen can use the wallpaper above or have its own: a fill, a gradient or a picture, with or without decoration. Written as image/wall/<module>.png; the console falls back to image/wall/default.png for the others.'],
  ]],
  ['Font', [
    ['font.id', 'select', 'Typeface', [...FONTS.map((f) => [f.id, f.name]), ['own', 'Your font']]],
    ['font.own', 'fontOwn', 'Your font', null, null,
      'A TTF or OTF of your own (2 MB and 12000 glyphs at most), used in the preview and written as font/default.ttf, with the list copy (font/panel/default.ttf) made from it as for the built-in fonts. Its licence is your own business: musth does not bundle it, and credits.txt says it is yours.'],
    ['font.charge', 'select', 'Charging screen font', [['', 'Same as the theme font'], ...FONTS.map((f) => [f.id, f.name]), ['own', 'Your font']], null,
      'Written as font/muxcharge.ttf: the charging screen asks for it before font/default.ttf (common/ui/font.c find_theme_font tries the module name first).'],
    ['font.list', 'range', 'List size', [12, 40, 1]],
    ['font.header', 'range', 'Header size', [12, 36, 1]],
    ['font.footer', 'range', 'Footer size', [12, 32, 1]],
    ['font.panel', 'range', 'Menu label size', [12, 36, 1]],
  ]],
  ['Sounds', [
    ['sound.on', 'check', 'Sounds on', null, null,
      'Off: the theme has no sounds at all and the archive has no sound folder, whatever is chosen below.'],
    ['sound.set', 'select', 'Built-in set', [['none', 'None: only your own files'], ...SOUND_SETS.map(([id, name]) => [id, name])], (t) => t.sound.on,
      'Sounds musth synthesises itself, all twelve as a family. They are made again from these settings at export (sound/<name>.wav); the theme file keeps only the settings.'],
    ['sound.tune', 'select', 'Tune', [['', 'The set\'s own'], ...Object.entries(TUNES).map(([id, tune]) => [id, `${tune.name}${Object.values(SET_TUNE).includes(id) ? ` (${SOUND_SETS.find(([sid]) => SET_TUNE[sid] === id)[1]}'s own)` : ''}`])], builtIn,
      'The notes and the rhythm of the start-up, reboot and shutdown sounds and of the confirm and back pair, played in the set\'s voice.'],
    ['sound.level', 'range', 'Level, dB', SOUND_RANGES.level, builtIn, 'How loud the whole set is; the console\'s own sound volume comes on top.'],
    ['sound.pitch', 'range', 'Pitch, semitones', SOUND_RANGES.pitch, builtIn],
    ['sound.length', 'range', 'Length, %', SOUND_RANGES.length, builtIn, 'How long every sound rings and decays.'],
    ['sound.bright', 'range', 'Brightness', SOUND_RANGES.bright, builtIn, 'Dark and soft at 0, open and bright at 100.'],
    ['sound.space', 'range', 'Space', SOUND_RANGES.space, builtIn, 'A small room around the sounds; 0 is dry.'],
    ['sounds', 'soundSummary', 'Each sound', null, (t) => t.sound.on,
      'Each of the twelve can be the set\'s, a WAV of your own (plain PCM, mono or stereo, 5 seconds and 1 MB at most) or silent; see the sound library.'],
  ]],
  ['Boot and shutdown', [
    ['boot', 'bootSlots', 'Pictures outside the menus', null, null,
      'The boot logo, the picture the bootloader shows while charging, and the restart and shutdown pictures. Each is the console\'s own, drawn by musth from the theme, or your own picture; see each one under "Over the screen".'],
  ]],
  ['Lists', [
    ['list.items', 'range', 'Items per screen', [4, 12, 1]],
    ['list.padLeft', 'range', 'Left padding', [4, 60, 1]],
    ['list.radius', 'range', 'Corner radius', [0, 40, 1]],
    ['list.focusFill', 'range', 'Focus fill', [0, 255, 5]],
    ['list.mark', 'seg', 'Focus mark', [['none', 'None'], ['left', 'Left'], ['bottom', 'Under'], ['frame', 'Frame']]],
    ['list.markWidth', 'range', 'Mark width', [1, 10, 1], (t) => t.list.mark !== 'none'],
    ['list.panelAlpha', 'range', 'Item fill', [0, 255, 5]],
    ['list.margin', 'range', 'Side margin', [0, 80, 2]],
    ['list.glyphs', 'check', 'Icons in lists'],
    ['list.longNames', 'seg', 'Long names', [['scroll', 'Scroll'], ['wrap', 'Wrap']], null,
      'Scroll: a focused name that does not fit scrolls; how fast and whether at all are console settings (Interface Options). Wrap: it breaks onto a second line and never moves.'],
    ['list.counterHide', 'range', 'Counter hides after, s', [0, 5, 0.5], null, '0 keeps the "3 / 12" counter shown; otherwise it disappears this long after each move.'],
    ['boxart.listWidth', 'range', 'List width beside box art', [240, 480, 4]],
  ]],
  ['Content list', [
    ['contentGrid.layout', 'seg', 'Layout', [['list', 'List'], ['tiles', 'Tiles'], ['labels', 'Labels']], null,
      'How Explore shows a level of folders (the systems at the top), and Collections and History as well: a list, tiles with a picture per system folder, or one column of centred labels. The console shows a grid only on levels that hold folders, or on levels of games when its Content Grid Mode (Interface Options) is on; a folder with a .nogrid file in it stays a list. Written as [grid] in muxplore.ini, muxcollect.ini and muxhistory.ini.'],
    ['contentGrid.cols', 'range', 'Columns', [1, 6, 1], cTiles],
    ['contentGrid.rows', 'range', 'Rows', [1, 5, 1], cTiles,
      'One row or one column with an odd number of cells is a carousel on the console: the focused item stays in the middle cell and the list wraps round it, so a short list repeats.'],
    ['contentGrid.lines', 'range', 'Rows', [3, 13, 1], cLabels,
      'An odd number of rows is a carousel on the console: the focused name stays in the middle row and the list wraps round it, so a short list repeats. An even number scrolls like a list.'],
    ['contentGrid.cellW', 'auto', 'Cell width', [48, 620, 2, (t, L) => cgridOf(L).cellW], cgrid, 'CELL_WIDTH, shared by focused and other cells.'],
    ['contentGrid.cellH', 'auto', 'Cell height', [48, 400, 2, (t, L) => cgridOf(L).cellH], cTiles, 'CELL_HEIGHT, shared by focused and other cells. A tile is at least 48 px tall, so its picture is at least 24 px.'],
    ['contentGrid.cellH', 'auto', 'Row height', [32, 400, 2, (t, L) => cgridOf(L).cellH], cLabels, 'CELL_HEIGHT, shared by focused and other rows.'],
    ['contentGrid.gap', 'range', 'Space between tiles', [0, 40, 1], cTiles],
    ['contentGrid.lineGap', 'range', 'Space between rows', [0, 20, 1], cLabels],
    ['contentGrid.radius', 'range', 'Cell radius', [0, 60, 1], cgrid],
    ['contentGrid.border', 'range', 'Frame width', [0, 8, 1], cgrid, 'The focused cell\'s frame (CELL_BORDER_WIDTH, shared with the other cells, which show it only when their frame is given an opacity).'],
    ['contentGrid.cellAlpha', 'range', 'Cell fill', [0, 255, 5], cgrid],
    ['contentGrid.labels', 'seg', 'Labels', [['below', 'Under pictures'], ['none', 'None']], cTiles,
      'None: the cells show only their pictures, centred; the drawn tiles carry a short name. Under pictures: the picture leaves room for two lines of label, or one in low cells; a longer name wraps upwards over the picture, as on the console.'],
    ['contentGrid.labels', 'gridWarn', '', null, cTiles],
    ['contentGrid.textPad', 'auto', 'Label from bottom', [0, 120, 1, (t, L) => cgridOf(L).textPad], (t) => cLabels(t) || (cTiles(t) && t.contentGrid.labels === 'below'), 'CELL_TEXT_PADDING_BOTTOM: labels are centred across and sit at the bottom of the cell; a name too long for one line wraps upwards.'],
    ['contentGrid.bar', 'seg', 'Name bar', [['off', 'Off'], ['bottom', 'Above the footer'], ['top', 'Under the header']], cgrid,
      'The focused folder\'s name in a bar of its own (CURRENT_ITEM_LABEL), as the console shows it: the name Friendly Folder Names gives it, cut with dots when it is too long (it never scrolls). It helps where the cells show no names. The grid makes room for it.'],
    ['contentGrid.barW', 'auto', 'Bar width', [80, 640, 2, (t, L) => barOf(L).w], cBar],
    ['contentGrid.barH', 'auto', 'Bar height', [20, 120, 1, (t, L) => barOf(L).h], cBar],
    ['contentGrid.barRadius', 'auto', 'Bar radius', [0, 60, 1, (t, L) => barOf(L).radius], cBar],
    ['contentGrid.barBorder', 'range', 'Bar frame width', [0, 8, 1], cBar],
    ['contentGrid.barAlign', 'seg', 'Name in the bar', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], cBar],
    ['contentGrid.apps', 'check', 'Applications as labels too', null, cLabels,
      'Also writes the grid into muxapp.ini. Applications are a grid whenever the theme gives them one, with or without folders.'],
    ['contentGrid.builtin', 'check', 'Built-in system tiles', null, cTiles,
      'A tile drawn by musth for each system muOS knows, written under its catalogue name (catalogue/Folder/grid/<system>.png), so it shows on every folder assigned to that system, whatever the folder is called. Off: only the default tile and your own pictures.'],
    ['contentGrid.own', 'tileOwn', 'Your pictures', null, cTiles,
      'A picture of your own for a folder or system name you type. The console takes a picture named after the folder first, then one named after the system the folder is assigned to, then the default; "default" replaces the default tile.'],
  ]],
  ['Main menu', [
    ['launcher.layout', 'seg', 'Layout', [['list', 'List'], ['grid', 'Grid 4×2'], ['row', 'Row'], ['rail', 'Rail'], ['pictures', 'Pictures']], null,
      'Pictures: eight full-screen pictures, one per item, drawn by musth from a template or your own; the console shows the focused item\'s picture over an invisible list.'],
    ['menu.template', 'select', 'Template', Object.entries(TEMPLATES).map(([id, tpl]) => [id, tpl.name]), pics,
      'Choosing a template also picks the D-pad pattern that fits its drawing.'],
    ['menu.nav', 'select', 'D-pad', Object.entries(NAV).map(([id, n]) => [id, n.label]), pics,
      'How the arrows move between the eight items on the console ([misc] NAVIGATION_TYPE in muxlaunch.ini); the preview\'s arrow keys move the same way.'],
    ['menu.hints', 'check', 'Button hints on the main menu', null, pics],
    ['menu.title', 'check', 'Screen title on the main menu', null, pics, 'The title shows only when the console\'s Interface Options ask for it; this can only turn it off on the main menu.'],
    ['menu.footerText', 'check', 'Footer text on the main menu', null, pics, 'FOOTER_TEXT_ALPHA in muxlaunch.ini.'],
    ['launcher.columns', 'seg', 'Icons in row', [['3', '3'], ['5', '5']], (t) => t.launcher.layout === 'row'],
    ['launcher.labels', 'seg', 'Labels', [['current', 'Name bar'], ['below', 'Under icons'], ['none', 'None']], (t) => cells(t) && t.launcher.layout !== 'rail'],
    ['launcher.labels', 'seg', 'Name beside', [['current', 'On'], ['none', 'Off']], (t) => t.launcher.layout === 'rail'],
    ['launcher.iconSize', 'range', 'Icon size', [24, 140, 2], cells],
    ['launcher.cellRadius', 'range', 'Cell radius', [0, 80, 1], cells],
    ['launcher.cellAlpha', 'range', 'Cell fill', [0, 255, 5], cells],
  ]],
  ['Header and footer', [
    ['header.height', 'range', 'Header height', [24, 72, 1]],
    ['header.bar', 'slot', 'Header bar colour'],
    ['header.barAlpha', 'range', 'Header bar', [0, 255, 5]],
    ['header.clock', 'seg', 'Clock', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['hidden', 'Off']]],
    ['header.battery', 'check', 'Battery'],
    ['footer.height', 'range', 'Footer height', [24, 72, 1]],
    ['footer.bar', 'slot', 'Footer bar colour'],
    ['footer.barAlpha', 'range', 'Footer bar', [0, 255, 5]],
    ['footer.hints', 'select', 'Button hints', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['around', 'Spread, space around'], ['between', 'Spread, space between'], ['evenly', 'Spread, even space'], ['hidden', 'Off']]],
  ]],
  ['Icons', [
    ['icons.set', 'seg', 'Icon set', [['bootstrap', 'Bootstrap'], ['musth', 'musth lines']], null,
      'Bootstrap Icons (MIT) are filled shapes on a 16-unit grid, sharpest at 16, 32, 48 or 64 px; they have no line width. Bootstrap has no A, B, X, Y, Z, Menu or D-pad button icons, no outline Bluetooth and no battery levels between empty, half and full, so those are drawn for musth on its shapes. musth line icons are drawn for this builder and take a line width.'],
    ['icons.stroke', 'range', 'Line width', [1, 3, 0.05], lineIcons],
    ['icons.buttons', 'seg', 'Button icons', [['disc', 'Filled'], ['ring', 'Outline']], bootstrapIcons,
      'The button hints in the footer, the help window and dialogs: the letter cut out of a disc, or drawn in a ring.'],
    ['icons.focusFill', 'check', 'Focused tile filled', null, (t) => bootstrapIcons(t) && pics(t),
      'The picture menu draws the focused item\'s icon in its filled form, where Bootstrap Icons has one (Explore, Reboot and Shut down have none, so those keep their outline when focused). Lists and grids on the console use one file per icon for every row, so they keep the outline.'],
    ['icons.tint', 'check', 'Tint with theme colours', null, null,
      'Off: your own icons keep their colours, built-in ones use the Icons colour, and focus no longer changes an icon\'s colour. Battery icons are always tinted.'],
    ['icons.custom', 'resetIcons', 'Your icons', null, null, 'Click an icon in the preview to replace it with an SVG or PNG.'],
  ]],
  ['Preview only', [
    ['preview.showTitle', 'check', 'Screen title', null, null,
      'muOS shows the screen title only when Interface Options asks for it; a theme cannot switch it on.'],
    ['preview.bluetooth', 'check', 'Bluetooth icon', null, null,
      'The console shows it before the battery when Interface Options shows it and Bluetooth is on; a theme cannot switch it on.'],
    ['preview.contentGames', 'check', 'Content list: a folder of games', null, (t) => t.contentGrid.layout !== 'list',
      'With a content grid the Content list screen shows the folders at the top of Explore, as a grid. This shows a folder of games instead, which the console shows as a list unless its Content Grid Mode is on.'],
    ['preview.network', 'check', 'Wi-Fi icon', null, null,
      'The console shows it before the battery when Interface Options shows it and Wi-Fi is on; a theme cannot switch it on.'],
  ]],
];

export function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
}

export function setPath(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const target = keys.reduce((o, k) => (o[k] = o[k] || {}), obj);
  target[last] = value;
}

// What a click on each part of the preview edits. Paths point at the same
// controls as the left panel, so both stay in sync.
export const EDITORS = {
  background: ['Background', ['wallpaper.mode', 'wallpaper.direction', 'wallpaper.image', 'wallpaper.darken', 'wallpaper.motion.kind', 'wallpaper.motion.video', 'wallpaper.motion.seconds', 'wallpaper.motion.scope'],
    'A background has no size, radius or padding of its own.'],
  header: ['Header bar', ['header.barAlpha', 'header.height'],
    'The bar always spans the screen with square corners; 2606.0 has no radius, border or margin for it.'],
  clock: ['Clock', ['font.header', 'font.id']],
  battery: ['Battery', ['header.battery', 'geo.headerIconSize', 'geo.statusPadLeft', 'geo.statusPadRight', 'geo.headerTextPadTop', 'geo.headerTextPadBottom'],
    'The percentage takes the battery colour too. Wi-Fi and Bluetooth icons show only when the console\'s settings show them. The icon is as tall as the header unless its size is set.'],
  footer: ['Footer bar', ['footer.barAlpha', 'footer.height'],
    'The bar always spans the screen with square corners; 2606.0 has no radius, border or margin for it.'],
  hint: ['Button hints', ['font.footer', 'geo.hintIconSize', 'icons.buttons'],
    'The same hints appear in the help window and dialogs.'],
  item: ['List items', ['font.list', 'list.panelAlpha', 'list.radius', 'list.items', 'list.margin', 'geo.listTop', 'geo.itemMarkWidth', 'font.id'],
    'Corner radius is one key for focused and other rows (LIST_DEFAULT_RADIUS). Row height comes from items per screen; rows are 2 px apart, fixed.'],
  focusItem: ['Focused item', ['list.focusFill', 'list.mark', 'list.markWidth', 'list.radius', 'list.longNames'],
    'Corner radius is shared with the other rows (LIST_DEFAULT_RADIUS). The mark width moves the text right by the same amount.'],
  icon: ['List icons', ['list.glyphs', 'icons.set', 'icons.stroke', 'geo.listIconSize', 'list.padLeft', 'geo.glyphGap'],
    'Left padding also sets where text starts when icons are off (LIST_DEFAULT_GLYPH_PAD_LEFT).'],
  counter: ['Counter', ['font.list', 'list.counterHide', 'geo.counterRadius', 'geo.counterBorder'],
    'The badge uses the list font and is as big as its text plus padding and border.'],
  boxart: ['Box art area', ['boxart.listWidth', 'geo.boxartRadius'], 'The picture itself, its size and where it sits are console settings; the theme sets where the list ends and the corner radius.'],
  cell: ['Menu cells', ['launcher.cellAlpha', 'launcher.cellRadius', 'geo.cellSize', 'geo.cellGap', 'geo.gridOffsetX', 'geo.gridOffsetY', 'geo.cellBorder', 'launcher.layout', 'launcher.columns', 'launcher.labels', 'font.panel'],
    'Radius, size and frame width are shared by focused and other cells (CELL_RADIUS, CELL_WIDTH/HEIGHT, CELL_BORDER_WIDTH).'],
  cellFocus: ['Focused cell', ['launcher.cellRadius', 'geo.cellSize', 'geo.cellBorder'],
    'Radius, size and frame width are shared with the other cells; 2606.0 has one key for each.'],
  cellIcon: ['Menu icons', ['launcher.iconSize', 'icons.set', 'icons.stroke', 'geo.cellIconTop']],
  nameLabel: ['Name label', ['launcher.labels', 'font.panel', 'geo.labelWidth', 'geo.labelHeight', 'geo.labelRadius', 'geo.labelBorder']],
  tile: ['Content cells', ['contentGrid.layout', 'contentGrid.cols', 'contentGrid.rows', 'contentGrid.lines', 'contentGrid.cellW', 'contentGrid.cellH', 'contentGrid.gap', 'contentGrid.lineGap', 'contentGrid.radius', 'contentGrid.border', 'contentGrid.cellAlpha', 'font.panel'],
    'Size, radius and frame width are shared by focused and other cells; the grid is centred between the header and the footer. The labels use the menu label size (FONT_PANEL_SIZE), as the main menu\'s do.'],
  tileFocus: ['Focused cell', ['list.focusFill', 'contentGrid.radius', 'contentGrid.border'],
    'Radius, size and frame width are shared with the other cells. The focused cell shows its focused picture in place of the normal one.'],
  tileBar: ['Name bar', ['contentGrid.bar', 'contentGrid.barW', 'contentGrid.barH', 'contentGrid.barRadius', 'contentGrid.barBorder', 'font.panel'],
    'The focused item\'s name, in the menu label size (FONT_PANEL_SIZE). It sits over the cells and under the header, footer and counter; the grid makes room for it.'],
  tilePicture: ['Cell pictures', ['contentGrid.builtin', 'contentGrid.own'],
    'Pictures musth draws, or your own, written at the size of the picture box (the cell inside its frame, less the label). The console shows them at their own size unless its Glyph Sizes set a size for grids.'],
  ovMessage: ['Message box', ['geo.msgRadius', 'font.list'],
    'Notices and toasts, and the "saved" kind of message. The border takes the success, warning or error colour for notices of that level. Width (screen minus 25 px), place (5 px above the footer) and border width (2 px) are fixed in 2606.0; it uses the list font.'],
  ovHelp: ['Help window', ['geo.helpRadius', 'font.list'],
    'Opened with MENU. Size (90% of the screen), the dark veil behind it, inner padding and border widths are fixed in 2606.0. Its colours and radius also paint the progress window.'],
  ovDialog: ['Confirm dialog', ['geo.dlgRadius', 'geo.dlgSelRadius'],
    'Width (60% of the screen), padding and its 1 px border are fixed. Text shadows (DIALOGUE_SHADOW_*) exist in the format but are not offered.'],
  ovBar: ['Volume and brightness bar', ['geo.barWidth', 'geo.barHeight', 'geo.barY', 'geo.barRadius', 'geo.barProgressWidth', 'geo.barProgressHeight', 'geo.barProgressRadius'],
    'One set of keys draws both bars; the track, level and level radius also paint the progress window. The border is 2 px, fixed. The icon is the system\'s bar icon (replace it in the Icons tab); the preview only marks its place.'],
  ovProgress: ['Progress window', ['geo.helpRadius', 'geo.barProgressRadius'],
    'Shown while a theme or archive installs. It has no keys of its own: help window colours and radius, the bar track and level, and the confirm dialog\'s dimming.',
    ['help.fill', 'help.fillAlpha', 'help.border', 'help.borderAlpha', 'help.title', 'help.text', 'bar.track', 'bar.trackAlpha', 'bar.value', 'bar.valueAlpha', 'dlg.dim']],
  ovKeyboard: ['Keyboard', ['geo.oskRadius', 'geo.oskKeyRadius'],
    'Its size (5/6 by 5/9 of the screen), key gaps and border widths (2 px, keys 1 px, focused key 3 px) are fixed in 2606.0. Key shadows exist but are not offered.'],
  ovKeyHints: ['Keyboard hints', [],
    'The row under the keyboard (osk.c): footer icons in the button hint icon colours, shared with the footer, and text in the keyboard key colour, shared with the keys. Its place, size and gaps are fixed in 2606.0; the screen\'s own hints stay in the footer, dimmed by the veil.',
    ['hint.a.glyph', 'hint.b.glyph', 'hint.x.glyph', 'hint.y.glyph', 'osk.text']],
  ovLoading: ['Loading screen', [],
    'Shown by muxmessage while content starts and for other waits. It fills the screen; the text band is a third of the screen tall and this value moves it from the centre.'],
  ovCharging: ['Charging screen', [],
    'Shown when the console charges while switched off; the band is a quarter of the screen tall and this value moves it from the centre.'],
  roll: ['Passcode digits', ['geo.rollRadius'],
    'The passcode screen asks for the code before a protected action. Six rollers, 80 x 320 px each, spread evenly; their size, the 24 px line gap and the digits\' font (the console\'s own, 32 px) are fixed in 2606.0. The chosen row here is the one in columns without focus.'],
  rollFocus: ['Focused column', ['geo.rollSelectRadius', 'geo.rollBorderRadius'],
    'The outline is 2 px, 5 px outside the roller (fixed); its radius is ROLL_BORDER_RADIUS. The chosen digit\'s colour is shared with the other columns.'],
  ovTerminal: ['Terminal', ['geo.terminalSize'],
    'The terminal app and scripts that show their output. The font is the console\'s own monospace (a theme may ship font/muterm.ttf; musth does not). Colours and size set in the console\'s terminal options win over the theme.'],
  ovVideo: ['Video player', [],
    'The playtime badge and, for two seconds after a seek, the timeline. Their boxes are fixed black at 140 with 4 px corners; the text uses the footer font; the bar uses the bar track and level (shared). The badge icon is the system one unless replaced in the Icons tab (muxmedia/playtime). Games show the same kind of badge for playtime and FPS.',
    ['footer.text', 'bar.track', 'bar.trackAlpha', 'bar.value', 'bar.valueAlpha', 'listIcon.normal']],
};

// Where each part's text sits: the controls 2606.0 offers for it (an
// alignment switch where a key exists, paddings and offsets where keys
// exist) and a short line on what the format does not allow. Shown as a
// "Text" section in the quick editor and in the side panel's Text group.
export const LIST_TEXT = ['geo.listAlign', 'geo.listTextPadTop', 'geo.listTextPadRight', 'list.padLeft', 'geo.glyphGap'];
export const LIST_NOTE = 'Shared by focused and other rows. Main menu and settings names always start at the left. Content list rows can shrink to their names and line up centre or right of the whole screen, under the box art (CONTENT_ALIGNMENT). Padding top moves names down and cuts as much off their bottom. FONT_LIST_PAD_LEFT (replaced by the icon paddings) and FONT_LIST_PAD_BOTTOM (only trims option values) are not offered.';
export const TEXT = {
  header: [['geo.titleAlign', 'geo.titlePadLeft', 'geo.titlePadRight', 'geo.headerTextPadTop', 'geo.headerTextPadBottom'],
    'The title: HEADER_TEXT_ALIGN inside [header] PADDING_LEFT/RIGHT. Top and bottom padding (FONT_HEADER_PAD_*) is shared with the clock. There is no vertical alignment key.'],
  clock: [['header.clock', 'geo.clockPadLeft', 'geo.clockPadRight', 'geo.headerTextPadTop', 'geo.headerTextPadBottom'],
    'DATETIME_ALIGN inside [date] PADDING_LEFT/RIGHT. Top and bottom padding is shared with the title. There is no vertical alignment key.'],
  hint: [['footer.hints', 'geo.hintSpacing', 'geo.footerTextPadTop', 'geo.footerTextPadBottom'],
    'ALIGNMENT places the row. The spread choices spread every icon and every text on their own, so icons drift away from their text. Top and bottom padding (FONT_FOOTER_PAD_*) moves the text only.'],
  item: [LIST_TEXT, LIST_NOTE],
  focusItem: [LIST_TEXT, LIST_NOTE],
  counter: [['geo.counterAlign', 'geo.counterSide', 'geo.counterTop', 'geo.counterPad'],
    'The badge is as big as its text, so the text is always centred in it; these move the badge.'],
  tileBar: [['contentGrid.barAlign'],
    'The name is centred up and down in the bar (2 px up, fixed in 2606.0) and cut with dots when it is too long; it never scrolls.'],
  tile: [['contentGrid.labels', 'contentGrid.textPad'],
    'Labels are always centred at the bottom of the cell and wrap upwards (fixed in 2606.0); the side padding is 6 px.'],
  cell: [['geo.cellTextPadBottom', 'geo.cellTextPadSide'],
    'Labels under icons are always centred at the bottom of the cell (fixed in 2606.0); these keep them off the bottom and sides. Shown when labels are under the icons.'],
  nameLabel: [['geo.labelTextAlign', 'geo.labelPadLeft', 'geo.labelPadRight', 'geo.labelPadTop', 'geo.labelPadBottom', 'geo.labelOffsetX', 'geo.labelOffsetY'],
    'Across: CURRENT_ITEM_LABEL_TEXT_ALIGNMENT (Auto is what the layout uses). Up and down the text is always centred in the bar; top and bottom padding shift it.'],
  ovMessage: [['geo.msgPadTop', 'geo.msgPadBottom'],
    'The text is always left-aligned, 4 px from the sides (fixed); only the space above and below it changes.'],
  ovHelp: [[], 'No key moves its text: the title is centred and the text left-aligned, with fixed padding.'],
  ovDialog: [[], 'No key moves its text: title, message and options are centred, with fixed padding.'],
  ovBar: [[], 'The bar has no text.'],
  ovProgress: [[], 'No key moves its text: every line is centred.'],
  ovKeyboard: [[], 'No key moves its text: typed text starts 6 px in from the field\'s top-left corner and key labels are centred, both fixed in 2606.0.'],
  ovKeyHints: [[], 'No key moves this row or its text: it sits 12 px under the keyboard, centred.'],
  ovLoading: [['geo.loadY'], 'The text is centred across and starts at the top of its band, a third of the screen tall; only the band moves (VERBOSE_BOOT_Y_POS).'],
  ovCharging: [['geo.chargeY'], 'The lines are centred; only their band moves (CHARGER_Y_POS).'],
  roll: [[], 'Digits are centred in their roller; no key moves them.'],
  rollFocus: [[], 'Digits are centred in their roller; no key moves them.'],
  ovTerminal: [[], 'No key moves the text: it starts at the top-left corner.'],
  ovVideo: [[], 'No key moves the labels: the badge sits 4 px from the bottom-right corner and the times at the ends of the timeline.'],
};

// The "Text" rows of a part, appended to `root`; returns the bindings.

export function specsFor(path) {
  const out = [];
  for (const [, items] of GROUPS) for (const spec of items) if (spec[0] === path) out.push(spec);
  for (const spec of GEO_SPECS) if (spec[0] === path) out.push(spec);
  for (const spec of LAYER_SPECS) if (spec[0] === path) out.push(spec);
  for (const spec of DECOR_SPECS) if (spec[0] === path) out.push(spec);
  for (const spec of SPLASH_SPECS) if (spec[0] === path) out.push(spec);
  return out;
}

// Sizes, paddings and positions, shown only in the quick editors. Each maps
// to a 2606.0 key the frontend applies; "shared" notes name keys that drive
// more than one part.
const DOUBLED = 'The frontend doubles this value and centres the text, so it moves by top minus bottom.';
const grid = cells;
const below = (t) => grid(t) && t.launcher.labels === 'below';
export const GEO_SPECS = [
  ['geo.counterRadius', 'auto', 'Corner radius', [0, 40, 1, (t, L) => L.counter.radius]],
  ['geo.counterPad', 'range', 'Padding', [0, 24, 1], null, 'One value for all four sides (COUNTER_PADDING_AROUND).'],
  ['geo.counterBorder', 'range', 'Border width', [0, 8, 1]],
  ['geo.counterAlign', 'seg', 'Position', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]],
  ['geo.counterSide', 'range', 'From the side', [0, 200, 1], (t) => t.geo.counterAlign !== 'center'],
  ['geo.counterTop', 'auto', 'From the top', [0, 440, 1, (t, L) => L.counter.top]],
  ['geo.titleAlign', 'seg', 'Title alignment', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], null, 'The title shows only when the console\'s Interface Options ask for it.'],
  ['geo.titlePadLeft', 'range', 'Title padding left', [0, 300, 1]],
  ['geo.titlePadRight', 'range', 'Title padding right', [0, 300, 1]],
  ['geo.headerTextPadTop', 'range', 'Text padding top', [0, 20, 1], null, 'Shared by the clock, title and battery text. ' + DOUBLED],
  ['geo.headerTextPadBottom', 'range', 'Text padding bottom', [0, 20, 1]],
  ['geo.clockPadLeft', 'range', 'Padding left', [0, 200, 1]],
  ['geo.clockPadRight', 'range', 'Padding right', [0, 200, 1]],
  ['geo.statusPadLeft', 'range', 'Padding left', [0, 200, 1], null, 'Space between the screen edge and the status icons.'],
  ['geo.statusPadRight', 'range', 'Padding right', [0, 200, 1]],
  ['geo.footerTextPadTop', 'range', 'Text padding top', [0, 20, 1], null, 'For the button hint text. ' + DOUBLED],
  ['geo.footerTextPadBottom', 'range', 'Text padding bottom', [0, 20, 1]],
  ['geo.hintSpacing', 'range', 'Spacing', [0, 40, 1], null,
    'Navigation SPACING goes before each button icon and after each text, so it also moves the first hint from the edge: 2606.0 has no separate edge key (the bar adds a fixed 12 px). Icon to text is a fixed 6 px.'],
  ['geo.hintIconSize', 'range', 'Icon size (0 = auto)', [0, 64, 1]],
  ['geo.headerIconSize', 'range', 'Icon size (0 = header height)', [0, 72, 1], null, 'The battery icon\'s size ([glyph] HEADER); the Bluetooth and Wi-Fi icons are 3/4 of it.'],
  ['geo.listTop', 'range', 'Top offset', [-40, 120, 1], null, 'Moves the whole list down from under the header (CONTENT_PADDING_TOP).'],
  ['geo.listAlign', 'seg', 'Content list rows', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]],
  ['geo.listTextPadTop', 'range', 'Text padding top', [0, 20, 1]],
  ['geo.listTextPadRight', 'range', 'Text padding right', [0, 120, 1], null, 'Where long names stop or start scrolling.'],
  ['geo.itemMarkWidth', 'auto', 'Mark width', [0, 10, 1, (t, L) => L.list.markItem], null, 'For rows without focus; it also moves their text right by the same amount.'],
  ['geo.listIconSize', 'range', 'Icon size (0 = auto)', [0, 64, 1]],
  ['geo.glyphGap', 'range', 'Gap to text', [0, 40, 1]],
  ['geo.boxartRadius', 'auto', 'Corner radius', [0, 60, 1, (t, L) => L.boxart.radius], null,
    'The theme\'s box art padding is ignored whenever the console sets a box art alignment, so it is not offered.'],
  ['geo.cellSize', 'auto', 'Cell size', [32, 300, 2, (t, L) => (L.grid ? L.grid.cell : 0)], grid, 'Shared by all cells, focused or not (CELL_WIDTH and CELL_HEIGHT).'],
  ['geo.cellGap', 'auto', 'Gap between cells', [0, 60, 1, (t, L) => (L.grid ? L.grid.gap : 0)], grid],
  ['geo.gridOffsetX', 'range', 'Move across', [-320, 320, 1], grid],
  ['geo.gridOffsetY', 'range', 'Move down', [-240, 240, 1], grid],
  ['geo.cellBorder', 'auto', 'Frame width', [0, 10, 1, (t, L) => (L.grid ? L.grid.border : 0)], grid, 'Shared by focused and other cells (CELL_BORDER_WIDTH).'],
  ['geo.cellIconTop', 'auto', 'Icon from top', [0, 200, 1, (t, L) => (L.grid ? L.grid.imagePadTop : 0)], below],
  ['geo.cellTextPadBottom', 'range', 'Label from bottom', [0, 60, 1], below],
  ['geo.cellTextPadSide', 'range', 'Label side padding', [0, 40, 1], below],
  ['geo.labelWidth', 'auto', 'Width', [40, 640, 2, (t, L) => (L.grid && L.grid.label ? L.grid.label.w : 0)]],
  ['geo.labelHeight', 'auto', 'Height', [16, 200, 1, (t, L) => (L.grid && L.grid.label ? L.grid.label.h : 0)]],
  ['geo.labelOffsetX', 'range', 'Move across', [-320, 320, 1]],
  ['geo.labelOffsetY', 'range', 'Move down', [-240, 240, 1]],
  ['geo.labelRadius', 'auto', 'Corner radius', [0, 100, 1, (t, L) => (L.grid && L.grid.label ? L.grid.label.radius : 0)]],
  ['geo.labelBorder', 'range', 'Border width', [0, 8, 1]],
  ['geo.labelTextAlign', 'seg', 'Text alignment', [['', 'Auto'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]],
  ['geo.labelPadLeft', 'auto', 'Padding left', [0, 200, 1, (t, L) => (L.grid && L.grid.label ? L.grid.label.padLeft : 0)]],
  ['geo.labelPadRight', 'range', 'Padding right', [0, 200, 1]],
  ['geo.labelPadTop', 'range', 'Padding top', [0, 60, 1]],
  ['geo.labelPadBottom', 'range', 'Padding bottom', [0, 60, 1]],
  ['geo.msgRadius', 'auto', 'Corner radius', [0, 40, 1, (t, L) => L.overlay.msgRadius]],
  ['geo.msgPadTop', 'range', 'Text padding top', [0, 40, 1], null, 'FONT_MESSAGE_PAD_TOP / _BOTTOM: space above and below the text.'],
  ['geo.msgPadBottom', 'range', 'Text padding bottom', [0, 40, 1]],
  ['geo.helpRadius', 'auto', 'Corner radius', [0, 60, 1, (t, L) => L.overlay.helpRadius], null, 'Shared with the progress window (HELP_RADIUS).'],
  ['geo.dlgRadius', 'auto', 'Corner radius', [0, 60, 1, (t, L) => L.overlay.dlgRadius]],
  ['geo.dlgSelRadius', 'auto', 'Chosen option radius', [0, 40, 1, (t, L) => L.overlay.dlgSelRadius]],
  ['geo.barWidth', 'range', 'Width', [80, 640, 1], null, 'Volume and brightness share every bar key.'],
  ['geo.barHeight', 'range', 'Height', [16, 160, 1]],
  ['geo.barY', 'range', 'From the top', [0, 460, 1]],
  ['geo.barRadius', 'auto', 'Corner radius', [0, 80, 1, (t, L) => L.overlay.barRadius]],
  ['geo.barProgressWidth', 'range', 'Track width', [20, 620, 1]],
  ['geo.barProgressHeight', 'range', 'Track height', [2, 60, 1]],
  ['geo.barProgressRadius', 'auto', 'Track radius', [0, 30, 1, (t, L) => L.overlay.barProgressRadius], null, 'Shared with the progress window bar (BAR_PROGRESS_RADIUS).'],
  ['geo.oskRadius', 'auto', 'Corner radius', [0, 40, 1, (t, L) => L.overlay.oskRadius]],
  ['geo.oskKeyRadius', 'auto', 'Key radius', [0, 30, 1, (t, L) => L.overlay.oskKeyRadius]],
  ['geo.rollRadius', 'auto', 'Chosen row radius', [0, 40, 1, (t, L) => L.roll.radius]],
  ['geo.rollSelectRadius', 'auto', 'Chosen row radius', [0, 40, 1, (t, L) => L.roll.selectRadius]],
  ['geo.rollBorderRadius', 'auto', 'Outline radius', [0, 60, 1, (t, L) => L.roll.borderRadius]],
  ['geo.terminalSize', 'range', 'Text size', [8, 32, 1], null, '[terminal] FONT_SIZE.'],
  ['geo.loadY', 'range', 'Text band from centre', [-240, 240, 1]],
  ['geo.chargeY', 'range', 'Text band from centre', [-240, 240, 1]],
];

// Colour rows for the part's own slots (see SLOTS in scheme.js). Each colour
// either uses one of the theme's named colours (and follows it) or is the
// part's own.
export const SLOT_WHEN = {
  'screen.gradient': (t) => t.wallpaper.mode === 'gradient',
  'motion.colour': (t) => ['drift', 'tide'].includes(t.wallpaper.motion.kind) && t.wallpaper.mode !== 'gradient',
  'motion.light': (t) => ['drift', 'tide'].includes(t.wallpaper.motion.kind),
};

// Which screens each window can appear over on the console (from the 2606.0
// modules): the keyboard opens from list screens such as search or network
// settings, the confirm dialog and help from menus and lists, the progress
// window from installers (settings lists). The passcode screen has no help,
// keyboard, dialog or progress, only toasts and the volume and brightness
// bars. The full-screen ones replace whatever was showing.
export const OVERLAY_SCREENS = {
  keyboard: ['content', 'settings'],
  dialog: ['main', 'content', 'apps', 'settings', 'info'],
  help: ['main', 'content', 'apps', 'settings', 'info'],
  progress: ['settings'],
};
export function overlayScreens(overlay) {
  return OVERLAY_SCREENS[overlay] || ['main', 'content', 'settings', 'passcode'];
}
export function overlayAllowed(overlay, screen) {
  return overlay === 'none' || !OVERLAY_SCREENS[overlay] || OVERLAY_SCREENS[overlay].includes(screen);
}

// ---------------------------------------------------------------- icons of the settings rows

// Every settings row shows a small icon before its label that says what
// kind of setting it is. The icon is decoration (the label stays the name);
// the same kind of setting has the same icon everywhere. Kinds are named
// here once, each with its Bootstrap icon (web/icons/editor.js, generated
// from tools/bootstrap-icons.txt), and every setting below names its kind:
// a setting without one fails the tests (tests/page.test.mjs).
export const ICON = {
  align: 'text-center', bar: 'window-dock', battery: 'battery-full', bluetooth: 'bluetooth', border: 'border-outer',
  borderWidth: 'border-width', brightness: 'brightness-high', buttons: 'controller', clock: 'clock', columns: 'layout-three-columns',
  decoration: 'brush', dim: 'brightness-low', direction: 'arrows', dpad: 'dpad', fill: 'paint-bucket', font: 'fonts',
  fontFile: 'file-earmark-font', games: 'joystick', gap: 'distribute-horizontal', gradient: 'droplet-half', height: 'arrow-down-up',
  iconFilled: 'star-fill', icons: 'star', items: 'list-ol', label: 'tag', layout: 'grid-1x2', length: 'rulers', line: 'hr',
  mark: 'border-left', motion: 'film', offset: 'arrows-move', opacity: 'transparency', padding: 'bounding-box', palette: 'palette',
  picture: 'image', pictures: 'images', pitch: 'music-note', place: 'align-center', play: 'play-circle', power: 'power',
  radius: 'bounding-box-circles', rows: 'view-stacked', screens: 'window-stack', screensaver: 'moon', shown: 'eye',
  size: 'arrows-angle-expand', sound: 'speaker', soundList: 'music-note-list', soundSet: 'collection-play', space: 'soundwave',
  stroke: 'vector-pen', template: 'layers', text: 'type', textContent: 'input-cursor-text', textSize: 'textarea-t',
  tiles: 'grid-3x2-gap', time: 'stopwatch', tint: 'droplet', title: 'card-heading', tune: 'music-note-beamed',
  video: 'file-earmark-play', volume: 'volume-up', wallpaper: 'image-alt', width: 'arrow-left-right', wifi: 'wifi', wrap: 'text-wrap',
};

// The kind of each setting of the theme groups and the part editors, by
// the path it edits (a colour row takes its slot's kind, below).
export const SETTING_ICONS = {
  'colors': 'palette',
  'wallpaper.mode': 'wallpaper',
  'wallpaper.direction': 'direction',
  'wallpaper.image': 'picture',
  'wallpaper.darken': 'dim',
  'wallpaper.motion.kind': 'motion',
  'wallpaper.motion.video': 'video',
  'wallpaper.motion.seconds': 'time',
  'wallpaper.motion.scope': 'screens',
  'wallpaper.motion.saver': 'screensaver',
  'preview.playMotion': 'play',
  'wallpaper.decor': 'decoration',
  'wallpaper.screens': 'screens',
  'font.id': 'font',
  'font.own': 'fontFile',
  'font.charge': 'font',
  'font.list': 'textSize',
  'font.header': 'textSize',
  'font.footer': 'textSize',
  'font.panel': 'textSize',
  'sound.on': 'sound',
  'sound.set': 'soundSet',
  'sound.tune': 'tune',
  'sound.level': 'volume',
  'sound.pitch': 'pitch',
  'sound.length': 'time',
  'sound.bright': 'brightness',
  'sound.space': 'space',
  'sounds': 'soundList',
  'boot': 'power',
  'list.items': 'items',
  'list.padLeft': 'padding',
  'list.radius': 'radius',
  'list.focusFill': 'opacity',
  'list.mark': 'mark',
  'list.markWidth': 'borderWidth',
  'list.panelAlpha': 'opacity',
  'list.margin': 'offset',
  'list.glyphs': 'icons',
  'list.longNames': 'wrap',
  'list.counterHide': 'time',
  'boxart.listWidth': 'width',
  'contentGrid.layout': 'layout',
  'contentGrid.cols': 'columns',
  'contentGrid.rows': 'rows',
  'contentGrid.lines': 'rows',
  'contentGrid.cellW': 'width',
  'contentGrid.cellH': 'height',
  'contentGrid.gap': 'gap',
  'contentGrid.lineGap': 'gap',
  'contentGrid.radius': 'radius',
  'contentGrid.border': 'borderWidth',
  'contentGrid.cellAlpha': 'opacity',
  'contentGrid.labels': 'label',
  'contentGrid.textPad': 'padding',
  'contentGrid.bar': 'bar',
  'contentGrid.barW': 'width',
  'contentGrid.barH': 'height',
  'contentGrid.barRadius': 'radius',
  'contentGrid.barBorder': 'borderWidth',
  'contentGrid.barAlign': 'align',
  'contentGrid.apps': 'label',
  'contentGrid.builtin': 'tiles',
  'contentGrid.own': 'pictures',
  'launcher.layout': 'layout',
  'menu.template': 'template',
  'menu.nav': 'dpad',
  'menu.hints': 'buttons',
  'menu.title': 'title',
  'menu.footerText': 'text',
  'launcher.columns': 'columns',
  'launcher.labels': 'label',
  'launcher.iconSize': 'size',
  'launcher.cellRadius': 'radius',
  'launcher.cellAlpha': 'opacity',
  'header.height': 'height',
  'header.barAlpha': 'opacity',
  'header.clock': 'clock',
  'header.battery': 'battery',
  'footer.height': 'height',
  'footer.barAlpha': 'opacity',
  'footer.hints': 'buttons',
  'icons.set': 'icons',
  'icons.stroke': 'stroke',
  'icons.buttons': 'buttons',
  'icons.focusFill': 'iconFilled',
  'icons.tint': 'tint',
  'icons.custom': 'icons',
  'preview.showTitle': 'title',
  'preview.bluetooth': 'bluetooth',
  'preview.contentGames': 'games',
  'preview.network': 'wifi',
  'geo.counterRadius': 'radius',
  'geo.counterPad': 'padding',
  'geo.counterBorder': 'borderWidth',
  'geo.counterAlign': 'place',
  'geo.counterSide': 'offset',
  'geo.counterTop': 'offset',
  'geo.titleAlign': 'align',
  'geo.titlePadLeft': 'padding',
  'geo.titlePadRight': 'padding',
  'geo.headerTextPadTop': 'padding',
  'geo.headerTextPadBottom': 'padding',
  'geo.clockPadLeft': 'padding',
  'geo.clockPadRight': 'padding',
  'geo.statusPadLeft': 'padding',
  'geo.statusPadRight': 'padding',
  'geo.footerTextPadTop': 'padding',
  'geo.footerTextPadBottom': 'padding',
  'geo.hintSpacing': 'gap',
  'geo.hintIconSize': 'size',
  'geo.headerIconSize': 'size',
  'geo.listTop': 'offset',
  'geo.listAlign': 'align',
  'geo.listTextPadTop': 'padding',
  'geo.listTextPadRight': 'padding',
  'geo.itemMarkWidth': 'borderWidth',
  'geo.listIconSize': 'size',
  'geo.glyphGap': 'gap',
  'geo.boxartRadius': 'radius',
  'geo.cellSize': 'size',
  'geo.cellGap': 'gap',
  'geo.gridOffsetX': 'offset',
  'geo.gridOffsetY': 'offset',
  'geo.cellBorder': 'borderWidth',
  'geo.cellIconTop': 'offset',
  'geo.cellTextPadBottom': 'padding',
  'geo.cellTextPadSide': 'padding',
  'geo.labelWidth': 'width',
  'geo.labelHeight': 'height',
  'geo.labelOffsetX': 'offset',
  'geo.labelOffsetY': 'offset',
  'geo.labelRadius': 'radius',
  'geo.labelBorder': 'borderWidth',
  'geo.labelTextAlign': 'align',
  'geo.labelPadLeft': 'padding',
  'geo.labelPadRight': 'padding',
  'geo.labelPadTop': 'padding',
  'geo.labelPadBottom': 'padding',
  'geo.msgRadius': 'radius',
  'geo.msgPadTop': 'padding',
  'geo.msgPadBottom': 'padding',
  'geo.helpRadius': 'radius',
  'geo.dlgRadius': 'radius',
  'geo.dlgSelRadius': 'radius',
  'geo.barWidth': 'width',
  'geo.barHeight': 'height',
  'geo.barY': 'offset',
  'geo.barRadius': 'radius',
  'geo.barProgressWidth': 'width',
  'geo.barProgressHeight': 'height',
  'geo.barProgressRadius': 'radius',
  'geo.oskRadius': 'radius',
  'geo.oskKeyRadius': 'radius',
  'geo.rollRadius': 'radius',
  'geo.rollSelectRadius': 'radius',
  'geo.rollBorderRadius': 'radius',
  'geo.terminalSize': 'textSize',
  'geo.loadY': 'offset',
  'geo.chargeY': 'offset',
};

// The kind of each colour slot (scheme.js SLOTS), by slot id; the own
// wallpapers' slots are made in a loop there, and here.
export const SLOT_ICONS = {
  'screen.background': 'fill', 'screen.gradient': 'gradient', 'motion.colour': 'fill', 'motion.light': 'fill',
  'header.bar': 'fill', 'header.title': 'text', 'clock.text': 'text', 'battery.normal': 'battery',
  'battery.charging': 'battery', 'battery.low': 'battery', 'status.active': 'wifi', 'status.normal': 'wifi',
  'footer.bar': 'fill', 'hint.glyph': 'buttons', 'hint.text': 'text', 'item.text': 'text',
  'item.fill': 'fill', 'item.disabled': 'text', 'item.mark': 'mark', 'item.markAlpha': 'opacity',
  'focusItem.fill': 'fill', 'focusItem.text': 'text', 'focusItem.mark': 'mark', 'listIcon.normal': 'icons',
  'listIcon.focus': 'icons', 'counter.text': 'text', 'counter.fill': 'fill', 'counter.fillAlpha': 'opacity',
  'counter.border': 'border', 'counter.borderAlpha': 'opacity', 'boxart.tint': 'tint', 'boxart.tintAlpha': 'opacity',
  'cell.fill': 'fill', 'cell.fillEnd': 'gradient', 'cell.text': 'icons', 'cell.mark': 'border',
  'cell.markAlpha': 'opacity', 'cellFocus.fill': 'fill', 'cellFocus.fillEnd': 'gradient', 'cellFocus.fillAlpha': 'opacity',
  'cellFocus.mark': 'mark', 'cellFocus.text': 'icons', 'menuIcon.normal': 'icons', 'menuIcon.focus': 'icons',
  'label.text': 'text', 'label.fill': 'fill', 'label.fillEnd': 'gradient', 'label.border': 'border',
  'label.borderAlpha': 'opacity', 'label.fillAlpha': 'opacity', 'msg.fill': 'fill', 'msg.fillAlpha': 'opacity',
  'msg.border': 'border', 'msg.borderAlpha': 'opacity', 'msg.text': 'text', 'msg.success': 'border',
  'msg.warning': 'border', 'msg.error': 'border', 'help.fill': 'fill', 'help.fillAlpha': 'opacity',
  'help.border': 'border', 'help.borderAlpha': 'opacity', 'help.title': 'text', 'help.text': 'text',
  'dlg.fill': 'fill', 'dlg.fillAlpha': 'opacity', 'dlg.border': 'border', 'dlg.borderAlpha': 'opacity',
  'dlg.title': 'text', 'dlg.text': 'text', 'dlg.option': 'text', 'dlg.selection': 'fill',
  'dlg.selectionAlpha': 'opacity', 'dlg.dim': 'dim', 'bar.fill': 'fill', 'bar.fillAlpha': 'opacity',
  'bar.border': 'border', 'bar.borderAlpha': 'opacity', 'bar.icon': 'icons', 'bar.iconAlpha': 'opacity',
  'bar.track': 'fill', 'bar.trackAlpha': 'opacity', 'bar.value': 'fill', 'bar.valueAlpha': 'opacity',
  'osk.fill': 'fill', 'osk.fillAlpha': 'opacity', 'osk.border': 'border', 'osk.borderAlpha': 'opacity',
  'osk.text': 'text', 'osk.textFocus': 'text', 'osk.key': 'fill', 'osk.keyAlpha': 'opacity',
  'osk.keyFocus': 'fill', 'osk.keyFocusAlpha': 'opacity', 'osk.keyBorder': 'border', 'osk.keyBorderAlpha': 'opacity',
  'osk.keyBorderFocus': 'border', 'osk.keyBorderFocusAlpha': 'opacity', 'load.fill': 'fill', 'load.fillAlpha': 'opacity',
  'load.text': 'text', 'charge.fill': 'fill', 'charge.fillAlpha': 'opacity', 'charge.text': 'text',
  'roll.text': 'text', 'roll.textAlpha': 'opacity', 'roll.selectText': 'text', 'roll.selectTextAlpha': 'opacity',
  'roll.fill': 'fill', 'roll.fillAlpha': 'opacity', 'roll.selectFill': 'fill', 'roll.selectFillAlpha': 'opacity',
  'roll.border': 'border', 'roll.borderAlpha': 'opacity', 'terminal.text': 'text', 'terminal.background': 'fill',
  'footer.text': 'text', 'pic.backdrop': 'fill', 'pic.backdropEnd': 'gradient', 'pic.caption': 'text',
  'pic.title': 'text', 'pic.desc': 'text', 'pic.line': 'line', 'pic.panel.fill': 'fill',
  'pic.panel.border': 'border', 'pic.tile.fill': 'fill', 'pic.tile.border': 'border', 'pic.tile.icon': 'icons',
  'pic.tile.label': 'text', 'pic.tileFocus.fill': 'fill', 'pic.tileFocus.border': 'border', 'pic.tileFocus.icon': 'icons',
  'pic.tileFocus.label': 'text', 'pic.dot': 'fill', 'pic.dotFocus': 'fill', 'deco.headerLine': 'line',
  'deco.footerLine': 'line', 'deco.pill': 'fill', 'deco.pillBorder': 'border', 'deco.panel': 'fill',
  'deco.panelBorder': 'border', 'deco.frame': 'border', 'deco.text': 'text', 'tile.fill': 'fill',
  'tile.fillEnd': 'gradient', 'tile.text': 'text', 'tile.mark': 'border', 'tile.markAlpha': 'opacity',
  'tile.ink': 'text', 'tileFocus.fill': 'fill', 'tileFocus.fillEnd': 'gradient', 'tileFocus.fillAlpha': 'opacity',
  'tileFocus.text': 'text', 'tileFocus.mark': 'border', 'tileFocus.ink': 'text', 'tileBar.text': 'text',
  'tileBar.fill': 'fill', 'tileBar.fillEnd': 'gradient', 'tileBar.fillAlpha': 'opacity', 'tileBar.border': 'border',
  'tileBar.borderAlpha': 'opacity', 'boot.background': 'fill', 'boot.gradient': 'gradient', 'boot.title': 'text',
  'boot.line': 'line', 'boot.caption': 'text', 'hint.lr.glyph': 'icons', 'hint.lr.text': 'text',
  'hint.ud.glyph': 'icons', 'hint.ud.text': 'text', 'hint.a.glyph': 'icons', 'hint.a.text': 'text',
  'hint.b.glyph': 'icons', 'hint.b.text': 'text', 'hint.c.glyph': 'icons', 'hint.c.text': 'text',
  'hint.x.glyph': 'icons', 'hint.x.text': 'text', 'hint.y.glyph': 'icons', 'hint.y.text': 'text',
  'hint.z.glyph': 'icons', 'hint.z.text': 'text', 'hint.menu.glyph': 'icons', 'hint.menu.text': 'text',
};

// The picture menu's texts of each item (ui.js itemTextRows).
for (const item of MENU_ITEMS) for (const f of ['title', 'short', 'desc']) SETTING_ICONS[`menu.items.${item}.${f}`] = 'textContent';
for (const k of ['main', 'content', 'apps', 'settings', 'info', 'charge']) {
  SLOT_ICONS[`wall.${k}.background`] = 'fill';
  SLOT_ICONS[`wall.${k}.gradient`] = 'gradient';
}

// The kind of each value of a picture-menu layer (scene.js PROPS, by layer
// kind), of a wallpaper decoration (DECOR_PROPS) and of a boot picture's
// layer (SPLASH_PROPS); the specs made from them below carry it.
export const PROP_ICONS = {
  layer: {
    image: { opacity: 'opacity' },
    rect: { x: 'offset', y: 'offset', w: 'width', h: 'height', radius: 'radius', border: 'borderWidth', fillAlpha: 'opacity' },
    line: { x: 'offset', y: 'offset', w: 'length', thick: 'borderWidth' },
    text: { text: 'textContent', size: 'textSize', x: 'offset', y: 'offset', w: 'width', align: 'align' },
    tiles: {
      rule: 'layout', w: 'width', small: 'height', names: 'label', size: 'size', gap: 'gap', radius: 'radius', border: 'borderWidth',
      icon: 'size', x: 'offset', y: 'offset', fillAlpha: 'opacity', labels: 'label', labelSize: 'textSize',
    },
    tileFocus: { grow: 'size', border: 'borderWidth', fillAlpha: 'opacity', marker: 'textContent' },
    dots: { y: 'offset', size: 'size', gap: 'gap' },
  },
  decor: {
    on: 'shown', gap: 'gap', inset: 'offset', thick: 'borderWidth', pad: 'padding', radius: 'radius', border: 'borderWidth',
    fillAlpha: 'opacity', text: 'textContent', size: 'textSize', margin: 'offset', corner: 'place',
  },
  splash: { text: 'textContent', size: 'textSize', y: 'offset', align: 'align', on: 'shown', w: 'length', thick: 'borderWidth', x: 'offset' },
};
// The made specs' kinds, by path (filled where they are made).
const MADE_ICONS = {};

// The Bootstrap icon of a setting by the path it edits, or of a colour slot.
export function settingIcon(path) {
  const kind = SETTING_ICONS[path] || MADE_ICONS[path];
  return kind ? ICON[kind] : undefined;
}
export function slotIcon(id) {
  return SLOT_ICONS[id] ? ICON[SLOT_ICONS[id]] : undefined;
}

// ---------------------------------------------------------------- picture menu

// The values of every template layer as control specs: [path, kind, label,
// options, when, note, section]. Shown only while that template is chosen;
// text sizes, alignments and fixed text go in the Text section.
const TEXT_PROPS = new Set(['text', 'size', 'align', 'labelSize']);
export const LAYER_SPECS = [];
const LAYER_PATHS = {};
for (const [tid, tpl] of Object.entries(TEMPLATES)) {
  for (const l of tpl.layers) {
    // Only the values this template's layer has (a later value such as a row
    // width does not show on templates that do not use it).
    for (const [prop, meta] of Object.entries(PROPS[l.kind]).filter(([k]) => k in l.props)) {
      const path = layerPath(tid, l.role, prop);
      const when = (t) => t.launcher.layout === 'pictures' && t.menu.template === tid;
      const section = (l.kind === 'text' && TEXT_PROPS.has(prop)) || prop === 'labelSize' ? 'text' : 'shape';
      let spec;
      if (meta.choices) spec = [path, 'seg', meta.label, meta.choices, when, null, section];
      else if (meta.bool) spec = [path, 'check', meta.label, null, when, null, section];
      else if (meta.text) spec = [path, 'text', meta.label, [meta.text], when, null, section];
      else spec = [path, 'range', meta.label, [meta.min, meta.max, meta.step], when, null, section];
      LAYER_SPECS.push(spec);
      MADE_ICONS[path] = (PROP_ICONS.layer[l.kind] || {})[prop];
      (LAYER_PATHS[l.part] ||= []).push(path);
    }
  }
}

EDITORS.menuPictures = ['Menu pictures', ['launcher.layout', 'menu.template', 'menu.nav', 'menu.hints', 'menu.title', 'menu.footerText'],
  'The main menu as eight full-screen pictures, one per item: the console shows the focused item\'s picture over an invisible list. Each is drawn from the template or is your own 640×480 picture. Text drawn into the pictures does not follow the console\'s language or font setting.'];
for (const [part, [title, note]] of Object.entries(LAYER_PARTS)) {
  EDITORS[part] = [title, LAYER_PATHS[part] || [], note + (note ? ' ' : '') + 'Drawn into the menu pictures; the console shows them as they are.'];
}

// ---------------------------------------------------------------- wallpaper decoration

// The decoration values of every wallpaper (every screen's, and each
// screen's own) as control specs; a decoration part shows the ones of the
// wallpaper the current screen uses (ui.js partSections).
export const DECOR_SPECS = [];
export const WALL_SLOT_IDS = ['all', 'main', 'content', 'apps', 'settings', 'info', 'charge'];
export const decorPath = (slot, role, prop) => (slot === 'all' ? `wallpaper.layers.${role}.${prop}` : `wallpaper.screens.${slot}.layers.${role}.${prop}`);
for (const slot of WALL_SLOT_IDS) {
  for (const l of DECOR) {
    for (const prop of Object.keys(l.props)) {
      const meta = DECOR_PROPS[prop];
      const path = decorPath(slot, l.role, prop);
      const section = ['text', 'size', 'corner', 'margin'].includes(prop) && l.role === 'text' ? 'text' : 'shape';
      let spec;
      if (meta.choices) spec = [path, 'seg', meta.label, meta.choices, null, null, section];
      else if (meta.bool) spec = [path, 'check', meta.label, null, null, null, section];
      else if (meta.text) spec = [path, 'text', meta.label, [meta.text], null, null, section];
      else spec = [path, 'range', meta.label, [meta.min, meta.max, meta.step], null, null, section];
      DECOR_SPECS.push(spec);
      MADE_ICONS[path] = PROP_ICONS.decor[prop];
    }
  }
}
for (const [part, [title, note]] of Object.entries(DECOR_PARTS)) {
  EDITORS[part] = [title, [], `${note} Drawn into the wallpaper of this screen (or of every screen, when this screen has none of its own).`];
}

// ---------------------------------------------------------------- boot, charge, reboot and shutdown pictures

// The layer values of each picture (scene.js SPLASH) as control specs; a
// picture's part shows the ones of the picture on screen (ui.js partSections).
export const SPLASH_SPECS = [];
export const splashPath = (role, layer, prop) => `boot.${role}.layers.${layer}.${prop}`;
for (const role of Object.keys(SPLASH_ROLES)) {
  for (const l of SPLASH) {
    if (l.kind === 'backdrop') continue;
    for (const prop of Object.keys(l.props)) {
      const meta = SPLASH_PROPS[prop];
      const path = splashPath(role, l.role, prop);
      const when = (t) => t.boot[role].kind === 'drawn';
      const section = l.kind === 'text' ? 'text' : 'shape';
      let spec;
      if (meta.choices) spec = [path, 'seg', meta.label, meta.choices, when, null, section];
      else if (meta.bool) spec = [path, 'check', meta.label, null, when, null, section];
      else if (meta.text) spec = [path, 'text', l.role === 'title' ? 'Text (empty: the theme name)' : meta.label, [meta.text], when, null, section];
      else spec = [path, 'range', meta.label, [meta.min, meta.max, meta.step], when, null, section];
      SPLASH_SPECS.push(spec);
      MADE_ICONS[path] = PROP_ICONS.splash[prop];
    }
  }
}
for (const [part, [title, note]] of Object.entries(SPLASH_PARTS)) EDITORS[part] = [title, [], note];
