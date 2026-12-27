// Getting a console connected: the steps from "a console and a cable" to
// "connected", the console's own words for switching ADB on, and what the
// page can tell about each step. This is the one declared place for them:
// the guide panel (guide.js) draws from it, the README shows the same path
// and steps, and tests/guide.test.mjs holds the two together. Pure: no
// DOM, no requests.
//
// The console's side is muOS 2606.0 "Andromeda", read from its sources at
// the tag 2606.0_Andromeda (MustardOS/frontend 876f00d, MustardOS/internal
// db2a3bd). The words are the English the frontend shows: its built-in
// strings (common/display/language.c); the language file
// share/language/English.json only replaces a string whose module and
// English text match one of them (language.c, apply_lang_section), so it
// changes none of these.
//
//   Main Menu rows             muxlaunch.c 71-78, language.c 1360-1368
//   Configuration rows         muxconfig.c 139-146, language.c 565-575
//   X on General: Advanced     muxconfig.c 27-34 (footer 247-253), I Understand opens it 158-178
//   the Warning, Cancel first  dialogue.c 260-269 and 781-783, language.c 300-301, 3420;
//                              Up moves to I Understand (muxconfig.c 56-60, dialogue.c 803-808)
//   Advanced, its sections     muxtweakadv.c 323-333 (footer 508-512), ui_muxshare.h 619-622,
//                              language.c 3258-3267; the top row reads
//                              "Storage  5 / 9", or 5 / 8 on a console without
//                              Bluetooth (list_frame.c 225); Left or
//                              Right on it, or L1 / R1, change the section
//                              (language.c 246, muxtweakadv.c 557-558)
//   USB Function and values    muxtweakadv.c 213, 241, language.c 192, 3312-3313, 3328-3331
//   B, Unsaved Changes, Save   muxtweakadv.c 435-459 and 540-543, dialogue.c 192 and 206-212,
//                              language.c 268, 305, 328
//   applied when saved         muxtweakadv.c 159, 182; muxshare.c 66-74 runs
//                              script/mux/tweak.sh, which starts the USB
//                              gadget for value 1 (internal tweak.sh 88-104);
//                              at boot S99muos.sh 128, 165-168: no restart
//   the value                  internal config/settings/advanced/usb_function:
//                              0 off (the default), 1 ADB, 2 MTP (usb_gadget.sh 25-31)
//   Direct Link's USB Cable    pauses USB Function while on (usb_gadget.sh
//                              96-99, 125-140, 443-447; language.c 630, 1403, 1407)
//   the name in the browser    usb_gadget.sh 50-56, 147-157: manufacturer
//                              "MustardOS", product the board name in capitals
//                              (device/<board>/config/board/name, e.g. rg35xx-h)
//   vendor and product ids     usb_gadget.sh 33-44: 1d6b and 0105 with ADB

export const RELEASE = 'muOS 2606.0';

// Inline text: plain strings, a word as the console shows it, or one of
// its buttons.
export const word = (text) => ({ word: text });
export const button = (name) => ({ button: name });

// The way to USB Function, one chip per screen, the option and its value
// at the end. `button`: the console button that opens the next screen from
// this row, when it is not A.
export const ADB_PATH = [
  { word: 'Configuration' },
  { word: 'General', button: 'X' },
  { word: 'Advanced' },
  { word: 'Storage' },
  { word: 'USB Function', value: 'Android Debug Bridge' },
];

// The same path as one line of text (the README carries it verbatim).
export function pathText(path = ADB_PATH) {
  return path.map((c) => (c.value ? `${c.word}: ${c.value}` : c.button ? `${c.word}, press ${c.button}` : c.word)).join(' › ');
}

// The walk on the console, one entry per screen or window, as the guide
// draws it: the rows it shows, the one to pick (highlighted), the button
// hints at its foot, and what to do there.
export const ADB_WALK = [
  {
    id: 'main',
    title: 'Main Menu',
    rows: ['Explore Content', 'Collection', 'History', 'Applications', 'Information', 'Configuration', 'Reboot', 'Shutdown'],
    pick: 'Configuration',
    say: ['On the ', word('Main Menu'), ', open ', word('Configuration'), '.'],
  },
  {
    id: 'config',
    title: 'Configuration',
    rows: ['General', 'Customisation', 'Connectivity', 'Profiles', 'Cores', 'Power', 'Storage', 'Backup'],
    pick: 'General',
    hints: [['A', 'Select'], ['B', 'Back'], ['X', 'Advanced']],
    hint: 'X',
    say: ['Move to ', word('General'), ' but do not open it. Press ', button('X'), ' (', word('Advanced'), ').'],
  },
  {
    id: 'warning',
    title: 'Configuration',
    under: 'config',
    dialog: { title: 'Warning', text: 'These settings are intended for advanced users.', options: ['I Understand', 'Cancel'] },
    pick: 'I Understand',
    say: ['A ', word('Warning'), ' opens with ', word('Cancel'), ' chosen. Press ', button('Up'), ' for ', word('I Understand'), ', then ', button('A'), '.'],
  },
  {
    id: 'advanced',
    title: 'Advanced',
    section: 'Storage',
    rows: ['Secondary Partition', 'External Partition', 'USB Function'],
    pick: 'USB Function',
    value: 'Android Debug Bridge',
    hints: [['◀▶', 'Change'], ['B', 'Back']],
    say: ['Press ', button('R1'), ' until the top row says ', word('Storage'), '. Go down to ', word('USB Function'), ' and press ', button('Right'), ' or ', button('Left'), ' until it says ', word('Android Debug Bridge'), '.'],
  },
  {
    id: 'save',
    title: 'Advanced',
    under: 'advanced',
    dialog: { title: 'Unsaved Changes', text: '', options: ['Save', 'Discard'] },
    pick: 'Save',
    say: ['Press ', button('B'), '. If it asks about ', word('Unsaved Changes'), ', keep ', word('Save'), ' and press ', button('A'), '. ADB is on at once; no restart.'],
  },
];

// The other values of USB Function, as the console names them.
export const USB_FUNCTION_VALUES = ['Disabled', 'Android Debug Bridge', 'Media Transfer Protocol'];

// What the console is called in the browser's USB list, and its USB ids.
// The product id is 0105 with ADB; but the gadget keeps the id it was made
// with, so a console switched from Media Transfer Protocol to ADB without
// a restart still says 0100 (usb_gadget.sh 33-40: the id is written only
// in CREATE_GADGET_SHELL, 147-157, which runs only when there is no gadget
// yet, 376-392; switching reuses it, 261-278; Disabled removes it).
export const DEVICE_NAME = {
  manufacturer: 'MustardOS',
  example: 'RG35XX-H',
  vendorId: '1d6b',
  productId: '0105',
  productIdAfterMtp: '0100',
};

// The udev rule that lets a Linux user open the console. The form is the
// one Chrome's WebUSB notes give (MODE, GROUP plugdev); TAG+="uaccess", as
// in the community rules Android's notes point to (android-udev-rules,
// packaged as android-sdk-platform-tools-common), gives the logged-in user
// access on systemd distributions, which may have no plugdev group. Both
// product ids, separated by | (udev's alternative patterns).
// Where it goes: a rules file numbered below 73, since systemd applies
// the uaccess tag in its 73-seat-late.rules (the android-udev-rules set
// uses 51).
export const UDEV_FILE = '/etc/udev/rules.d/51-musth-console.rules';

export const UDEV_RULE = `SUBSYSTEM=="usb", ATTR{idVendor}=="${DEVICE_NAME.vendorId}", ATTR{idProduct}=="${DEVICE_NAME.productId}|${DEVICE_NAME.productIdAfterMtp}", MODE="0664", GROUP="plugdev", TAG+="uaccess"`;

// ---------------------------------------------------------------- what the page can tell

// The states a transport reports that the guide reads (console.js
// STATE_TEXT has the rest of the page's words for them).
const USB_PROBLEM = new Set(['claimed', 'other-tab', 'auth', 'stalled', 'several', 'no-interface', 'error']);
const SERVER_PROBLEM = new Set(['several', 'unauthorized', 'offline', 'error']);

// States in which the page has seen one device with ADB on it, though it
// could not use it: ADB is on and the cable carries data. ('several' is
// not one of them: the page cannot tell which of the devices is the
// console.)
const USB_SEEN = new Set(['claimed', 'other-tab', 'auth', 'stalled']);
const SERVER_SEEN = new Set(['unauthorized', 'offline']);

// ctx: { kind: 'usb' | 'server' | 'off', available, offText, status:
// { state, connected, active, installing }, running, linux, lost } (lost:
// the console was unplugged, or adb stopped seeing it, since it was
// connected; not a console the page let go of or forgot).
// Every step: { id, state, title, text } with state one of
//   done     the page knows it is done
//   todo     something to do (the page cannot check it, or not yet)
//   wait     the page is checking, or waiting for the console
//   problem  the page knows what is wrong; text says what to do
//   off      cannot happen here (no WebUSB, console actions off)
export function guideModel(ctx) {
  const s = ctx.status || { state: 'checking', connected: false };
  const kind = ctx.kind;
  const usb = kind === 'usb';
  const server = kind === 'server';
  const live = Boolean(ctx.available);
  const connected = live && Boolean(s.connected);
  const checking = live && !connected && (s.state === 'checking' || s.state === 'busy' || s.state === 'slow');
  const seen = live && !connected && (usb ? USB_SEEN : server ? SERVER_SEEN : new Set()).has(s.state);
  const steps = [];

  if (usb) {
    steps.push(live
      ? { id: 'browser', state: 'done', title: 'This browser can reach USB', text: 'It has WebUSB, so the page can talk to the console itself.' }
      : { id: 'browser', state: 'problem', title: 'This browser cannot reach USB', text: 'Sending is not possible in this browser: it has no WebUSB. Export .muxthm works in any browser. To send, open this page in desktop Chrome, Edge or Opera, or run python3 server.py.' });
  }
  if (server) {
    const missing = s.state === 'no-adb';
    const down = s.state === 'server';
    steps.push({
      id: 'adb',
      state: missing || down ? 'problem' : s.state === 'checking' ? 'wait' : 'done',
      title: missing ? 'The local server has not found adb' : down ? 'The local server is not answering' : 'The local server has found adb',
      text: missing
        ? 'Install Android platform-tools, or set MUSTH_ADB to the adb program, then restart python3 server.py.'
        : down
          ? 'Start python3 server.py again and reload this page.'
          : s.state === 'checking' ? 'Checking…' : 'It sends to the console through adb.',
    });
  }

  const noInterface = live && s.state === 'no-interface';
  steps.push({
    id: 'setting',
    state: connected || seen ? 'done' : noInterface ? 'problem' : 'todo',
    title: 'Switch on ADB on the console',
    text: connected
      ? 'Done: the console answers over ADB.'
      : seen
        ? 'Done: the console offers ADB.'
        : noInterface
        ? 'The device you chose does not offer ADB. Set USB Function to Android Debug Bridge on the console.'
        : 'Set USB Function to Android Debug Bridge. It is off when muOS is new.',
  });

  // A device without ADB that the browser lists has a cable that carries
  // data too.
  const cableSeen = seen || noInterface;
  steps.push({
    id: 'cable',
    state: connected || cableSeen ? 'done' : 'todo',
    title: 'Plug it into this computer',
    text: connected ? 'Done.' : cableSeen ? `Done: ${usb ? 'the browser' : 'adb'} sees the console.` : 'Use a USB cable that carries data. A cable that only charges is the usual reason a console does not show up.',
  });

  let connect;
  if (!live) {
    connect = { state: 'off', text: usb ? 'Not in this browser.' : ctx.offText || 'Console actions are off on this page.' };
  } else if (connected) {
    connect = { state: 'done', text: 'Done.' };
  } else if (checking) {
    connect = { state: 'wait', text: 'Checking…' };
  } else if (usb) {
    connect = USB_PROBLEM.has(s.state)
      ? { state: 'problem', text: (s.state === 'claimed' && ctx.linux ? USB_TEXT.claimedLinux : USB_TEXT[s.state]) || s.message || 'The console could not be opened.' }
      : { state: 'todo', text: `${ctx.lost ? 'The console is no longer connected. Plug it in again, then press Connect…' : 'Press Connect…'} and choose the console in the browser’s list. It is listed by its board name in capitals, such as ${DEVICE_NAME.example}.` };
  } else if (server && (s.state === 'no-adb' || s.state === 'server')) {
    connect = { state: 'off', text: 'Waiting for the local server and adb.' };
  } else {
    connect = SERVER_PROBLEM.has(s.state)
      ? { state: 'problem', text: SERVER_TEXT[s.state] || s.message || 'adb could not reach the console.' }
      : { state: 'wait', text: `${ctx.lost ? 'adb no longer sees the console. Plug it in again. ' : 'Waiting for adb to see the console. '}The page checks every few seconds.` };
  }
  steps.push({ id: 'connect', title: usb ? 'Choose it in the browser' : 'adb finds the console', ...connect });

  const busy = s.state === 'busy' || s.state === 'slow' || ctx.running;
  const installing = s.installing !== null && s.installing !== undefined;
  steps.push(connected
    ? { id: 'ready', state: 'done', title: 'Connected', text: `${s.active ? `The console shows ${s.active}.` : 'The console is connected.'} ${installing ? 'An install is still running on it; Send comes back when it has finished.' : busy ? 'Busy with the last action.' : 'Send to console sends the theme to it now.'}` }
    : { id: 'ready', state: live ? 'todo' : 'off', title: 'Not connected yet', text: 'The page says so here, and Send to console sends the theme.' });

  return { kind, connected, steps, trouble: troubleList(ctx, s) };
}

const USB_TEXT = {
  claimed: 'Another program holds the console, most likely the desktop adb server. Run adb kill-server, then press Check again.',
  // On Linux the browser gives the same refusal when the user may not open
  // the device at all.
  claimedLinux: 'The console could not be opened. On Linux this is most often a missing udev rule (see It still does not show up, below). Otherwise another program holds it, most likely the desktop adb server: run adb kill-server. Then press Check again.',
  'other-tab': 'Another tab of this page has the console. Use that tab or close it, then press Check again.',
  auth: 'The console asks for an adb key, which this page does not give. Use python3 server.py instead.',
  stalled: 'The console stopped answering. Unplug the cable, plug it in again, then press Check again.',
  several: 'More than one device with ADB is plugged in. Unplug the others, or press Connect… and pick one.',
  'no-interface': 'The device you chose has no ADB. Switch ADB on (the step above), then press Connect… again.',
};
const SERVER_TEXT = {
  several: 'adb sees more than one device. Unplug the others.',
  unauthorized: 'adb is not authorised on the console. Unplug it and plug it in again.',
  offline: 'adb sees the console but it is offline. Unplug it and plug it in again.',
};

// "It still does not show up": the real causes in the order they happen,
// each with what to do. `likely` marks the one the page's state points to.
function troubleList(ctx, s) {
  const usb = ctx.kind === 'usb';
  const st = ctx.available ? s.state : 'no-webusb';
  // Once a device with ADB has been seen, the cable and the setting are not
  // what is wrong.
  const seen = ctx.available && !s.connected && (usb ? USB_SEEN : SERVER_SEEN).has(st);
  const list = seen ? [] : [
    {
      id: 'cable',
      title: 'The cable only charges',
      text: 'Many USB cables carry power only. If the console does not show up, try the other port and another cable; cables that only charge are the usual cause.',
    },
    {
      id: 'setting',
      title: 'ADB is not switched on',
      text: 'Check that USB Function says Android Debug Bridge. It takes effect when you leave Advanced and save; no restart is needed. While Configuration › Connectivity › Direct Link › USB Cable is on, USB Function is paused: set USB Cable to Disabled.',
      likely: st === 'no-interface',
    },
  ];
  if (ctx.linux) {
    list.push({
      id: 'linux',
      title: 'Linux does not let you open it',
      text: `On most Linux systems USB devices are read-only for users. Save this udev rule as ${UDEV_FILE} (its number must be below 73, or systemd does not apply uaccess), run sudo udevadm control --reload-rules, then plug the console in again. On a system without systemd, also add your user to the plugdev group.`,
      code: UDEV_RULE,
      likely: usb && st === 'claimed',
    });
  }
  if (usb) {
    list.push({
      id: 'holder',
      title: 'Another program holds the console',
      text: 'Only one program can use the console at a time. Run adb kill-server to stop the desktop adb server, close other tabs of this page, then press Check again.',
      likely: st === 'claimed' || st === 'other-tab',
    });
    list.push({
      id: 'browser',
      title: 'This browser has no WebUSB',
      text: 'Firefox and Safari cannot reach USB devices. Use desktop Chrome, Edge or Opera, or run python3 server.py. Export .muxthm works in any browser.',
      likely: st === 'no-webusb',
    });
  }
  return list.map((t) => ({ likely: false, ...t }));
}
