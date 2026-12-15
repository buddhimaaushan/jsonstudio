import { childCount, getType, type Container, type JsonType, type JsonValue } from '../lib/json/types';

let nextNodeId = 1;

/**
 * A node in the document tree. Children are materialized lazily and stored in a
 * sparse array, so a collapsed array with a million items costs a single object.
 */
export class TreeNode {
  readonly id: number = nextNodeId++;
  key: string | number | null;
  value: JsonValue;
  type: JsonType;
  parent: TreeNode | null;

  /** Sparse list of child nodes – only allocated once the container is expanded. */
  children: (TreeNode | null)[] | null = null;
  /** Cached object keys (objects only) – invalidated whenever the key set changes. */
  keys: string[] | null = null;
  keyIndex: Map<string, number> | null = null;
  childCount = 0;
  expanded = false;
  /** How many children are currently rendered (pagination of huge containers). */
  limit = 0;
  /** Number of rows this subtree occupies, including itself. Accurate while rendered. */
  subtreeRows = 1;

  constructor(value: JsonValue, key: string | number | null, parent: TreeNode | null) {
    this.value = value;
    this.key = key;
    this.parent = parent;
    this.type = getType(value);
    if (this.type === 'object' || this.type === 'array') this.childCount = childCount(value as Container);
  }

  get isContainer(): boolean {
    return this.type === 'object' || this.type === 'array';
  }

  get isArray(): boolean {
    return this.type === 'array';
  }

  get depth(): number {
    let depth = 0;
    for (let node = this.parent; node; node = node.parent) depth++;
    return depth;
  }
}
