import { useCallback, useEffect, useRef, useState } from 'react';
import { notifyDataChanged } from '../../lib/data-events';
import type {
  OpportunityPage,
  OpportunityPageItem,
  OpportunityQuery,
} from '../../../../shared/ipc';
import { useToast } from '../../../components/Toast';
import { cleanIpcError } from '../../lib/settings-helpers';

type Item = OpportunityPageItem;

const name = (items: readonly Item[], ids: readonly number[]) =>
  ids.length === 1 ? (items.find((i) => i.id === ids[0])?.org ?? '1 opportunity') : null;

/**
 * Loads one page of the list over IPC (again whenever the query changes) and performs every
 * mutation with a toast (Undo where reversible). A slow answer to an older query is dropped.
 */
export function useOpportunities(query: OpportunityQuery) {
  const [page, setPage] = useState<OpportunityPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const itemsRef = useRef<Item[]>([]);
  const asked = useRef(0);
  useEffect(() => {
    itemsRef.current = page?.items ?? [];
  }, [page]);

  const fail = useCallback(
    (what: string, err: unknown) => {
      console.error(`[opportunities] ${what} failed`, err);
      toast({ tone: 'error', message: `${what} failed: ${cleanIpcError(err)}` });
    },
    [toast],
  );

  const reload = useCallback(() => {
    const ticket = ++asked.current;
    return window.radar.opportunities.list(query).then(
      (p) => {
        if (ticket !== asked.current) return;
        setPage(p);
        setError(null);
      },
      (err: unknown) => {
        if (ticket !== asked.current) return;
        console.error('[opportunities] load failed', err);
        setError(cleanIpcError(err));
      },
    );
  }, [query]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const patch = useCallback(
    (change: (items: Item[]) => Item[]) =>
      setPage((p) => (p ? { ...p, items: change(p.items) } : p)),
    [],
  );

  const setStarred = useCallback(
    async (ids: number[], starred: boolean) => {
      const before = itemsRef.current;
      patch((items) => items.map((i) => (ids.includes(i.id) ? { ...i, starred } : i)));
      try {
        await window.radar.opportunities.setStarred(ids, starred);
        notifyDataChanged();
        void reload();
        const who = name(before, ids);
        toast({
          message: `${starred ? 'Starred' : 'Unstarred'}${who ? ` · ${who}` : ` ${ids.length} opportunities`}`,
        });
      } catch (err) {
        patch(() => before);
        fail(starred ? 'Star' : 'Unstar', err);
      }
    },
    [toast, fail, patch, reload],
  );

  const dismiss = useCallback(
    async (ids: number[]) => {
      const before = itemsRef.current;
      try {
        // A row stands for the role in every place it was posted: all of them go.
        const all = before.filter((i) => ids.includes(i.id)).flatMap((i) => i.ids);
        const targets = [...new Set([...ids, ...all])];
        await window.radar.opportunities.dismiss(targets);
        notifyDataChanged();
        patch((items) => items.filter((i) => !ids.includes(i.id)));
        void reload();
        const who = name(before, ids);
        toast({
          message: who ? `Dismissed · ${who}` : `Dismissed ${ids.length} opportunities`,
          action: {
            label: 'Undo',
            onAction: () => {
              window.radar.opportunities
                .restore(targets)
                .then(reload, (err: unknown) => fail('Restore', err));
            },
          },
        });
      } catch (err) {
        fail('Dismiss', err);
      }
    },
    [toast, fail, patch, reload],
  );

  const addToPipeline = useCallback(
    async (ids: number[]) => {
      try {
        const { added, skipped } = await window.radar.pipeline.add(ids);
        notifyDataChanged();
        if (added.length === 0) {
          toast({ message: ids.length === 1 ? 'Already in Pipeline' : 'All already in Pipeline' });
          return;
        }
        const who = name(itemsRef.current, ids);
        const extra = skipped ? ` (${skipped} already there)` : '';
        toast({
          message: who ? `Added to Pipeline · ${who}` : `Added ${added.length} to Pipeline${extra}`,
          action: {
            label: 'Undo',
            onAction: () => {
              window.radar.pipeline.remove(added).catch((err: unknown) => fail('Undo', err));
            },
          },
        });
      } catch (err) {
        fail('Add to Pipeline', err);
      }
    },
    [toast, fail],
  );

  const openExternal = useCallback(
    (url: string) => {
      window.radar.app.openExternal(url).catch((err: unknown) => fail('Opening the link', err));
    },
    [fail],
  );

  const copy = useCallback(
    async (text: string, message: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast({ message });
      } catch (err) {
        fail('Copy', err);
      }
    },
    [toast, fail],
  );

  const loadSample = useCallback(async () => {
    try {
      const n = await window.radar.dev.loadSampleData();
      await reload();
      toast({ message: `Loaded ${n} sample opportunities` });
    } catch (err) {
      fail('Loading sample data', err);
    }
  }, [reload, toast, fail]);

  const clearSample = useCallback(async () => {
    try {
      const n = await window.radar.dev.clearSampleData();
      await reload();
      toast({ message: `Removed ${n} sample opportunities` });
    } catch (err) {
      fail('Removing sample data', err);
    }
  }, [reload, toast, fail]);

  return {
    page,
    error,
    reload,
    setStarred,
    dismiss,
    addToPipeline,
    openExternal,
    copy,
    loadSample,
    clearSample,
  };
}

export type OpportunitiesApi = ReturnType<typeof useOpportunities>;
