// seeds/rules.json (SPEC section 6), version 3. Three questions, answered separately:
// 1. Can you apply? Gates (out lists, when you are free, how long, where you can work) put a
//    posting out with one reason; checks hold Apply at Maybe until you have looked.
// 2. Do you want it? Fit out of 100 (role, skills, company, perks, preference) ranks the rest.
// 3. The verdict comes from a small table over both (engine.ts), Strictness sets the fit cut-offs.
// Versions 1 and 2 (saved or synced) are converted on read and keep every list they had, except
// version 2's student words, which only fed a factor that every posting maxed out.
import { z } from 'zod';
import { opportunityTypeSchema } from '../db/schemas';
import {
  DEFAULT_ACCESS,
  DEFAULT_OTHER_ROLES,
  DEFAULT_PAID,
  DEFAULT_TECH,
  DEFAULT_WHEN,
} from './defaults';

const terms = z.array(z.string().trim().min(1)).min(1);
const someTerms = z.array(z.string().trim().min(1));
const points = z.number().finite();
const yearMonth = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, 'expected YYYY-MM');
const months = z.number().min(0.5).max(24);

export const strictnessSchema = z.enum(['relaxed', 'normal', 'strict']);
export type Strictness = z.output<typeof strictnessSchema>;
/** Role points: top 45, good 35, some 20 (ROLE_POINTS in engine.ts). */
export const roleLevelSchema = z.enum(['top', 'good', 'some']);
export type RoleLevel = z.output<typeof roleLevelSchema>;
/**
 * How hard it is for you to work on site in a country: easy (the gate passes), possible (passes,
 * with a note that you need a visa), hard (Apply waits until you have checked).
 */
export const accessSchema = z.enum(['easy', 'possible', 'hard']);
export type Access = z.output<typeof accessSchema>;

export const rulesSchema = z.strictObject({
  version: z.literal(3),
  /** Where Apply and Maybe start on the fit score (STRICTNESS in thresholds.ts). */
  strictness: strictnessSchema,
  /** When you are free and how long you can stay. */
  when: z
    .strictObject({ from: yearMonth, to: yearMonth, minMonths: months, maxMonths: months })
    .refine((w) => w.from <= w.to, 'the window must end after it starts')
    .refine((w) => w.minMonths <= w.maxMonths, 'the shortest length must be under the longest'),
  out: z.strictObject({
    /** A title with one of these words is out. */
    titleWords: terms,
    /** Title words that keep internship/PFE/program titles in ("Product Manager Intern"). */
    allowedInStudentTitles: someTerms,
    /** A title naming one of these jobs is not your kind of role ("AI Sales Intern"). */
    otherRoles: someTerms,
    studentTypes: z.array(opportunityTypeSchema).min(1),
    /** Work authorization that excludes you ("US persons only"). */
    workAuth: terms,
    /** Languages you can work in; a posting that requires another one is out. */
    spokenLanguages: terms,
  }),
  /** Title keyword groups; your roles from Settings count as good. */
  role: z.strictObject({
    groups: z
      .array(z.strictObject({ label: z.string().min(1), level: roleLevelSchema, terms }))
      .min(1),
  }),
  skills: z.strictObject({
    /** Your skills. */
    terms,
    /** Other tools a posting may ask for, so coverage knows what you lack. */
    tech: someTerms,
  }),
  /** Region name (as used in Settings > Target regions) -> location keywords. */
  regions: z.record(z.string().min(1), terms),
  access: z.strictObject({
    /** Where you live: remote roles limited to one of these are open to you. */
    home: terms,
    countries: z.array(
      z.strictObject({
        name: z.string().trim().min(1),
        access: accessSchema,
        /** Shown on the posting ("A convention de stage gets you the intern visa"). */
        note: z.string().trim(),
        terms,
      }),
    ),
  }),
  perks: z.strictObject({
    /** Visa sponsorship or relocation help (also opens the work-there gate on site). */
    visa: terms,
    /** Paid, stipend, housing. */
    paid: someTerms,
  }),
  /** Companies you follow. */
  watchlist: terms,
  /** Not a blocker, but Apply waits until you have checked (school agreements only inform). */
  checks: z.strictObject({ workAuth: terms, experience: terms, agreement: terms }),
});

export type Rules = z.output<typeof rulesSchema>;

const importanceSchema = z.enum(['off', 'low', 'normal', 'high']);

/** Version 2 (four weighted factors), still read from saved and synced rules and converted. */
const rulesV2Schema = z.object({
  version: z.literal(2),
  strictness: strictnessSchema,
  out: z.object({
    titleWords: terms,
    allowedInStudentTitles: someTerms,
    studentTypes: z.array(opportunityTypeSchema).min(1),
    workAuth: terms,
    spokenLanguages: terms,
  }),
  factors: z.object({
    role: z.object({
      importance: importanceSchema,
      groups: z.array(
        z.object({ label: z.string().min(1), match: z.enum(['strong', 'partial']), terms }),
      ),
    }),
    internship: z.object({ importance: importanceSchema, terms }),
    skills: z.object({ importance: importanceSchema, terms }),
    location: z.object({ importance: importanceSchema }),
  }),
  regions: z.record(z.string().min(1), terms),
  bonuses: z.object({ visa: terms, watchlist: terms }),
  checks: z.object({ workAuth: terms, experience: terms, agreement: terms }),
});
type RulesV2 = z.output<typeof rulesV2Schema>;

/** Version 1 (point weights and caps). */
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
    allowedInStudentTitles: someTerms,
    studentTypes: z.array(opportunityTypeSchema).min(1),
  }),
  eligibility: z.object({ workAuthLock: terms, workAuthAmbiguous: terms, agreementTerms: terms }),
});

function fromV1(v1: z.output<typeof rulesV1Schema>): RulesV2 {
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

/**
 * Keeps every list. The first strong role group becomes top, other strong groups good, partial
 * groups some. The new parts (when, other roles, tech, where you can work, paid) take the defaults.
 */
function fromV2(v2: RulesV2): Rules {
  let firstStrong = true;
  return {
    version: 3,
    strictness: v2.strictness,
    when: { ...DEFAULT_WHEN },
    out: {
      titleWords: v2.out.titleWords,
      allowedInStudentTitles: v2.out.allowedInStudentTitles,
      otherRoles: [...DEFAULT_OTHER_ROLES],
      studentTypes: v2.out.studentTypes,
      workAuth: v2.out.workAuth,
      spokenLanguages: v2.out.spokenLanguages,
    },
    role: {
      groups: v2.factors.role.groups.map((g) => {
        const level = g.match === 'partial' ? 'some' : firstStrong ? 'top' : 'good';
        if (g.match === 'strong') firstStrong = false;
        return { label: g.label, level, terms: g.terms };
      }),
    },
    skills: { terms: v2.factors.skills.terms, tech: [...DEFAULT_TECH] },
    regions: v2.regions,
    access: structuredClone(DEFAULT_ACCESS),
    perks: { visa: v2.bonuses.visa, paid: [...DEFAULT_PAID] },
    watchlist: v2.bonuses.watchlist,
    checks: v2.checks,
  };
}

export function parseRules(raw: unknown): Rules {
  const version = (raw as { version?: unknown } | null)?.version;
  if (version === 1) return rulesSchema.parse(fromV2(fromV1(rulesV1Schema.parse(raw))));
  if (version === 2) return rulesSchema.parse(fromV2(rulesV2Schema.parse(raw)));
  return rulesSchema.parse(raw);
}
