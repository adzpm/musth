// When the 2606.0 frontend plays each theme sound, as read from its sources
// (MustardOS frontend, tag 2606.0_Andromeda), and what the preview plays for
// its keys and windows. Pure data and functions; no page needed.

import { navMove } from './scene.js';
import { gridMove } from './tiles.js';

// The library's groups, by when the console plays the sounds.
export const SOUND_GROUPS = [
  ['In every menu', ['navigate', 'confirm', 'back', 'option', 'error']],
  ['Help and messages', ['info_open', 'info_close']],
  ['Typing', ['keypress']],
  ['Finished actions', ['muos']],
  ['Starting and stopping', ['startup', 'reboot', 'shutdown']],
];

// In plain words, with where the frontend does it.
export const SOUND_WHEN = {
  // module/muxshare.c gen_step_movement, muxlaunch.c list_nav_move,
  // common/ui/nav.c list_win_step, dialogue.c dialogue_handle_dpad,
  // osk.c key_up/key_down/key_left/key_right, muxpass.c handle_up/down/left/right.
  navigate: 'Moving the focus with the D-pad: up and down in every list, the main menu as its layout moves, a dialogue\'s buttons, the keyboard\'s keys and the passcode digits. Silent where an arrow does nothing, such as left and right in a list.',
  // muxlaunch.c handle_a, muxplore.c process_load, muxconfig.c, muxapp.c,
  // muxinfo.c handle_a; dialogue.c dialogue_play_dismiss (an answer that is not the cancel one).
  confirm: 'Pressing A to open an item, and answering yes in a dialogue.',
  // muxplore.c, muxconfig.c, muxapp.c, muxinfo.c handle_b; muxpass.c (not at boot); osk.c close_osk.
  back: 'Pressing B to leave a screen, and closing the on-screen keyboard. The main menu has none: B there moves the focus to the first item.',
  // common/ui/nav.c move_option; osk.c key_swap.
  option: 'Changing a setting\'s value with left and right in the settings screens, and switching the keyboard\'s letters and symbols.',
  // muxpass.c handle_a (wrong code), muxplore.c handle_x/handle_y, osk.c key_space (full), and others.
  error: 'Something that cannot be done: a wrong passcode, an action on a folder that only works on a game, a full text field.',
  // muxlaunch.c, muxplore.c, muxconfig.c handle_help; muxshare.c show_content_information.
  info_open: 'Opening the help window with Menu, or an item\'s information.',
  // muxshare.c handle_msgbox_dismiss, toggle_content_preview; dialogue.c dialogue_play_dismiss (cancel or B).
  info_close: 'Closing the help window or a message, and answering no or backing out of a dialogue.',
  // osk.c key_backspace/key_clear/key_space; muxnetprofile.c, muxrtc.c keyboard presses.
  keypress: 'Typing on the on-screen keyboard: a key, backspace, space.',
  // muxpass.c handle_a; muxtheme.c, muxarchive.c, muxshot.c, muxpicker.c, muxcollect.c, muxhistory.c removals.
  muos: 'A finished action: the right passcode, or something removed (a theme, an archive, a screenshot, a collection or history entry).',
  // muxfrontend.c init_audio: once per boot (CHIME_DONE), only with
  // settings/general/chime on (off by default) and no boot passcode.
  startup: 'Once when the console has started, only with Startup Chime on (Configuration › Customisation; off by default) and no boot passcode.',
  // muxfrontend.c module_exit: play_sound_wait, which gives up after 5 s.
  reboot: 'When the console restarts, with the reboot picture; it waits for the sound to end, 5 seconds at most.',
  shutdown: 'When the console switches off, with the shutdown picture; it waits for the sound to end, 5 seconds at most.',
};

// Main menu items in order (muxlaunch.c entries) and the preview screen each
// opens.
const MAIN_TO = ['content', 'content', 'content', 'apps', 'info', 'settings', 'reboot', 'shutdown'];
// Windows that leave the buttons to the screen under them.
const PASS = new Set(['none', 'message', 'volume', 'brightness']);
const ARROWS = new Set(['up', 'down', 'left', 'right']);

// Whether a D-pad press moves the focus, and so plays navigate: the console
// plays it whenever it steps the focus (muxlaunch.c list_nav_move,
// muxshare.c gen_step_movement) and stays silent where an arrow does
// nothing.
// - Main menu as a list: up and down only. Left and right reach list_nav
//   only with a horizontal or split NAVIGATION_TYPE (muxlaunch.c
//   handle_left/right), and the list layout writes type 0.
// - Main menu as a grid, row or rail: [grid] NAVIGATION_TYPE 2 swaps the
//   axes (input.c apply_direction_axis_swap) and every arrow steps
//   (handle_up/down step always, handle_left/right step on a horizontal
//   grid or a one-row carousel).
// - Main menu as pictures: the D-pad pattern decides, exactly as the preview
//   moves (scene.js navMove): an arrow that moves the focus sounds.
// - Content, applications, settings and information lists: up and down only
//   (list_nav.c handle_list_nav_left/right act on grids and carousels, which
//   musth's lists are not; muxconfig.c left/right act only on its warning;
//   muxinfo.c has none).
// - Passcode: every arrow (muxpass.c: up and down change a digit, left and
//   right move between digits).
// - A content grid (`grid`: { cols, rows, n, type }, web/tiles.js): an arrow
//   sounds when it moves the focus (tiles.js gridMove; list_nav.c plays
//   navigate on every step).
export function arrowSteps(button, { screen, focus = 0, layout = 'list', nav = 'list', grid = null }) {
  const vertical = button === 'up' || button === 'down';
  if (screen === 'passcode') return true;
  if (grid) return gridMove(grid.cols, grid.rows, grid.n, focus, button, grid.type) !== focus;
  if (screen !== 'main') return vertical;
  if (layout === 'pictures') return navMove(nav, focus, button) !== focus;
  if (layout === 'grid' || layout === 'row' || layout === 'rail') return true;
  return vertical;
}

// A console button pressed in the preview: 'up', 'down', 'left', 'right',
// 'a', 'b' or 'menu'. `ctx`: the screen, the window over it, the focused
// item, the main menu's layout and D-pad pattern, whether a confirm
// dialogue has Yes focused, and whether a passcode digit was changed.
// Returns { sound, screen?, overlay?, focus?, dialogYes?, digit?, cursor? }:
// the sound the console plays (or null) and what the preview changes.
export function consoleRule(button, ctx) {
  const { screen, overlay = 'none', focus = 0, dialogYes = false, codeChanged = false } = ctx;
  const c = { layout: 'list', nav: 'list', ...ctx, focus };
  const arrow = ARROWS.has(button);
  const vertical = button === 'up' || button === 'down';
  // The help window takes the buttons: B closes it, the D-pad scrolls it
  // without a sound (list_nav.c scroll_help_content).
  if (overlay === 'help') return button === 'b' ? { sound: 'info_close', overlay: 'none' } : { sound: null };
  // A confirm dialogue opens with No focused (dialogue.c safe_default). Its
  // buttons step on one axis: up and down on the screen (handle_up/down
  // pass !swap_axis, handle_left/right pass swap_axis, and the axis swap
  // turns them round together), wrapping between Yes and No. A answers:
  // confirm for Yes, info_close for No; B backs out (dialogue_play_dismiss).
  if (overlay === 'dialog') {
    if (vertical) return { sound: 'navigate', dialogYes: !dialogYes };
    if (button === 'a') return { sound: dialogYes ? 'confirm' : 'info_close', overlay: 'none' };
    if (button === 'b') return { sound: 'info_close', overlay: 'none' };
    return { sound: null };
  }
  // The on-screen keyboard (no axis swap while it shows): every arrow moves
  // between keys, A types the focused key, B is backspace.
  if (overlay === 'keyboard') {
    if (arrow) return { sound: 'navigate' };
    if (button === 'a' || button === 'b') return { sound: 'keypress' };
    return { sound: null };
  }
  if (!PASS.has(overlay)) return { sound: null };
  if (arrow) {
    const out = { sound: arrowSteps(button, c) ? 'navigate' : null };
    if (screen === 'passcode') {
      if (vertical) out.digit = button === 'up' ? 1 : -1;
      else out.cursor = button === 'right' ? 1 : -1;
    }
    return out;
  }
  if (screen === 'main') {
    if (button === 'a') {
      const to = MAIN_TO[focus] || 'content';
      // Trust Power Actions is on by default: no question, the picture and
      // the sound straight away (muxlaunch.c handle_a, muxfrontend.c module_exit).
      if (to === 'reboot' || to === 'shutdown') return { sound: to, overlay: to };
      return { sound: 'confirm', screen: to };
    }
    if (button === 'b') return focus ? { sound: 'navigate', focus: 0 } : { sound: null };
    return { sound: 'info_open', overlay: 'help' };
  }
  if (screen === 'passcode') {
    // muxpass.c handle_a: the right code plays "done", a wrong one the
    // error. The preview takes the code shown when the screen opens as the
    // right one; change a digit with up or down and A plays the error.
    // Menu does nothing there.
    if (button === 'a') return { sound: codeChanged ? 'error' : 'muos' };
    if (button === 'b') return { sound: 'back', screen: 'main' };
    return { sound: null };
  }
  if (button === 'a') return { sound: 'confirm' };
  if (button === 'b') return { sound: 'back', screen: 'main' };
  return { sound: 'info_open', overlay: 'help' };
}

// A window shown or hidden from the page (Over the screen): the sound of
// what the console does to show or leave it.
const OPENS = { help: 'info_open', keyboard: 'confirm', bootlogo: 'startup', reboot: 'reboot', shutdown: 'shutdown' };
const CLOSES = { help: 'info_close', dialog: 'info_close', keyboard: 'back' };
export function overlaySound(from, to) {
  if (from === to) return null;
  return OPENS[to] || CLOSES[from] || null;
}
