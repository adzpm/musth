// The console rules from console-rules.json as functions: the same checks,
// quoting and scripts as the local server's (musth/console.py), so the two
// transports cannot drift apart in what they run on a console.

export function makeRules(json) {
  const fixed = { prefix: json.prefix, themeDir: json.themeDir, activeFile: json.activeFile };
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
  return {
    json,
    prefix: json.prefix,
    shotFile: json.shotFile,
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
    // active, font, and the console's own Glyph Sizes that are not Default
    // (statusLines); the twin of parse_status in musth/console.py, with the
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
      return { active: values.active, font: values.font, glyphOverrides };
    },
    exitText(code) {
      return json.exitCodes[String(code)] || null;
    },
  };
}
