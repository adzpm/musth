// The console rules from console-rules.json as functions: the same checks,
// quoting and scripts as the local server's (musth/console.py), so the two
// transports cannot drift apart in what they run on a console.

export function makeRules(json) {
  const fixed = Object.fromEntries(json.fixedKeys.map((k) => [k, json[k]]));
  const reserved = new Set(json.reservedFolders || []);
  const re = {};
  for (const [name, src] of Object.entries(json.patterns)) re[name] = new RegExp(src, 'u');
  const checks = {};
  for (const [key, pattern] of Object.entries(json.placeholders)) checks[key] = re[pattern];
  // A single-quoted shell word for any string.
  const quote = (v) => `'${String(v).replaceAll("'", "'\\''")}'`;
  const checkValue = (key, value) => {
    if (!Object.hasOwn(checks, key)) throw new Error(`refused: ${key} is not a value a script takes`);
    if (!(typeof value === 'string' && checks[key].test(value))) throw new Error(`refused: bad value for ${key}`);
    if (key === 'folder' && reserved.has(value)) throw new Error(`refused: ${value} is not a theme`);
  };
  const assetLimit = (name) => Number(json[json.assets.limits[name.startsWith('font-') ? 'font' : 'icon']]);
  // readTmp's output as bytes, or an Error thrown: the size line, then
  // exactly that many two-digit hex tokens, no more than `limit`. Anything
  // else (a PTY's stray bytes, od eliding a repeat with *, a short read) is
  // refused rather than guessed at. The twin of decode_hex in
  // musth/console.py; tests/vectors/hex-decode.json holds both to it.
  const decodeHex = (text, limit) => {
    const body = String(text).replace(/\r/g, '');
    const nl = body.indexOf('\n');
    const first = (nl < 0 ? body : body.slice(0, nl)).replace(/^[ \t]+|[ \t]+$/g, '');
    if (!/^[0-9]{1,9}$/.test(first)) throw new Error('the console answered with something that is not the file');
    const size = Number(first);
    if (size > limit) throw new Error(json.exitCodes['14']);
    const tokens = nl < 0 ? [] : body.slice(nl + 1).split(/[ \n]+/).filter(Boolean);
    if (tokens.length !== size || !tokens.every((t) => /^[0-9a-f]{2}$/.test(t))) throw new Error('the file did not arrive intact');
    return Uint8Array.from(tokens, (t) => parseInt(t, 16));
  };
  return {
    json,
    prefix: json.prefix,
    shotFile: json.shotFile,
    shotLimit: Number(json.maxShotBytes),
    // How much of readTmp's output may be read for a file of `limit`
    // bytes: its size line, then 16 bytes a line as " xx" each, with CR LF
    // line ends (the twin of hex_cap in musth/console.py).
    hexCap: (limit) => Math.ceil(limit / 16) * 50 + 256,
    decodeHex,
    assets: json.assets.names,
    // Where an asset is copied before it is read, what it may be (by the
    // file name the script found it under) and how large: all from
    // assets in the rules, as musth/console.py reads them.
    assetFile: (name) => json.assets.file.replace('{name}', name),
    assetKinds: (name) => [...json.assets.kinds[name.startsWith('font-') ? 'font' : 'icon']],
    assetLimit: (name) => assetLimit(name),
    quote,
    // A rules script with each {placeholder} replaced by a quoted value.
    // Fails closed, like script() in musth/console.py: every value must be
    // for a placeholder the rules list and match its pattern; values for the
    // fixed keys are refused; a {name} that is neither is refused.
    script(name, values = {}) {
      for (const [key, value] of Object.entries(values)) checkValue(key, value);
      const src = json.scripts[name];
      if (typeof src !== 'string') throw new Error(`no script ${name}`);
      return src.replace(/\{(\w+)\}/g, (_, k) => {
        if (Object.hasOwn(fixed, k)) return quote(fixed[k]);
        if (!Object.hasOwn(checks, k)) throw new Error(`refused: the ${name} script has an unknown placeholder {${k}}`);
        if (!Object.hasOwn(values, k)) throw new Error(`refused: no value for {${k}}`);
        return quote(values[k]);
      });
    },
    folderFor(slug) {
      if (typeof slug !== 'string' || !re.slug.test(slug)) throw new Error('theme name must be lower-case letters, digits and dashes');
      return json.prefix + slug;
    },
    checkFolder(folder) {
      if (typeof folder !== 'string' || !re.folder.test(folder) || reserved.has(folder)) throw new Error('bad theme folder name');
      return folder;
    },
    // active, font, the console's own Glyph Sizes that are not Default and
    // the further settings (statusLines, settingLines); the twin of parse_status in musth/console.py, with the
    // same rules (tests/vectors/status.json): split on \n only; the active
    // line loses trailing \r only, since folder names may end in spaces; the
    // others lose spaces, tabs and \r at both ends; ASCII digits only.
    parseStatus(out) {
      const lines = String(out).split('\n');
      const values = Object.fromEntries(json.statusLines.map((name, i) => {
        const line = lines[i] || '';
        return [name, name === 'active' ? line.replace(/\r+$/, '') : line.replace(/^[ \t\r]+|[ \t\r]+$/g, '')];
      }));
      const glyphOverrides = {};
      for (const [key, part] of [['glyphList', 'list'], ['glyphHeader', 'header'], ['glyphFooter', 'footer'], ['glyphGrid', 'grid']]) {
        const v = values[key];
        if (/^-?[0-9]{1,4}$/.test(v) && Number(v) !== json.glyphSettings.default) glyphOverrides[part] = Number(v);
      }
      // The further settings (settingLines): integers only as ASCII digits
      // within their range, text only when it matches its pattern.
      const settings = {};
      for (const [name, rule] of Object.entries(json.settingLines)) {
        if (name === 'comment') continue;
        const v = values[name];
        if (rule.pattern) {
          if (re[rule.pattern].test(v)) settings[name] = v;
        } else if (/^[0-9]{1,4}$/.test(v) && Number(v) >= rule.min && Number(v) <= rule.max) settings[name] = Number(v);
      }
      // A held install lock (its age in seconds) and the last install's own
      // answer as the console kept it ({ upload, code }), or null.
      const installing = /^[0-9]{1,9}$/.test(values.installing) ? Number(values.installing) : null;
      const last = re.lastInstall.exec(values.lastInstall);
      const lastInstall = last ? { upload: last[1], code: Number(last[2]) } : null;
      return { active: values.active, font: values.font, glyphOverrides, settings, installing, lastInstall };
    },
    // A message of the rules with its {names} filled in.
    message(name, values) {
      return json.messages[name].replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ''));
    },
    exitText(code) {
      return json.exitCodes[String(code)] || null;
    },
  };
}
