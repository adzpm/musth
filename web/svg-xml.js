// A strict XML reader for SVG icons, the same code in the browser and in
// Node. It reads a narrow, well-defined subset of XML 1.0 with namespaces
// and refuses everything else outright, so that what it reads is what an
// XML parser reads: there is nothing it skips that a browser would see.
//
// Read: an optional XML declaration at the very start; elements with
// attributes in single or double quotes; character data, CDATA sections
// included (they are character data, read as such); the five predefined
// entities and numeric character references. Comments, processing
// instructions and a document type declaration without an internal subset
// are read as tokens and dropped (such a declaration cannot declare
// anything, and no browser loads the external DTD it names). Refused: an
// internal subset (the only place entities can be declared) and any entity
// other than the predefined ones, an XML declaration anywhere but the very
// start, malformed nesting, a repeated attribute, an undeclared prefix,
// more than one root, and anything past the size, depth or element limits.
//
// The result is a tree of { ns, local, attrs: Map("ns|local" -> value),
// kids: [], text } where text is the element's own character data (kept for
// <style> only by the caller).

export const XML_NS = 'http://www.w3.org/XML/1998/namespace';
export const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
export const LIMITS = { chars: 2 * 1024 * 1024, depth: 256, elements: 20000, attributes: 256 };

export class XmlError extends Error {}
const fail = (why) => {
  throw new XmlError(why);
};

// The Name production of XML 1.0 (fifth edition).
const START = 'A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}';
const MORE = `${START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040`;
// A qualified name: NCName, or NCName ':' NCName.
const QNAME = new RegExp(`[${START}][${MORE}]*(?::[${START}][${MORE}]*)?`, 'uy');
const SPACE = /[ \t\r\n]*/y;
const CHAR_OK = (cp) => cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff);
const PREDEFINED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

// Character data or an attribute value with its references decoded.
function decode(raw, inAttribute) {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const amp = raw.indexOf('&', i);
    const end = amp < 0 ? raw.length : amp;
    out += raw.slice(i, end);
    if (amp < 0) break;
    const semi = raw.indexOf(';', amp);
    if (semi < 0) fail('an & that starts no reference');
    const ref = raw.slice(amp + 1, semi);
    if (Object.hasOwn(PREDEFINED, ref)) out += PREDEFINED[ref];
    else {
      const m = /^#(?:x([0-9a-fA-F]{1,6})|([0-9]{1,7}))$/.exec(ref);
      if (!m) fail(`an entity the file does not get to define (&${ref.slice(0, 20)};)`);
      const cp = m[1] ? parseInt(m[1], 16) : parseInt(m[2], 10);
      if (!CHAR_OK(cp)) fail('a character reference to a character XML does not allow');
      out += String.fromCodePoint(cp);
    }
    i = semi + 1;
  }
  // Attribute values are normalised as XML does: white space becomes spaces.
  return inAttribute ? out.replace(/[\t\n\r]/g, ' ') : out;
}

function checkChars(s) {
  for (const ch of s) if (!CHAR_OK(ch.codePointAt(0))) fail('a character XML does not allow');
}

export function parseXml(input) {
  if (typeof input !== 'string') fail('not text');
  if (input.length > LIMITS.chars) fail('the file is too large');
  let s = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  checkChars(s);
  s = s.replace(/\r\n?/g, '\n');
  let i = 0;
  let elements = 0;
  // The XML declaration, only at the very start.
  if (s.startsWith('<?xml')) {
    const end = s.indexOf('?>');
    if (end < 0) fail('an unfinished XML declaration');
    const decl = s.slice(0, end + 2);
    if (!/^<\?xml(?:[ \t\n]+[a-z]+[ \t\n]*=[ \t\n]*(?:"[^"<&]*"|'[^'<&]*'))+[ \t\n]*\?>$/.test(decl)) fail('a malformed XML declaration');
    i = end + 2;
  }
  const root = { ns: null, local: '#document', attrs: new Map(), kids: [], text: '' };
  const stack = [{ node: root, qname: '', scope: new Map([['xml', XML_NS]]) }];
  let seenRoot = false;
  let seenDoctype = false;
  const top = () => stack[stack.length - 1];
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    const textEnd = lt < 0 ? s.length : lt;
    if (textEnd > i) {
      const raw = s.slice(i, textEnd);
      if (raw.includes(']]>')) fail('"]]>" in character data');
      const text = decode(raw, false);
      if (stack.length === 1) {
        if (/[^ \t\n]/.test(text)) fail('text outside the root element');
      } else top().node.text += text;
    }
    if (lt < 0) break;
    i = lt;
    if (s.startsWith('<!--', i)) {
      const end = s.indexOf('-->', i + 4);
      if (end < 0) fail('an unfinished comment');
      if (s.slice(i + 4, end).includes('--') || s[end - 1] === '-') fail('"--" inside a comment');
      i = end + 3;
      continue;
    }
    if (s.startsWith('<![CDATA[', i)) {
      if (stack.length === 1) fail('a CDATA section outside the root element');
      const end = s.indexOf(']]>', i + 9);
      if (end < 0) fail('an unfinished CDATA section');
      top().node.text += s.slice(i + 9, end);
      i = end + 3;
      continue;
    }
    if (s.startsWith('<!DOCTYPE', i)) {
      if (seenRoot || seenDoctype) fail('a document type declaration out of place');
      seenDoctype = true;
      const m = /^<!DOCTYPE[ \t\n]+[^\s\[>"']+(?:[ \t\n]+(?:SYSTEM[ \t\n]+(?:"[^"]*"|'[^']*')|PUBLIC[ \t\n]+(?:"[^"]*"|'[^']*')[ \t\n]+(?:"[^"]*"|'[^']*')))?[ \t\n]*>/.exec(s.slice(i, i + 2048));
      if (!m) fail('a document type declaration with an internal subset, or a malformed one');
      i += m[0].length;
      continue;
    }
    if (s.startsWith('<!', i)) fail('a declaration');
    if (s.startsWith('<?', i)) {
      const end = s.indexOf('?>', i + 2);
      if (end < 0) fail('an unfinished processing instruction');
      const target = /^<\?([^\s?]+)/.exec(s.slice(i, i + 256));
      if (!target || /^xml$/i.test(target[1])) fail('an XML declaration out of place');
      i = end + 2;
      continue;
    }
    if (s.startsWith('</', i)) {
      QNAME.lastIndex = i + 2;
      const m = QNAME.exec(s);
      if (!m) fail('a malformed end tag');
      SPACE.lastIndex = QNAME.lastIndex;
      SPACE.exec(s);
      if (s[SPACE.lastIndex] !== '>') fail('a malformed end tag');
      if (stack.length === 1 || top().qname !== m[0]) fail(`an end tag that closes nothing open (</${m[0].slice(0, 40)}>)`);
      stack.pop();
      i = SPACE.lastIndex + 1;
      continue;
    }
    // A start tag.
    QNAME.lastIndex = i + 1;
    const m = QNAME.exec(s);
    if (!m) fail('a malformed start tag');
    const qname = m[0];
    let j = QNAME.lastIndex;
    const raw = [];
    for (;;) {
      SPACE.lastIndex = j;
      SPACE.exec(s);
      const spaced = SPACE.lastIndex > j;
      j = SPACE.lastIndex;
      if (s[j] === '>' || s.startsWith('/>', j)) break;
      if (!spaced) fail('attributes run together');
      QNAME.lastIndex = j;
      const a = QNAME.exec(s);
      if (!a) fail('a malformed attribute');
      j = QNAME.lastIndex;
      SPACE.lastIndex = j;
      SPACE.exec(s);
      j = SPACE.lastIndex;
      if (s[j] !== '=') fail('an attribute without a value');
      SPACE.lastIndex = j + 1;
      SPACE.exec(s);
      j = SPACE.lastIndex;
      const q = s[j];
      if (q !== '"' && q !== "'") fail('an attribute value without quotes');
      const close = s.indexOf(q, j + 1);
      if (close < 0) fail('an unfinished attribute value');
      const value = s.slice(j + 1, close);
      if (value.includes('<')) fail('a "<" inside an attribute value');
      raw.push([a[0], decode(value, true)]);
      if (raw.length > LIMITS.attributes) fail('too many attributes on one element');
      j = close + 1;
    }
    const empty = s[j] === '/';
    i = j + (empty ? 2 : 1);
    if (stack.length === 1 && seenRoot) fail('more than one root element');
    seenRoot = true;
    if (++elements > LIMITS.elements) fail('too many elements');
    // Namespaces: the declarations first, then the names resolved.
    const scope = new Map(top().scope);
    const seenNames = new Set();
    for (const [name] of raw) {
      if (seenNames.has(name)) fail(`the attribute ${name.slice(0, 40)} twice`);
      seenNames.add(name);
    }
    for (const [name, value] of raw) {
      if (name === 'xmlns') scope.set('', value);
      else if (name.startsWith('xmlns:')) {
        const p = name.slice(6);
        if (p === 'xml' || p === 'xmlns' || value === '' || value === XML_NS || value === XMLNS_NS) fail('a reserved namespace prefix or name');
        scope.set(p, value);
      }
    }
    const resolve = (name, isElement) => {
      const c = name.indexOf(':');
      if (c < 0) return { ns: isElement ? scope.get('') || null : null, local: name };
      const p = name.slice(0, c);
      if (p === 'xmlns') return null;
      if (!scope.has(p) || (scope.get(p) === '' && p !== '')) fail(`an undeclared namespace prefix (${p.slice(0, 40)})`);
      return { ns: scope.get(p), local: name.slice(c + 1) };
    };
    const el = resolve(qname, true);
    if (el === null) fail('an element in the xmlns namespace');
    const node = { ns: el.ns, local: el.local, attrs: new Map(), kids: [], text: '' };
    for (const [name, value] of raw) {
      if (name === 'xmlns') continue;
      const a = resolve(name, false);
      if (a === null) continue;
      const key = `${a.ns || ''}|${a.local}`;
      if (node.attrs.has(key)) fail('the same attribute twice under two prefixes');
      node.attrs.set(key, value);
    }
    top().node.kids.push(node);
    if (!empty) {
      stack.push({ node, qname, scope });
      if (stack.length - 1 > LIMITS.depth) fail('elements nested too deep');
    }
  }
  if (stack.length !== 1) fail(`an element left open (<${top().qname.slice(0, 40)}>)`);
  if (!seenRoot) fail('no root element');
  return root.kids[0];
}
