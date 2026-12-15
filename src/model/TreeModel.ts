import { Invoker, type HistoryController } from './Invoker';
import { TreeNode } from './TreeNode';
import {
  childCount,
  deepClone,
  getType,
  isContainerType,
  parsePointer,
  toPointer,
  type Container,
  type JsonObject,
  type JsonPath,
  type JsonType,
  type JsonValue,
  type PathSegment,
} from '../lib/json/types';
import { clamp } from '../lib/utils';
import {
  compareNumericValues,
  invalidateNativeNumbers,
  isRawNumber,
  numericText,
  numericValuesEqual,
  type NumericValue,
} from '../lib/json/rawNumber';

export interface MoreRow {
  kind: 'more';
  node: TreeNode;
}

export type Row = TreeNode | MoreRow;

export const isNode = (row: Row): row is TreeNode => row instanceof TreeNode;

export interface TreeModelOptions {
  pageSize?: number;
  expandLevel?: number;
  /** Undo/redo controller; defaults to a private per-model Invoker (standalone use/tests). */
  history?: HistoryController;
}

export type SortMode = 'key' | 'value';

interface DetachRecord {
  parent: TreeNode;
  index: number;
  key: string | number;
}

class CloseMarker {
  constructor(
    readonly node: TreeNode,
    readonly start: number,
  ) {}
}

const collatorCompare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
const plainCompare = new Intl.Collator(undefined, { sensitivity: 'base' }).compare;

function insertObjectKey(source: JsonObject, index: number, key: string, value: JsonValue): JsonObject {
  const result: JsonObject = {};
  const keys = Object.keys(source);
  let inserted = false;
  for (const existing of keys) {
    if (!inserted && index <= 0) {
      result[key] = value;
      inserted = true;
    }
    result[existing] = source[existing];
    index--;
  }
  if (!inserted) result[key] = value;
  return result;
}

type SortToken = { kind: 'number'; value: NumericValue } | { kind: 'text'; text: string };

/** Sort key for a value: numbers (including BigInt and RawNumber) compare exactly, text collates. */
function sortToken(value: unknown, mode: SortMode): SortToken {
  if (mode === 'key') return { kind: 'text', text: '' };
  if (value === null) return { kind: 'number', value: 0 };
  if (typeof value === 'number' || typeof value === 'bigint' || isRawNumber(value)) return { kind: 'number', value };
  if (typeof value === 'boolean') return { kind: 'number', value: value ? 1 : 0 };
  if (typeof value === 'string') return { kind: 'text', text: value };
  return { kind: 'number', value: childCount(value as Container) };
}

function compareSortTokens(left: SortToken, right: SortToken, collator: (a: string, b: string) => number): number {
  if (left.kind === 'number' && right.kind === 'number') return compareNumericValues(left.value, right.value);
  if (left.kind === 'text' && right.kind === 'text') return collator(left.text, right.text);
  const leftText = left.kind === 'number' ? numericText(left.value) : left.text;
  const rightText = right.kind === 'number' ? numericText(right.value) : right.text;
  return collator(leftText, rightText);
}

/**
 * The editable document tree. Keeps a flat array of the rows that are currently
 * visible so the UI only renders what fits on screen, and updates that array in
 * place (splicing) as nodes are expanded, collapsed, inserted, removed or moved.
 */
export class TreeModel {
  root: TreeNode;
  /** Visible rows in document order (ignores the active filter). */
  rows: Row[] = [];
  /** When a filter is active, the reduced list of rows to display (read-only). */
  filtered: TreeNode[] | null = null;
  pageSize: number;
  expandLevel: number;
  version = 0;
  editVersion = 0;
  readonly history: HistoryController;
  readonly selection = new Set<TreeNode>();
  anchor: TreeNode | null = null;
  focus: TreeNode | null = null;
  /** node id → validation message */
  readonly errors = new Map<number, string>();
  /** node ids highlighted by the current search */
  readonly matches = new Set<number>();

  private listeners = new Set<() => void>();

  constructor(value: JsonValue, options: TreeModelOptions = {}) {
    this.pageSize = options.pageSize ?? 100;
    this.expandLevel = options.expandLevel ?? 1;
    this.history = options.history ?? new Invoker(300, () => this.afterEdit());
    this.root = new TreeNode(value, null, null);
    this.expandToLevel(this.expandLevel, false);
  }

  /* ------------------------------ plumbing ------------------------------ */

  get value(): JsonValue {
    return this.root.value;
  }

  get readOnly(): boolean {
    return this.filtered !== null;
  }

  get viewRows(): Row[] {
    return this.filtered ?? this.rows;
  }

  get rowCount(): number {
    return this.viewRows.length;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getVersion = (): number => this.version;

  touch(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  /** Called after every applied edit or undo/redo step; bumps editVersion and notifies subscribers. */
  afterEdit(): void {
    // Values are mutated in place, so any cached native-number conversion must go.
    invalidateNativeNumbers(this.root.value);
    this.editVersion++;
    this.touch();
  }

  getRow(index: number): Row | undefined {
    return this.viewRows[index];
  }

  viewRowOf(node: TreeNode): number {
    return this.viewRows.indexOf(node);
  }

  pathOf(node: TreeNode): JsonPath {
    const path: JsonPath = [];
    for (let current: TreeNode | null = node; current && current.parent; current = current.parent) {
      path.push(current.key as PathSegment);
    }
    return path.reverse();
  }

  pointerOf(node: TreeNode): string {
    return toPointer(this.pathOf(node));
  }

  /** Numeric position of a node inside its parent (array index or object key position). */
  indexOf(node: TreeNode): number {
    const parent = node.parent;
    if (!parent) return -1;
    if (parent.isArray) return node.key as number;
    return this.indexOfKey(parent, String(node.key));
  }

  depthOf(node: TreeNode): number {
    return node.depth;
  }

  /* ---------------------------- tree traversal --------------------------- */

  objectKeys(node: TreeNode): string[] {
    if (!node.keys) node.keys = Object.keys(node.value as JsonObject);
    return node.keys;
  }

  indexOfKey(node: TreeNode, key: string): number {
    if (!node.keyIndex) {
      const map = new Map<string, number>();
      const keys = this.objectKeys(node);
      for (let i = 0; i < keys.length; i++) map.set(keys[i], i);
      node.keyIndex = map;
    }
    return node.keyIndex.get(key) ?? -1;
  }

  private ensureChildren(node: TreeNode): void {
    if (!node.children) node.children = new Array<TreeNode | null>(node.childCount);
    if (node.limit <= 0) node.limit = this.pageSize;
  }

  /** Get (materializing on demand) the i-th child of a container. */
  getChild(node: TreeNode, index: number): TreeNode {
    const children = node.children ?? (node.children = new Array<TreeNode | null>(node.childCount));
    let child = children[index];
    if (!child) {
      const isArray = node.isArray;
      const key = isArray ? index : this.objectKeys(node)[index];
      const value = isArray ? (node.value as JsonValue[])[index] : (node.value as JsonObject)[key];
      child = new TreeNode(value, key, node);
      children[index] = child;
    }
    return child;
  }

  /** Resolve a path, materializing ancestors along the way. Returns null if the path does not exist. */
  getNodeAt(path: JsonPath): TreeNode | null {
    let node = this.root;
    for (const segment of path) {
      if (!node.isContainer) return null;
      const index = node.isArray ? Number(segment) : this.indexOfKey(node, String(segment));
      if (!(index >= 0) || index >= node.childCount) return null;
      node = this.getChild(node, index);
    }
    return node;
  }

  getNodeByPointer(pointer: string): TreeNode | null {
    const path = parsePointer(pointer);
    return path ? this.getNodeAt(path) : null;
  }

  private isDescendant(node: TreeNode, ancestor: TreeNode): boolean {
    for (let current = node.parent; current; current = current.parent) {
      if (current === ancestor) return true;
    }
    return false;
  }

  /** True when `node` is inside `ancestor` (or is the ancestor itself). */
  isDescendantOf(node: TreeNode, ancestor: TreeNode): boolean {
    return node === ancestor || this.isDescendant(node, ancestor);
  }

  /** Expand every node along the path (does not refresh rows – call `rebuildRows`). */
  expandPath(path: JsonPath): void {
    let node = this.root;
    for (const segment of path) {
      if (!node.isContainer) return;
      if (!node.expanded) {
        node.expanded = true;
        this.ensureChildren(node);
      }
      const index = node.isArray ? Number(segment) : this.indexOfKey(node, String(segment));
      if (!(index >= 0) || index >= node.childCount) return;
      node = this.getChild(node, index);
    }
  }

  /** Expand the path, select the node and return it (or null when missing). */
  revealPath(path: JsonPath): TreeNode | null {
    if (!path.length) {
      this.selectOnly(this.root);
      return this.root;
    }
    this.expandPath(path);
    const node = this.getNodeAt(path);
    if (!node) return null;
    this.rebuildRows();
    this.selectOnly(node);
    return node;
  }

  /* ------------------------------ expansion ----------------------------- */

  private buildSubtreeRows(node: TreeNode): Row[] {
    const out: Row[] = [];
    const stack: Array<TreeNode | CloseMarker | MoreRow> = [node];
    while (stack.length) {
      const item = stack.pop() as TreeNode | CloseMarker | MoreRow;
      if (item instanceof CloseMarker) {
        item.node.subtreeRows = out.length - item.start;
        continue;
      }
      if (item instanceof TreeNode) {
        out.push(item);
        if (item.expanded && item.isContainer) {
          this.ensureChildren(item);
          const shown = Math.min(item.limit, item.childCount);
          stack.push(new CloseMarker(item, out.length - 1));
          if (shown < item.childCount) stack.push({ kind: 'more', node: item });
          for (let i = shown - 1; i >= 0; i--) stack.push(this.getChild(item, i));
        } else {
          item.subtreeRows = 1;
        }
      } else {
        out.push(item);
      }
    }
    return out;
  }

  /** Recompute the rows of a whole subtree and splice them into the visible rows. */
  private replaceSubtreeRows(node: TreeNode): void {
    const index = this.rows.indexOf(node);
    const previous = node.subtreeRows;
    const rows = this.buildSubtreeRows(node);
    if (index >= 0) {
      this.rows.splice(index + 1, Math.max(0, previous - 1));
      this.insertRows(index + 1, rows.slice(1));
      this.bubble(node.parent, rows.length - previous);
    }
  }

  private bubble(node: TreeNode | null, delta: number): void {
    if (!delta) return;
    for (let current = node; current; current = current.parent) {
      if (!current.expanded) break;
      current.subtreeRows += delta;
    }
  }

  private insertRows(at: number, rows: Row[]): void {
    if (!rows.length) return;
    if (rows.length < 20000) {
      this.rows.splice(at, 0, ...rows);
      return;
    }
    for (let offset = 0; offset < rows.length; offset += 10000) {
      this.rows.splice(at + offset, 0, ...rows.slice(offset, offset + 10000));
    }
  }

  rebuildRows(): void {
    this.rows = this.buildSubtreeRows(this.root);
  }

  expand(node: TreeNode): void {
    if (!node.isContainer || node.expanded || this.readOnly) return;
    node.expanded = true;
    this.ensureChildren(node);
    this.replaceSubtreeRows(node);
    this.touch();
  }

  collapse(node: TreeNode): void {
    if (!node.expanded || this.readOnly) return;
    const index = this.rows.indexOf(node);
    if (index >= 0) {
      const removed = node.subtreeRows - 1;
      if (removed > 0) {
        this.rows.splice(index + 1, removed);
        this.bubble(node.parent, -removed);
      }
    }
    node.expanded = false;
    node.subtreeRows = 1;
    this.touch();
  }

  toggle(node: TreeNode): void {
    if (node.expanded) this.collapse(node);
    else this.expand(node);
  }

  showMore(node: TreeNode, count: number | 'all'): void {
    if (!node.expanded || !node.isContainer || this.readOnly) return;
    const target = count === 'all' ? node.childCount : Math.min(node.childCount, node.limit + count);
    if (target <= node.limit) return;
    node.limit = target;
    this.replaceSubtreeRows(node);
    this.touch();
  }

  /** Expand all containers up to `level` levels deep. */
  expandToLevel(level: number, notify = true): void {
    const stack: TreeNode[] = [this.root];
    while (stack.length) {
      const node = stack.pop() as TreeNode;
      if (!node.isContainer || node.depth >= level) continue;
      if (!node.expanded) {
        node.expanded = true;
        this.ensureChildren(node);
      }
      const shown = Math.min(node.limit, node.childCount);
      for (let i = 0; i < shown; i++) stack.push(this.getChild(node, i));
    }
    this.rebuildRows();
    if (notify) this.touch();
  }

  /** Expand everything, stopping once roughly `maxRows` rows would be visible. */
  expandAll(maxRows = 20000): boolean {
    if (this.readOnly) return true;
    let count = 1;
    let truncated = false;
    const stack: TreeNode[] = [this.root];
    while (stack.length) {
      const node = stack.pop() as TreeNode;
      if (!node.isContainer) continue;
      const shown = Math.min(Math.max(node.limit, this.pageSize), node.childCount);
      if (count + shown > maxRows && node !== this.root) {
        truncated = true;
        continue;
      }
      count += shown;
      if (!node.expanded) {
        node.expanded = true;
        this.ensureChildren(node);
      }
      for (let i = 0; i < shown; i++) stack.push(this.getChild(node, i));
    }
    this.rebuildRows();
    this.touch();
    return truncated;
  }

  collapseAll(): void {
    const stack: TreeNode[] = [this.root];
    while (stack.length) {
      const node = stack.pop() as TreeNode;
      if (!node.expanded) continue;
      node.expanded = false;
      node.subtreeRows = 1;
      if (node.children) for (const child of node.children) if (child) stack.push(child);
    }
    this.rebuildRows();
    this.touch();
  }

  /* ------------------------------- editing ------------------------------ */

  private writeBack(node: TreeNode): void {
    const parent = node.parent;
    if (!parent) return;
    if (parent.isArray) (parent.value as JsonValue[])[node.key as number] = node.value;
    else (parent.value as JsonObject)[node.key as string] = node.value;
  }

  private reindex(parent: TreeNode, from: number): void {
    const children = parent.children;
    if (!children) return;
    for (let i = from; i < children.length; i++) {
      const child = children[i];
      if (child) child.key = i;
    }
  }

  uniqueKey(parent: TreeNode, base: string): string {
    const object = parent.value as JsonObject;
    if (!Object.prototype.hasOwnProperty.call(object, base)) return base;
    let index = 2;
    while (Object.prototype.hasOwnProperty.call(object, `${base}${index}`)) index++;
    return `${base}${index}`;
  }

  suggestKey(value: JsonValue): string {
    if (value && typeof value === 'object' && !Array.isArray(value) && !isRawNumber(value)) {
      const object = value as JsonObject;
      for (const candidate of ['id', 'name', 'title', 'key', 'label']) {
        const candidateValue = object[candidate];
        if (typeof candidateValue === 'string' && candidateValue && candidateValue.length < 60) return candidateValue;
      }
      return 'item';
    }
    if (typeof value === 'string' && value.length > 0 && value.length < 60) return value;
    return 'item';
  }

  setValue(node: TreeNode, value: JsonValue): boolean {
    if (this.readOnly) return false;
    if (node.type === getType(value) && (node.value === value || numericValuesEqual(node.value, value))) return false;
    const previous = node.value;
    this.history.exec('Edit value', () => this._setValue(node, value), () => this._setValue(node, previous));
    return true;
  }

  private _setValue(node: TreeNode, value: JsonValue): void {
    const keepExpanded = node.expanded && isContainerType(getType(value));
    node.value = value;
    node.type = getType(value);
    node.children = null;
    node.keys = null;
    node.keyIndex = null;
    node.childCount = node.isContainer ? childCount(value as Container) : 0;
    node.limit = node.isContainer ? this.pageSize : 0;
    node.expanded = keepExpanded;
    this.dropSelectionBelow(node);
    this.writeBack(node);
    this.replaceSubtreeRows(node);
  }

  renameKey(node: TreeNode, newKey: string): boolean {
    const parent = node.parent;
    if (!parent || parent.type !== 'object' || this.readOnly) return false;
    const oldKey = node.key as string;
    if (oldKey === newKey) return false;
    if (Object.prototype.hasOwnProperty.call(parent.value, newKey)) return false;
    this.history.exec('Rename key', () => this._renameKey(node, newKey), () => this._renameKey(node, oldKey));
    return true;
  }

  private _renameKey(node: TreeNode, key: string): void {
    const parent = node.parent as TreeNode;
    const oldKey = node.key as string;
    const source = parent.value as JsonObject;
    const rebuilt: JsonObject = {};
    for (const existing of Object.keys(source)) rebuilt[existing === oldKey ? key : existing] = source[existing];
    parent.value = rebuilt;
    parent.keys = null;
    parent.keyIndex = null;
    node.key = key;
    this.writeBack(parent);
  }

  insert(parent: TreeNode, index: number, value: JsonValue, key?: string | null): TreeNode | null {
    if (this.readOnly || !parent.isContainer) return null;
    index = clamp(index, 0, parent.childCount);
    const resolvedKey = parent.type === 'array' ? index : this.uniqueKey(parent, key ?? 'newKey');
    const node = new TreeNode(value, resolvedKey, null);
    node.limit = node.isContainer ? this.pageSize : 0;
    const label = parent.type === 'array' ? 'Insert item' : 'Insert property';
    this.history.exec(label, () => this._attach(parent, index, node), () => this._detach(node));
    return node;
  }

  remove(nodes: Iterable<TreeNode>): number {
    if (this.readOnly) return 0;
    const list = [...nodes].filter((node) => node.parent && node !== this.root);
    const present = new Set(list);
    const filtered = list.filter((node) => {
      for (let current = node.parent; current; current = current.parent) if (present.has(current)) return false;
      return true;
    });
    if (!filtered.length) return 0;
    // Work from the end so the indices of earlier siblings stay valid.
    filtered.sort((a, b) => this.indexOf(b) - this.indexOf(a));
    this.history.beginBatch('Delete');
    for (const node of filtered) {
      let record: DetachRecord | null = null;
      this.history.exec(
        'Delete',
        () => {
          record = this._detach(node);
        },
        () => this._attach(record!.parent, record!.index, node, record!.key),
      );
    }
    this.history.endBatch();
    return filtered.length;
  }

  move(node: TreeNode, newParent: TreeNode, newIndex: number): boolean {
    if (this.readOnly || !node.parent || node === this.root || !newParent.isContainer) return false;
    if (newParent === node || this.isDescendant(newParent, node)) return false;
    const oldParent = node.parent;
    const oldIndex = this.indexOf(node);
    if (newParent === oldParent && newIndex === oldIndex) return false;

    let key: string | number | null = node.key;
    if (newParent.type === 'object') {
      const base = oldParent.type === 'object' ? String(node.key) : this.suggestKey(node.value);
      key = newParent === oldParent ? base : this.uniqueKey(newParent, base);
    }
    const target = clamp(newParent === oldParent && newIndex > oldIndex ? newIndex - 1 : newIndex, 0, newParent.childCount);
    if (newParent === oldParent && target === oldIndex) return false;

    let record: DetachRecord | null = null;
    this.history.exec(
      'Move',
      () => {
        record = record ?? this._detach(node);
        if (node.parent) this._detach(node);
        this._attach(newParent, target, node, key);
      },
      () => {
        this._detach(node);
        this._attach(record!.parent, record!.index, node, record!.key);
      },
    );
    return true;
  }

  duplicate(nodes: TreeNode[]): TreeNode[] {
    if (this.readOnly) return [];
    const list = nodes
      .filter((node) => node.parent && node !== this.root)
      .sort((a, b) => this.indexOf(b) - this.indexOf(a));
    if (!list.length) return [];
    const copies: TreeNode[] = [];
    this.history.beginBatch('Duplicate');
    for (const node of list) {
      const parent = node.parent as TreeNode;
      const copy = this.insert(parent, this.indexOf(node) + 1, deepClone(node.value), parent.type === 'object' ? String(node.key) : null);
      if (copy) copies.push(copy);
    }
    this.history.endBatch();
    if (copies.length) this.selectOnly(copies[0], copies);
    return copies;
  }

  /** Reorder the children of a container. */
  sort(parent: TreeNode, mode: SortMode, direction: 'asc' | 'desc', natural = true): boolean {
    if (this.readOnly || !parent.isContainer || parent.childCount < 2) return false;
    const value = parent.value;
    const tokens: SortToken[] = [];
    const keys: (string | number)[] = [];
    if (parent.isArray) {
      const array = value as JsonValue[];
      for (let i = 0; i < array.length; i++) {
        tokens.push(sortToken(array[i], mode));
        keys.push(i);
      }
    } else {
      const object = value as JsonObject;
      for (const key of Object.keys(object)) {
        tokens.push(mode === 'key' ? { kind: 'text', text: key } : sortToken(object[key], mode));
        keys.push(key);
      }
    }
    const permutation = keys.map((_, i) => i);
    const comparator = natural ? collatorCompare : plainCompare;
    permutation.sort((a, b) => {
      const compared = compareSortTokens(tokens[a], tokens[b], comparator);
      return direction === 'asc' ? compared : -compared;
    });
    const inverse: number[] = [];
    permutation.forEach((from, to) => {
      inverse[from] = to;
    });
    this.history.exec('Sort', () => this._applyOrder(parent, permutation), () => this._applyOrder(parent, inverse));
    return true;
  }

  /** Persist an explicit reordering (used by "apply order" in the table view). */
  reorder(parent: TreeNode, order: number[]): boolean {
    if (this.readOnly || !parent.isContainer || order.length !== parent.childCount) return false;
    const inverse = new Array<number>(order.length);
    order.forEach((from, to) => {
      inverse[from] = to;
    });
    this.history.exec('Reorder', () => this._applyOrder(parent, order), () => this._applyOrder(parent, inverse));
    return true;
  }

  private _applyOrder(parent: TreeNode, permutation: number[]): void {
    const previousChildren = parent.children ? parent.children.slice() : null;
    if (parent.isArray) {
      const array = parent.value as JsonValue[];
      parent.value = permutation.map((from) => array[from]);
    } else {
      const object = parent.value as JsonObject;
      const keys = Object.keys(object);
      const rebuilt: JsonObject = {};
      for (const from of permutation) {
        const key = keys[from];
        rebuilt[key] = object[key];
      }
      parent.value = rebuilt;
      parent.keys = null;
      parent.keyIndex = null;
    }
    if (previousChildren) {
      parent.children = permutation.map((from) => previousChildren[from]);
      if (parent.isArray) this.reindex(parent, 0);
    }
    this.writeBack(parent);
    this.replaceSubtreeRows(parent);
  }

  private _attach(parent: TreeNode, index: number, node: TreeNode, key?: string | number | null): void {
    node.parent = parent;
    if (parent.isArray) {
      node.key = index;
      (parent.value as JsonValue[]).splice(index, 0, node.value);
      parent.childCount++;
      if (parent.children) {
        parent.children.splice(index, 0, node);
        this.reindex(parent, index + 1);
      }
    } else {
      node.key = key ?? node.key;
      parent.value = insertObjectKey(parent.value as JsonObject, index, node.key as string, node.value);
      parent.childCount++;
      parent.keys = null;
      parent.keyIndex = null;
      if (parent.children) parent.children.splice(index, 0, node);
      this.writeBack(parent);
    }
    const parentIndex = this.rows.indexOf(parent);
    if (parentIndex >= 0 && parent.expanded && index < parent.limit) {
      parent.limit++;
      let position = parentIndex + 1;
      const children = parent.children as (TreeNode | null)[];
      for (let i = 0; i < index; i++) {
        const child = children[i];
        position += child ? child.subtreeRows : 1;
      }
      const rows = this.buildSubtreeRows(node);
      this.insertRows(position, rows);
      parent.subtreeRows += rows.length;
      this.bubble(parent.parent, rows.length);
    }
  }

  private _detach(node: TreeNode): DetachRecord {
    const parent = node.parent as TreeNode;
    const index = this.indexOf(node);
    const key = node.key as string | number;
    const rowIndex = this.rows.indexOf(node);
    if (parent.isArray) {
      (parent.value as JsonValue[]).splice(index, 1);
      parent.childCount--;
      if (parent.children) {
        parent.children.splice(index, 1);
        this.reindex(parent, index);
      }
    } else {
      delete (parent.value as JsonObject)[key as string];
      parent.childCount--;
      parent.keys = null;
      parent.keyIndex = null;
      if (parent.children) parent.children.splice(index, 1);
    }
    if (rowIndex >= 0) {
      this.rows.splice(rowIndex, node.subtreeRows);
      parent.subtreeRows -= node.subtreeRows;
      this.bubble(parent.parent, -node.subtreeRows);
      if (index < parent.limit) parent.limit = Math.max(parent.limit - 1, Math.min(this.pageSize, parent.childCount));
    }
    node.parent = null;
    this.dropSelectionBelow(node, true);
    if (this.focus && (this.focus === node || this.isDescendant(this.focus, node))) this.focus = null;
    if (this.anchor && (this.anchor === node || this.isDescendant(this.anchor, node))) this.anchor = null;
    return { parent, index, key };
  }

  /* ------------------------------ selection ----------------------------- */

  private dropSelectionBelow(node: TreeNode, includeSelf = false): void {
    if (!this.selection.size) return;
    for (const selected of this.selection) {
      if (selected === node ? includeSelf : this.isDescendant(selected, node)) this.selection.delete(selected);
    }
  }

  isSelected(node: TreeNode): boolean {
    return this.selection.has(node);
  }

  selectOnly(first: TreeNode, rest: TreeNode[] = []): void {
    this.selection.clear();
    for (const node of [first, ...rest]) if (node === this.root || node.parent) this.selection.add(node);
    this.anchor = first;
    this.focus = first;
    this.touch();
  }

  selectToggle(node: TreeNode): void {
    if (this.selection.has(node)) this.selection.delete(node);
    else this.selection.add(node);
    this.anchor = node;
    this.focus = node;
    this.touch();
  }

  selectRange(node: TreeNode): void {
    if (!this.anchor) {
      this.selectOnly(node);
      return;
    }
    const rows = this.viewRows;
    const start = rows.indexOf(this.anchor);
    const end = rows.indexOf(node);
    if (start < 0 || end < 0) {
      this.selectOnly(node);
      return;
    }
    this.selection.clear();
    for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
      const row = rows[i];
      if (row instanceof TreeNode) this.selection.add(row);
    }
    this.focus = node;
    this.touch();
  }

  selectAll(limit = 10000): void {
    this.selection.clear();
    const rows = this.viewRows;
    for (let i = 0; i < Math.min(rows.length, limit); i++) {
      const row = rows[i];
      if (row instanceof TreeNode) this.selection.add(row);
    }
    this.touch();
  }

  clearSelection(): void {
    if (!this.selection.size && !this.anchor && !this.focus) return;
    this.selection.clear();
    this.anchor = null;
    this.focus = null;
    this.touch();
  }

  /* ------------------------------ filtering ----------------------------- */

  /** Switch to (or leave) filter mode: show only the given nodes, read-only. */
  setFilter(nodes: TreeNode[] | null): void {
    this.filtered = nodes;
    this.selection.clear();
    this.anchor = null;
    this.focus = null;
    this.touch();
  }

  /** Materialize the nodes for the given paths so they can be shown in filter mode. */
  nodesForPaths(paths: JsonPath[], limit = 100000): TreeNode[] {
    const nodes: TreeNode[] = [];
    for (const path of paths) {
      const node = this.getNodeAt(path);
      if (node) nodes.push(node);
      if (nodes.length >= limit) break;
    }
    return nodes;
  }

  setErrors(pointerMessages: Map<string, string>): void {
    this.errors.clear();
    for (const [pointer, message] of pointerMessages) {
      const node = this.getNodeByPointer(pointer);
      if (node) this.errors.set(node.id, message);
    }
    this.touch();
  }

  setMatches(nodeIds: Set<number>): void {
    this.matches.clear();
    for (const id of nodeIds) this.matches.add(id);
    this.touch();
  }

  /* ------------------------------ replacement --------------------------- */

  private collectExpanded(limit: number): string[] {
    const pointers: string[] = [];
    const stack: TreeNode[] = [this.root];
    while (stack.length && pointers.length < limit) {
      const node = stack.pop() as TreeNode;
      if (!node.expanded || !node.children) continue;
      pointers.push(node === this.root ? '' : this.pointerOf(node));
      for (const child of node.children) if (child && child.expanded) stack.push(child);
    }
    return pointers;
  }

  /** Replace the whole document, optionally restoring expansion and selection by path. */
  replaceRoot(value: JsonValue, preserveState = true): void {
    const expanded = preserveState ? this.collectExpanded(3000) : [];
    const selected = preserveState ? [...this.selection].map((node) => this.pointerOf(node)).slice(0, 500) : [];
    this.root = new TreeNode(value, null, null);
    this.rows = [];
    this.filtered = null;
    this.selection.clear();
    this.anchor = null;
    this.focus = null;
    this.errors.clear();
    this.matches.clear();
    this.history.clear();
    this.expandToLevel(this.expandLevel, false);
    for (const pointer of expanded) {
      const path = pointer ? parsePointer(pointer) : [];
      if (!path) continue;
      this.expandPath(path);
      const node = this.getNodeAt(path);
      if (node && node.isContainer && !node.expanded) {
        node.expanded = true;
        this.ensureChildren(node);
      }
    }
    this.rebuildRows();
    for (const pointer of selected) {
      const node = this.getNodeByPointer(pointer);
      if (node) this.selection.add(node);
    }
    const first = this.selection.values().next().value as TreeNode | undefined;
    if (first) {
      this.anchor = first;
      this.focus = first;
    }
    this.touch();
  }
}

export function defaultValueForType(type: JsonType): JsonValue {
  switch (type) {
    case 'object':
      return {};
    case 'array':
      return [];
    case 'string':
      return '';
    case 'number':
      return 0;
    case 'boolean':
      return true;
    default:
      return null;
  }
}

export type { JsonType };
