// Radar is local only: no account and no sync. Drops the change log, its triggers and the row
// UUIDs of migrations 12, 15 and 16. pipeline.opportunity_key and its two triggers stay: they
// link a pipeline row to its posting again when a scan brings the posting back.
const ROW_TABLES = ['pipeline', 'outreach_templates', 'manual_deadlines', 'programs', 'sources'];
const LOGGED = [...ROW_TABLES, 'outreach_drafts', 'user_rules', 'copilot_reviews', 'copilot_cvs'];

export const sql = /* sql */ `
${LOGGED.flatMap((t) => ['insert', 'update', 'delete'].map((e) => `DROP TRIGGER ${t}_sync_${e};`)).join('\n')}
DROP TRIGGER settings_sync_update;
${ROW_TABLES.map((t) => `DROP INDEX ${t}_uuid;\nALTER TABLE ${t} DROP COLUMN uuid;`).join('\n')}
DROP TABLE sync_changes;
DROP TABLE sync_state;
`;
