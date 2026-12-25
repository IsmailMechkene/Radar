// The search is decided by a few questions, and the list is read from the database page by page.
// - opportunities.group_key: the same role in several cities shows as one row.
// - opportunities.countries: "|France|Germany|" for the Country filter. Both are filled by
//   fillDerived() at start-up (they need the places table) and by every scan after that.
// - sources.last_kept: postings kept from the last scan, so a board with none is read less often.
// - Settings: 'all' becomes 'both'; a preferred workplace no longer changes the score, so it
//   becomes 'any'; regions are now four choices instead of free text.
export const sql = /* sql */ `
ALTER TABLE opportunities ADD COLUMN group_key TEXT;
ALTER TABLE opportunities ADD COLUMN countries TEXT;
ALTER TABLE sources ADD COLUMN last_kept INTEGER;
CREATE INDEX opportunities_group ON opportunities (group_key);

DROP INDEX opportunities_list;
CREATE INDEX opportunities_list ON opportunities (
  score DESC, first_seen_at DESC, id, source_id, org, title, location, remote_type,
  opportunity_type, url, apply_url, posted_at, deadline_at, deadline_status, verdict,
  score_summary, starred, dismissed_at, closed_at, group_key, countries
) WHERE dismissed_at IS NULL AND closed_at IS NULL;

UPDATE settings SET value_json = '"both"' WHERE key = 'searchMode' AND value_json = '"all"';
UPDATE settings SET value_json = '"any"'
 WHERE key = 'remotePreference' AND value_json IN ('"onsite_preferred"', '"remote_preferred"');
UPDATE settings SET value_json = '["Europe","North America","Middle East","Elsewhere"]'
 WHERE key = 'targetRegions';
`;
