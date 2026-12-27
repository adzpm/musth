// Runs in the page under test (page-driver.mjs, webusb: 'fake'): a
// navigator.usb whose chooser hands out consoles that play adbd's side
// (fake-adbd.mjs, the WebUSB tests' fake). The test drives it through
// window.__usb:
//
//   __usb.choose    what the browser's list gives on the next Connect:
//                   null (cancelled, or nothing in it), 'console' (a
//                   console that answers), 'busy' (one the desktop adb
//                   holds), 'auth' (one that asks for a key)
//   __usb.unplug()  pulls the cable of the console chosen last
//   __usb.requests  how many times the list was opened
//
// A console that answers reports the theme `Stock` and font mode 1 to the
// status script and refuses every other command, which the page takes as
// files it could not read.

import { FakeAdbd } from './fake-adbd.mjs';

const answers = async (cmd) => (cmd.includes('theme/active') ? { out: 'Stock\n1\n', code: 0 } : { out: '', code: 1 });

export function make(listeners) {
  const allowed = [];
  const ctl = {
    choose: null,
    requests: 0,
    fake: null,
    unplug() {
      const f = ctl.fake;
      if (!f) return;
      f.unplug();
      f.device.gone = true;
      for (const fn of listeners.disconnect) fn({ device: f.device });
    },
  };
  globalThis.__usb = ctl;
  return {
    async getDevices() {
      return allowed.filter((d) => !d.gone);
    },
    async requestDevice() {
      ctl.requests++;
      const kind = ctl.choose;
      if (!kind) throw new DOMException('No device selected.', 'NotFoundError');
      const f = new FakeAdbd({ busy: kind === 'busy', auth: kind === 'auth', shell: answers });
      ctl.fake = f;
      allowed.push(f.device);
      return f.device;
    },
  };
}
