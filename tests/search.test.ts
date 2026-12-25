// What decides the search: places, the hard filter, the answers applied to the rules, and the
// grouping key. All pure.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { groupKey } from '../src/core/derived';
import { countriesColumn, homeTerms, placesOf } from '../src/core/places';
import { compileRules, scoreOpportunity } from '../src/core/rules/engine';
import { FIELDS, personalRules } from '../src/core/rules/personal';
import { profileFromSettings } from '../src/core/rules/profile';
import { parseRules } from '../src/core/rules/schema';
import { outOfScope, yearsAsked, type SearchScope } from '../src/core/scope';
import type { Settings } from '../src/core/settings/schema';
import { defaultAvailability, toggled, withAvailability } from '../src/renderer/src/lib/search';
import { STUDENT_SETTINGS } from './helpers';

const NOW = new Date('2026-12-25T08:00:00.000Z');
const names = (loc: string | null) => placesOf(loc).map((p) => p.name);

describe('places', () => {
  it('reads countries from cities, states and lists', () => {
    expect(names('Paris')).toEqual(['France']);
    expect(names('Berlin, DE')).toEqual(['Germany']);
    expect(names('Austin, TX')).toEqual(['United States']);
    expect(names('Dublin, OH')).toEqual(['United States']);
    expect(names('Dublin, Ireland')).toEqual(['Ireland']);
    expect(names('Paris · London or New York')).toEqual([
      'France',
      'United Kingdom',
      'United States',
    ]);
    expect(names('Headquarter')).toEqual([]);
    expect(names(null)).toEqual([]);
    expect(countriesColumn('Dubai · Riyadh')).toBe('|United Arab Emirates|Saudi Arabia|');
    expect(countriesColumn('Remote')).toBeNull();
  });

  it('knows what a remote posting may call your area', () => {
    expect(homeTerms('Tunisia')).toEqual(expect.arrayContaining(['tunisia', 'africa', 'emea']));
    expect(homeTerms('Tunisia')).not.toContain('europe');
    // Not answered yet: only what is open to everyone, never an empty term that matches all.
    expect(homeTerms('')).toEqual(['worldwide', 'anywhere', 'global', 'globally']);
    expect(homeTerms('France')).toEqual(expect.arrayContaining(['france', 'europe']));
  });
});

describe('the hard filter', () => {
  const interns: SearchScope = { mode: 'internships', experience: 'entry' };
  const jobs: SearchScope = { mode: 'jobs', experience: 'entry' };
  const both: SearchScope = { mode: 'both', experience: 'mid' };
  const job = (title: string, description = '') => ({
    title,
    description,
    opportunity_type: 'fulltime',
  });
  const intern = { title: 'ML Intern', opportunity_type: 'internship' };

  it('internships only, jobs only, or both', () => {
    expect(outOfScope(intern, interns)).toBeNull();
    expect(outOfScope(job('Software Engineer'), interns)).toMatch(/^Not an internship/);
    expect(outOfScope(intern, jobs)).toMatch(/^An internship/);
    expect(outOfScope(job('Software Engineer'), jobs)).toBeNull();
    expect(outOfScope(intern, both)).toBeNull();
  });

  it('jobs above your level are out, by title or by years asked', () => {
    for (const t of ['Senior Engineer', 'Staff Engineer', 'Head of Data', 'Engineer III']) {
      expect(outOfScope(job(t), both), t).toMatch(/^Too senior/);
    }
    expect(outOfScope(job('Member of Technical Staff'), jobs)).toBeNull();
    expect(outOfScope(job('Engineer', '5+ years of experience in Python.'), jobs)).toMatch(/5\+/);
    expect(outOfScope(job('Engineer', '5+ years of experience in Python.'), both)).toBeNull();
    expect(outOfScope(job('Engineer', '1-2 years of experience.'), jobs)).toBeNull();
    expect(outOfScope(job('Senior Engineer'), { mode: 'jobs', experience: 'senior' })).toBeNull();
  });

  it('reads years of experience, not the age of the company', () => {
    expect(yearsAsked('At least 3 years of experience with Go.')).toBe(3);
    expect(yearsAsked("3 ans d'expérience minimum.")).toBe(3);
    expect(yearsAsked('Over the last 10 years we built a great experience.')).toBeNull();
    expect(yearsAsked('A 2 year contract.')).toBeNull();
  });
});

describe('your answers on top of the rules', () => {
  const seed = parseRules(JSON.parse(readFileSync(join(__dirname, '../seeds/rules.json'), 'utf8')));
  const settings = (over: Partial<Settings>): Settings => ({ ...STUDENT_SETTINGS, ...over });
  const score = (title: string, location: string, over: Partial<Settings>) => {
    const s = settings(over);
    return scoreOpportunity(
      {
        org: 'Acme',
        title,
        location,
        remote_type: 'onsite',
        opportunity_type: 'internship',
        language: 'en',
        description: 'Summer 2027.',
        posted_at: NOW.toISOString(),
        first_seen_at: NOW.toISOString(),
        deadline_at: null,
      },
      compileRules(personalRules(seed, s)),
      profileFromSettings(s),
      NOW,
    );
  };

  it('a field you chose is worth more than one you did not', () => {
    for (const f of FIELDS) {
      const title = `${f.terms[0]} intern`;
      const chosen = score(title, 'Paris', { fields: [f.id] }).score!;
      const other = f.id === 'security' ? 'web' : 'security';
      expect(chosen, f.id).toBeGreaterThan(score(title, 'Paris', { fields: [other] }).score ?? 0);
    }
  });

  it('your dates and where you live change the score, the seed rules do not', () => {
    const before = structuredClone(seed);
    const winter = { from: '2027-01', to: '2027-04', minMonths: 2, maxMonths: 4 };
    const title = 'Machine Learning Intern';
    expect(score(title, 'Paris', { availability: winter }).verdict).toBe('maybe');
    const at = (s: Partial<Settings>) =>
      score(title, 'Berlin', s).breakdown.signals.find((x) => x.id === 'access')!;
    expect(at({}).points).toBeLessThan(25);
    expect(at({ homeCountry: 'Spain' })).toMatchObject({ points: 25, state: 'yes' });
    expect(seed).toEqual(before);
  });

  it('the questions keep themselves consistent', () => {
    expect(defaultAvailability(NOW)).toMatchObject({ from: '2027-06', to: '2027-09' });
    const a = { from: '2027-06', to: '2027-09', minMonths: 2, maxMonths: 3 };
    expect(withAvailability(a, { from: '2027-11' })).toMatchObject({ to: '2027-11' });
    expect(withAvailability(a, { minMonths: 6 })).toMatchObject({ maxMonths: 6 });
    expect(toggled(['a', 'b', 'c'], ['c'], 'a')).toEqual(['a', 'c']);
    expect(toggled(['a', 'b', 'c'], ['a', 'c'], 'a')).toEqual(['c']);
  });
});

describe('the same role in several places', () => {
  it('shares one key; different roles do not', () => {
    const key = (title: string, loc: string) => groupKey('Acme', title, loc);
    expect(key('ML Intern - Paris', 'Paris, France')).toBe(key('ML Intern (Berlin)', 'Berlin'));
    expect(key('ML Intern (m/w/d)', 'Berlin')).toBe(key('ML Intern', 'Munich'));
    expect(key('ML Intern', 'Paris')).not.toBe(key('Data Intern', 'Paris'));
    expect(key('ML Intern, Summer 2027', 'Paris')).not.toBe(key('ML Intern, Fall 2027', 'Paris'));
    expect(groupKey('Acme', 'ML Intern', 'Paris')).not.toBe(groupKey('Beta', 'ML Intern', 'Paris'));
  });
});
