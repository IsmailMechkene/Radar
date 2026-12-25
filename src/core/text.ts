// Text folding shared by the rules engine and the places table: "Développeur" -> "developpeur".

const NON_ASCII = /[^\x00-\x7f]/; // eslint-disable-line no-control-regex

function foldText(s: string): string {
  if (!NON_ASCII.test(s)) return s.toLowerCase();
  return s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toLowerCase();
}

// The engine runs many word lists over the same one or two texts of a posting. Folding a long
// description again for each list was nearly half of the scoring time, so the last few long
// texts are remembered.
const RECENT = 4;
const recent: { text: string; folded: string }[] = [];

/** Lowercase, accents removed, typographic apostrophes straightened. */
export function fold(s: string): string {
  if (s.length < 200) return foldText(s);
  const hit = recent.find((r) => r.text === s);
  if (hit) return hit.folded;
  const folded = foldText(s);
  recent.unshift({ text: s, folded });
  if (recent.length > RECENT) recent.pop();
  return folded;
}
