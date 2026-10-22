// seeds/rules.json (SPEC section 6): filter first, then rank. Out rules put a posting out with one
// reason; four factors, each with an importance, rank the rest; checks cap a verdict at Maybe.
import { z } from 'zod';
import { opportunityTypeSchema } from '../db/schemas';

const terms = z.array(z.string().trim().min(1)).min(1);
const points = z.number().finite();

export const importanceSchema = z.enum(['off', 'low', 'normal', 'high']);
export type Importance = z.output<typeof importanceSchema>;
export const strictnessSchema = z.enum(['relaxed', 'normal', 'strict']);
export type Strictness = z.output<typeof strictnessSchema>;

export const rulesSchema = z.strictObject({
  version: z.literal(2),
  /** Where Apply and Maybe start (see STRICTNESS in thresholds.ts). */
  strictness: strictnessSchema,
  out: z.strictObject({
    /** A title with one of these words is out. */
    titleWords: terms,
    /** Title words that keep internship/PFE/program titles in ("Product Manager Intern"), with a partial role. */
    allowedInStudentTitles: z.array(z.string().trim().min(1)),
    studentTypes: z.array(opportunityTypeSchema).min(1),
    /** Work authorization that excludes you ("US persons only"). */
    workAuth: terms,
    /** Languages you can work in; a posting that requires another one is out. */
    spokenLanguages: terms,
  }),
  factors: z.strictObject({
    role: z.strictObject({
      importance: importanceSchema,
      /** Title keywords; your roles from Settings always count as strong. */
      groups: z
        .array(
          z.strictObject({
            label: z.string().min(1),
            match: z.enum(['strong', 'partial']),
            terms,
          }),
        )
        .min(1),
    }),
    /** Internship/PFE/program is strong, a junior role or a student keyword partial. */
    internship: z.strictObject({ importance: importanceSchema, terms }),
    /** Three or more found is strong. */
    skills: z.strictObject({ importance: importanceSchema, terms }),
    /** A target region from Settings, and the workplace against your preference. */
    location: z.strictObject({ importance: importanceSchema }),
  }),
  /** Region name (as used in Settings > Target regions) -> location keywords. */
  regions: z.record(z.string().min(1), terms),
  bonuses: z.strictObject({ visa: terms, watchlist: terms }),
  /** Not a blocker, but Apply waits until you have checked (school agreements only inform). */
  checks: z.strictObject({ workAuth: terms, experience: terms, agreement: terms }),
});

export type Rules = z.output<typeof rulesSchema>;

/** Version 1 (point weights and caps), still read from saved and synced rules and converted. */
const rulesV1Schema = z.object({
  version: z.literal(1),
  thresholds: z.object({ apply: points }),
  role: z.object({ groups: z.array(z.object({ label: z.string(), points, terms })) }),
  stack: z.object({ terms }),
  student: z.object({ terms }),
  regions: z.record(z.string().min(1), terms),
  visa: z.object({ terms }),
  watchlist: z.object({ orgs: terms }),
  penalties: z.object({
    experience: z.object({ terms }),
    language: z.object({ spoken: terms }),
  }),
  hardFilters: z.object({
    titleExcludes: terms,
    allowedInStudentTitles: z.array(z.string().trim().min(1)),
    studentTypes: z.array(opportunityTypeSchema).min(1),
  }),
  eligibility: z.object({ workAuthLock: terms, workAuthAmbiguous: terms, agreementTerms: terms }),
});

/** Keeps every keyword list; point weights become default importances. */
function fromV1(v1: z.output<typeof rulesV1Schema>): Rules {
  const apply = v1.thresholds.apply;
  return {
    version: 2,
    strictness: apply < 60 ? 'relaxed' : apply > 70 ? 'strict' : 'normal',
    out: {
      titleWords: v1.hardFilters.titleExcludes,
      allowedInStudentTitles: v1.hardFilters.allowedInStudentTitles,
      studentTypes: v1.hardFilters.studentTypes,
      workAuth: v1.eligibility.workAuthLock,
      spokenLanguages: v1.penalties.language.spoken,
    },
    factors: {
      role: {
        importance: 'high',
        groups: v1.role.groups.map((g) => ({
          label: g.label,
          match: g.points >= 20 ? 'strong' : 'partial',
          terms: g.terms,
        })),
      },
      internship: { importance: 'low', terms: v1.student.terms },
      skills: { importance: 'normal', terms: v1.stack.terms },
      location: { importance: 'low' },
    },
    regions: v1.regions,
    bonuses: { visa: v1.visa.terms, watchlist: v1.watchlist.orgs },
    checks: {
      workAuth: v1.eligibility.workAuthAmbiguous,
      experience: v1.penalties.experience.terms,
      agreement: v1.eligibility.agreementTerms,
    },
  };
}

export function parseRules(raw: unknown): Rules {
  const version = (raw as { version?: unknown } | null)?.version;
  if (version === 1) return rulesSchema.parse(fromV1(rulesV1Schema.parse(raw)));
  return rulesSchema.parse(raw);
}
