// The console rules from console-rules.json as functions: the same checks,
// quoting and scripts as the local server's (musth/console.py), so the two
// transports cannot drift apart in what they run on a console.

export function makeRules(json) {
  const re = {};
  for (const [name, src] of Object.entries(json.patterns)) re[name] = new RegExp(src, 'u');
  const checks = {};
  for (const [key, pattern] of Object.entries(json.placeholders)) checks[key] = re[pattern];
  // A single-quoted shell word for any string.
  const quote = (v) => `'${String(v).replaceAll("'", "'\\''")}'`;
  return {
    json,
    prefix: json.prefix,
    shotFile: json.shotFile,
    quote,
    // A rules script with each {placeholder} replaced by a quoted value;
    // every value given is first checked against its placeholder's pattern.
    script(name, values = {}) {
      for (const [key, value] of Object.entries(values)) {
        if (checks[key] && !(typeof value === 'string' && checks[key].test(value))) throw new Error(`refused: bad value for ${key}`);
      }
      const all = { prefix: json.prefix, themeDir: json.themeDir, activeFile: json.activeFile, ...values };
      const src = json.scripts[name];
      if (typeof src !== 'string') throw new Error(`no script ${name}`);
      return src.replace(/\{(\w+)\}/g, (_, k) => {
        if (!(k in all)) throw new Error(`missing value for {${k}}`);
        return quote(all[k]);
      });
    },
    folderFor(slug) {
      if (typeof slug !== 'string' || !re.slug.test(slug)) throw new Error('theme name must be lower-case letters, digits and dashes');
      return json.prefix + slug;
    },
    checkFolder(folder) {
      if (typeof folder !== 'string' || !re.folder.test(folder)) throw new Error('bad theme folder name');
      return folder;
    },
    // active, font, and the console's own Glyph Sizes that are not Default
    // (statusLines); the twin of parse_status in musth/console.py.
    parseStatus(out) {
      const lines = String(out).split('\n').map((l) => l.replace(/\r$/, '').trim());
      const values = Object.fromEntries(json.statusLines.map((name, i) => [name, lines[i] || '']));
      const glyphOverrides = {};
      for (const [key, part] of [['glyphList', 'list'], ['glyphHeader', 'header'], ['glyphFooter', 'footer'], ['glyphGrid', 'grid']]) {
        const v = values[key];
        if (/^-?\d{1,4}$/.test(v) && Number(v) !== json.glyphSettings.default) glyphOverrides[part] = Number(v);
      }
      return { active: values.active, font: values.font, glyphOverrides };
    },
    exitText(code) {
      return json.exitCodes[String(code)] || null;
    },
  };
}
