import { useSyncExternalStore, useEffect, useMemo } from 'react';
import { TreeModel } from './TreeModel';
import { getModel } from './registry';
import { useAppStore, type Doc } from '../store/app';
import { getSettings } from '../store/settings';

const noopSubscribe = () => () => {};
const noopVersion = () => 0;

/** The (lazily created) tree model of a document, re-rendering on every model change. */
export function useTreeModel(doc: Doc | null | undefined): TreeModel | null {
  const docId = doc?.id;
  const text = doc?.text;
  const parse = doc?.parse;
  const model = useMemo(() => (docId ? getModel(docId) : null), [docId, text, parse]);
  useSyncExternalStore(model ? model.subscribe : noopSubscribe, model ? model.getVersion : noopVersion);

  useEffect(() => {
    if (!model || !docId) return;
    let last = model.editVersion;
    return model.subscribe(() => {
      if (model.editVersion !== last) {
        last = model.editVersion;
        useAppStore.getState().setTreeDirty(docId, true);
      }
    });
  }, [model, docId]);

  return model;
}

/** Keep page size / expand level settings in sync with live models. */
export function applyModelSettings(): void {
  const settings = getSettings();
  const state = useAppStore.getState();
  for (const doc of state.docs) {
    const model = getModel(doc.id);
    if (!model) continue;
    model.pageSize = settings.pageSize;
    model.expandLevel = settings.expandLevel;
  }
}
