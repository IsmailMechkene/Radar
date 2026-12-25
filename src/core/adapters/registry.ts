// Adapter kind -> implementation. New sources register here.
import { adzunaAdapter } from './adzuna';
import { arbeitnowAdapter } from './arbeitnow';
import { ashbyAdapter } from './ashby';
import { franceTravailAdapter } from './france-travail';
import { greenhouseAdapter } from './greenhouse';
import { himalayasAdapter } from './himalayas';
import { internradarAdapter } from './internradar';
import { leverAdapter } from './lever';
import { recruiteeAdapter } from './recruitee';
import type { Adapter } from './types';

export const ADAPTERS: Readonly<Record<string, Adapter>> = {
  [ashbyAdapter.kind]: ashbyAdapter as Adapter,
  [adzunaAdapter.kind]: adzunaAdapter as Adapter,
  [arbeitnowAdapter.kind]: arbeitnowAdapter as Adapter,
  [franceTravailAdapter.kind]: franceTravailAdapter as Adapter,
  [greenhouseAdapter.kind]: greenhouseAdapter as Adapter,
  [himalayasAdapter.kind]: himalayasAdapter as Adapter,
  [internradarAdapter.kind]: internradarAdapter as Adapter,
  [leverAdapter.kind]: leverAdapter as Adapter,
  [recruiteeAdapter.kind]: recruiteeAdapter as Adapter,
};

export function getAdapter(kind: string): Adapter {
  const adapter = ADAPTERS[kind];
  if (!adapter) {
    throw new Error(`No adapter for kind "${kind}". Known: ${Object.keys(ADAPTERS).join(', ')}`);
  }
  return adapter;
}
