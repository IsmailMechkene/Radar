// The search questions (first launch, Settings > Search) applied on top of the rules: when you
// are free, your field, and where you live. The rules file keeps the word lists; these answers
// decide how they are used, so nobody has to edit rules to change what Radar looks for.
import { homeTerms, placeByName, PLACES } from '../places';
import type { Settings } from '../settings/schema';
import type { Rules } from './schema';

export interface Field {
  id: Settings['fields'][number];
  label: string;
  /** The role group in the rules this field stands for; `terms` when the rules have none. */
  group: string;
  terms: readonly string[];
}

export const FIELDS: readonly Field[] = [
  {
    id: 'ai',
    label: 'AI and data science',
    group: 'AI/ML title',
    terms: ['machine learning', 'ai'],
  },
  {
    id: 'software',
    label: 'Software',
    group: 'Software title',
    terms: ['software engineer', 'software developer', 'backend', 'full-stack'],
  },
  {
    id: 'cloud',
    label: 'Cloud and DevOps',
    group: 'DevOps/Cloud title',
    terms: ['devops', 'cloud', 'infrastructure'],
  },
  {
    id: 'data',
    label: 'Data engineering and analytics',
    group: 'Data title',
    terms: [
      'data engineer',
      'data engineering',
      'data analyst',
      'data analytics',
      'data analysis',
      'analytics engineer',
      'business intelligence',
      'big data',
      'data',
    ],
  },
  {
    id: 'web',
    label: 'Web and mobile',
    group: 'Web/mobile title',
    terms: [
      'frontend',
      'front-end',
      'front end',
      'web developer',
      'web development',
      'mobile',
      'android',
      'ios',
      'flutter',
      'react',
      'developpeur web',
      'webentwickler',
    ],
  },
  {
    id: 'security',
    label: 'Cybersecurity',
    group: 'Security title',
    terms: [
      'security',
      'cybersecurity',
      'cyber security',
      'cyber',
      'infosec',
      'penetration testing',
      'pentest',
      'soc analyst',
      'cybersecurite',
    ],
  },
  {
    id: 'embedded',
    label: 'Embedded and robotics',
    group: 'Embedded title',
    terms: ['embedded', 'firmware', 'robotics', 'iot', 'fpga', 'hardware', 'systeme embarque'],
  },
];

type Answers = Pick<Settings, 'availability' | 'fields' | 'homeCountry'>;

/** The country the default rules were written for. */
const RULES_HOME = 'Tunisia';

/** The rules with your answers applied; what the engine scores with. */
export function personalRules(rules: Rules, s: Answers): Rules {
  const next = structuredClone(rules);
  if (s.availability) next.when = { ...s.availability };

  for (const f of FIELDS) {
    const chosen = s.fields.includes(f.id);
    const group = next.role.groups.find((g) => g.label === f.group);
    if (group) group.level = chosen ? 'top' : 'some';
    else if (chosen) next.role.groups.push({ label: f.group, level: 'top', terms: [...f.terms] });
  }

  if (s.homeCountry !== RULES_HOME) {
    next.access.home = homeTerms(s.homeCountry);
    const home = placeByName(s.homeCountry);
    const open = PLACES.filter((p) => p === home || (home?.eea && p.eea));
    const openNames = new Set(open.map((p) => p.name));
    next.access.countries = next.access.countries.filter((c) => !openNames.has(c.name));
    next.access.countries.push(
      ...open.map((p) => ({
        name: p.name,
        access: 'easy' as const,
        note: p === home ? 'Where you live' : 'You can work there without a visa',
        terms: [...p.terms],
      })),
    );
  }
  return next;
}
