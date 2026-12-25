// Page side of tools/picture-exports.mjs: exports a theme through the page's
// own modules (ui.js buildArchive) with the preview switches fixed.
import * as K from '/ui.js';
import { normalize } from '/scheme.js';

K.state.preview.playMotion = false;
K.state.preview.showTitle = true;
K.state.preview.bluetooth = false;
K.state.preview.network = false;

window.px = {
  async archive(theme) {
    K.loadTheme(normalize(theme), 'theme.json');
    const zip = await K.buildArchive();
    let bin = '';
    for (let i = 0; i < zip.length; i += 0x8000) bin += String.fromCharCode(...zip.subarray(i, i + 0x8000));
    return btoa(bin);
  },
};
window.pxReady = true;
