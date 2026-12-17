import { getModel } from '../../model/registry';
import { switchMode } from '../../commands';
import type { JsonPath } from '../../lib/json/types';

/** Ask the active tree view to scroll to a row (rendered rows only). */
export function dispatchRevealRow(index: number, depth?: number): void {
  if (index >= 0) document.dispatchEvent(new CustomEvent('json-studio:reveal-row', { detail: { index, depth } }));
}

/** Switch to the tree view, expand the path and scroll the node into view. */
export async function revealPathInTree(docId: string, path: JsonPath): Promise<boolean> {
  await switchMode('tree');
  const model = getModel(docId);
  if (!model) return false;
  const node = model.revealPath(path);
  if (!node) return false;
  requestAnimationFrame(() => dispatchRevealRow(model.viewRowOf(node), node.depth));
  return true;
}
