// "Reset this part": the part's colours, opacities, settings and icon as the
// loaded variant (or file) had them. Pure, so the tests can check it.
import { SLOTS, slotState, col } from './scheme.js';
import { getPath, setPath } from './defs.js';

export function partReset(theme, base, { slots = [], paths = [], iconKey = null } = {}) {
  const next = JSON.parse(JSON.stringify(theme));
  for (const sid of slots) {
    delete next.overrides[sid];
    delete next.links[sid];
    if (SLOTS[sid].alpha) {
      if (base.overrides[sid] !== undefined) next.overrides[sid] = base.overrides[sid];
      continue;
    }
    const s = slotState(base, sid);
    if (s.link !== undefined && next.colors.some((c) => c.id === s.link)) next.links[sid] = s.link;
    else next.overrides[sid] = col(base, sid);
  }
  for (const p of paths) if (!p.startsWith('preview.')) setPath(next, p, JSON.parse(JSON.stringify(getPath(base, p) ?? null)));
  if (iconKey) {
    if (base.icons.custom[iconKey]) next.icons.custom[iconKey] = base.icons.custom[iconKey];
    else delete next.icons.custom[iconKey];
  }
  return next;
}
