// When the 2606.0 frontend plays each theme sound, as read from its sources
// (MustardOS frontend, tag 2606.0_Andromeda), and what the preview plays for
// its keys and windows. Pure data and functions; no page needed.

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
  navigate: 'Moving the focus with the D-pad: in every list, the main menu, a dialogue\'s buttons, the keyboard\'s keys and the passcode digits.',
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

// A console button pressed in the preview: 'up', 'down', 'left', 'right',
// 'a', 'b' or 'menu', on `screen` with `overlay` shown and item `focus`
// focused. Returns { sound, screen?, overlay?, focus? }: the sound the
// console plays (or null) and where the preview goes.
export function consoleRule(button, { screen, overlay = 'none', focus = 0 }) {
  const arrow = ARROWS.has(button);
  // The help window takes the buttons: B closes it, the D-pad scrolls it.
  if (overlay === 'help') return button === 'b' ? { sound: 'info_close', overlay: 'none' } : { sound: null };
  // A confirm dialogue opens with No focused (dialogue.c, safe_default), as
  // the preview draws it: A and B both back out.
  if (overlay === 'dialog') {
    if (arrow) return { sound: 'navigate' };
    if (button === 'a' || button === 'b') return { sound: 'info_close', overlay: 'none' };
    return { sound: null };
  }
  // The on-screen keyboard: A types the focused key, B is backspace.
  if (overlay === 'keyboard') {
    if (arrow) return { sound: 'navigate' };
    if (button === 'a' || button === 'b') return { sound: 'keypress' };
    return { sound: null };
  }
  if (!PASS.has(overlay)) return { sound: null };
  if (arrow) return { sound: 'navigate' };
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
    // muxpass.c: the right code plays "done", a wrong one the error; the
    // preview takes the code as right. Menu does nothing there.
    if (button === 'a') return { sound: 'muos' };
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
