import { sha256 } from "../ids.js";
import { DEFINITIONS } from "./definitions.js";

export function normalizeHeader(h) {
  return String(h ?? "")
    .toLowerCase()
    .replace(/[_\-./()#:]+/g, " ")
    .replace(/[^a-z0-9% ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const compactKey = (s) => s.replace(/\s+/g, "");

// Same export layout => same signature, regardless of column order or letter case.
export function headerSignature(headers) {
  return sha256(
    headers
      .map(normalizeHeader)
      .filter(Boolean)
      .sort()
      .join("|")
  );
}

function score(header, field) {
  const h = normalizeHeader(header);
  if (!h) return 0;
  const hc = compactKey(h);
  let best = 0;
  const candidates = [field.key.toLowerCase(), normalizeHeader(field.label), ...field.synonyms.map(normalizeHeader)];
  for (const syn of candidates) {
    const sc = compactKey(syn);
    if (!sc) continue;
    if (hc === sc) return 1;
    if (sc.length >= 4 && (hc.startsWith(sc) || hc.endsWith(sc))) best = Math.max(best, 0.8);
    else if (sc.length >= 4 && hc.includes(sc)) best = Math.max(best, 0.7);
    else {
      const ht = new Set(h.split(" "));
      const st = syn.split(" ");
      const overlap = st.filter((t) => t.length > 1 && ht.has(t)).length;
      if (overlap && overlap === st.length) best = Math.max(best, 0.6);
    }
  }
  return best;
}

/** Suggests importField -> header, best matches first, each header used once. */
export function suggestMapping(importType, headers) {
  const def = DEFINITIONS[importType];
  const pairs = [];
  for (const field of def.fields) {
    for (const header of headers) {
      const s = score(header, field);
      if (s >= 0.6) pairs.push({ field: field.key, header, score: s, required: field.required });
    }
  }
  // Highest score first; required fields win ties.
  pairs.sort((a, b) => b.score - a.score || Number(b.required) - Number(a.required));
  const mapping = {};
  const confidence = {};
  const usedHeaders = new Set();
  for (const p of pairs) {
    if (mapping[p.field] || usedHeaders.has(p.header)) continue;
    mapping[p.field] = p.header;
    confidence[p.field] = p.score;
    usedHeaders.add(p.header);
  }
  return { mapping, confidence };
}
