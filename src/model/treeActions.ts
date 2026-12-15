import type { JsonType, JsonValue } from '../lib/json/types';
import { defaultValueForType, type TreeModel } from './TreeModel';
import type { TreeNode } from './TreeNode';
import type { MenuItem } from '../components/ui/Menu';
import { copyText, readClipboardText } from '../lib/utils';
import { parseNumericText } from '../lib/numbers';
import { stringifySync } from '../lib/json/format';
import { parseJson } from '../lib/json/parse';
import { isRawNumber } from '../lib/json/rawNumber';

export interface TreeClipboard {
  values: JsonValue[];
  keys: (string | null)[];
}

export const treeClipboard: { current: TreeClipboard | null } = { current: null };

export type PastePosition = 'before' | 'after' | 'inside' | 'replace';

/** Convert a value to another type, preserving the content when that makes sense ("1" → 1). */
export function coerceValue(value: JsonValue, type: JsonType): JsonValue {
  if (type === 'object') return value && typeof value === 'object' && !Array.isArray(value) && !isRawNumber(value) ? value : {};
  if (type === 'array') return Array.isArray(value) ? value : [];
  if (value === null || (typeof value === 'object' && !isRawNumber(value))) return defaultValueForType(type);
  switch (type) {
    case 'string':
      return isRawNumber(value) ? value.raw : String(value);
    case 'number': {
      if (typeof value === 'number' || typeof value === 'bigint' || isRawNumber(value)) return value;
      if (typeof value === 'boolean') return value ? 1 : 0;
      const parsed = parseNumericText(String(value));
      return parsed ?? 0;
    }
    case 'boolean':
      return typeof value === 'boolean' ? value : value === 'true' || value === '1';
    default:
      return null;
  }
}

export async function copyNodes(model: TreeModel, nodes: TreeNode[]): Promise<void> {
  const list = nodes.filter((node) => node !== model.root || nodes.length === 1);
  treeClipboard.current = {
    values: list.map((node) => node.value),
    keys: list.map((node) => (node.parent?.type === 'object' ? String(node.key) : null)),
  };
  const text = list.length === 1 ? stringifySync(list[0].value, { indent: 2 }) : stringifySync(list.map((node) => node.value), { indent: 2 });
  await copyText(text);
}

export function cutNodes(model: TreeModel, nodes: TreeNode[]): void {
  void copyNodes(model, nodes);
  const removable = nodes.filter((node) => node !== model.root);
  if (removable.length) model.remove(removable);
}

/** Paste the internal clipboard (or the system clipboard as JSON) relative to a target node. */
export async function pasteNodes(model: TreeModel, target: TreeNode, where: PastePosition): Promise<number> {
  let source = treeClipboard.current;
  if (!source) {
    const text = await readClipboardText();
    if (!text) return 0;
    const parsed = parseJson(text);
    if (!parsed.ok) return 0;
    const values = Array.isArray(parsed.value) ? parsed.value : [parsed.value];
    source = { values, keys: values.map(() => null) };
  }
  let inserted = 0;
  model.history.beginBatch('Paste');
  const parent = where === 'inside' ? target : target.parent;
  if (!parent || !parent.isContainer) return 0;
  const baseIndex = where === 'inside' ? parent.childCount : model.indexOf(target) + (where === 'after' ? 1 : 0);
  source.values.forEach((value, offset) => {
    if (where === 'replace') {
      model.setValue(target, value);
      inserted++;
      return;
    }
    const key = source?.keys[offset] ?? null;
    const node = model.insert(parent, baseIndex + offset, value, key ?? undefined);
    if (node) inserted++;
  });
  model.history.endBatch();
  return inserted;
}

export function insertRelative(model: TreeModel, target: TreeNode, where: PastePosition, value: JsonValue, key?: string): TreeNode | null {
  if (where === 'replace') {
    model.setValue(target, value);
    return target;
  }
  const parent = where === 'inside' ? target : target.parent;
  if (!parent || !parent.isContainer) return null;
  const index = where === 'inside' ? parent.childCount : model.indexOf(target) + (where === 'after' ? 1 : 0);
  return model.insert(parent, index, value, key);
}

export function typeItems(model: TreeModel, node: TreeNode): MenuItem[] {
  const items: MenuItem[] = [];
  const change = (type: JsonType) => () => {
    model.setValue(node, coerceValue(node.value, type));
    model.selectOnly(node);
  };
  const entry = (type: JsonType, label: string, symbol: string): MenuItem => ({
    label: `${label}  ${symbol}`,
    checked: node.type === type,
    onSelect: change(type),
  });
  items.push(entry('string', 'String', '""'), entry('number', 'Number', '0'), entry('boolean', 'Boolean', 'true'), entry('null', 'Null', 'null'));
  items.push({ type: 'separator' });
  items.push(entry('object', 'Object', '{}'), entry('array', 'Array', '[]'));
  return items;
}

export function insertItems(
  model: TreeModel,
  target: TreeNode,
  where: 'before' | 'after' | 'inside',
  label: string,
  onInsert?: (node: TreeNode | null) => void,
): MenuItem[] {
  const make = (type: JsonType, name: string, symbol: string): MenuItem => ({
    label: `${name}  ${symbol}`,
    onSelect: () => {
      const node = insertRelative(model, target, where, defaultValueForType(type));
      if (node) model.selectOnly(node);
      onInsert?.(node);
    },
  });
  return [
    make('string', `String ${label}`, '""'),
    make('number', `Number ${label}`, '0'),
    make('boolean', `Boolean ${label}`, 'true'),
    make('null', `Null ${label}`, 'null'),
    { type: 'separator' },
    make('object', `Object ${label}`, '{}'),
    make('array', `Array ${label}`, '[]'),
  ];
}

export function sortItems(model: TreeModel, node: TreeNode, naturalSort: boolean): MenuItem[] {
  const make = (mode: 'key' | 'value', direction: 'asc' | 'desc', label: string): MenuItem => ({
    label,
    onSelect: () => {
      model.sort(node, mode, direction, naturalSort);
      model.selectOnly(node);
    },
  });
  return [
    make('key', 'asc', 'By key  A → Z'),
    make('key', 'desc', 'By key  Z → A'),
    { type: 'separator' },
    make('value', 'asc', 'By value  ascending'),
    make('value', 'desc', 'By value  descending'),
  ];
}

export function arrayIndexLabel(node: TreeNode): string {
  return `[${String(node.key)}]`;
}
