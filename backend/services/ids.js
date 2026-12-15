import crypto from "node:crypto";

// Collision-resistant, sortable-ish identifiers: PREFIX-<time base36><random>.
// Replaces the 1.x count+1 / Math.random() ranges that collided under load.
export function genId(prefix) {
  const time = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `${prefix}-${time}${rand}`;
}

export function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}
