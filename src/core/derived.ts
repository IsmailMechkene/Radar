// Two columns worked out from a posting's title and location: `countries` (the Country filter)
// and `group_key` (the same role posted once per city shows as one row).
import type Database from 'better-sqlite3-multiple-ciphers';
import { countriesColumn, placesOf } from './places';
import { STUDENT_TYPES } from './scope';
import { fold } from './text';

const GENDER = /\((?:[mfwdxhn*]\s?[/|,]\s?){1,3}[mfwdxhn*]\)|\b[mfwh]\/[mfwh](?:\/[dxn])?\b/g;

const LEGAL =
  /\s(?:inc|incorporated|llc|ltd|limited|gmbh|ag|sa|sas|se|ab|bv|nv|plc|corp|corporation)$/;

/** "Qube Research & Technologies (QRT)" and "Qube Research & Technologies" are one company. */
const orgKey = (org: string): string => {
  const plain = fold(org)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return plain.replace(LEGAL, '') || fold(org).trim();
};

/** Organization and title without its place names and punctuation. */
export function groupKey(org: string, title: string, location: string | null): string {
  let t = ` ${fold(title)
    .replace(GENDER, ' ')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')} `;
  const own = fold(location ?? '')
    .split(/[^\p{L}\p{N}-]+/u)
    .filter((w) => w.length > 2);
  const names = placesOf(location).flatMap((p) => p.terms);
  for (const term of [...new Set([...names, ...own, 'remote', 'hybrid'])].sort(
    (a, b) => b.length - a.length,
  )) {
    const plain = ` ${term.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
    if (plain.length > 3) t = t.split(plain).join(' ');
  }
  const words = t.trim().split(/ +/).join(' ');
  return `${orgKey(org)}|${words || fold(title).trim()}`;
}

interface DerivedFrom {
  org: string;
  title: string;
  location: string | null;
  opportunity_type: string;
}

export function derivedColumns(o: DerivedFrom) {
  // An internship and the regular job with the same title are two rows of the list.
  const job = !STUDENT_TYPES.has(o.opportunity_type);
  return {
    group_key: groupKey(o.org, o.title, o.location) + (job ? '|job' : ''),
    // "In-Office" names no place at all; the title may ("… Intern - Austin, TX").
    countries: countriesColumn(o.location) ?? countriesColumn(o.title),
  };
}

/** Fills the columns for rows stored before they existed. Returns how many rows it filled. */
export function fillDerived(db: Database.Database): number {
  const rows = db
    .prepare(
      'SELECT id, org, title, location, opportunity_type FROM opportunities WHERE group_key IS NULL',
    )
    .all() as (DerivedFrom & { id: number })[];
  if (rows.length === 0) return 0;
  const set = db.prepare(
    'UPDATE opportunities SET group_key = @group_key, countries = @countries WHERE id = @id',
  );
  db.transaction(() => {
    for (const r of rows) set.run({ id: r.id, ...derivedColumns(r) });
  })();
  return rows.length;
}
