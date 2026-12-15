import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { TreeNode } from '../../model/TreeNode';
import { defaultValueForType, type JsonType, type TreeModel } from '../../model/TreeModel';
import { parseNumericText } from '../../lib/numbers';
import { isRawNumber } from '../../lib/json/rawNumber';

const inputClass = (invalid?: boolean) =>
  `h-6 w-full min-w-[120px] rounded-md border bg-bg px-1.5 font-mono text-[13px] text-fg outline-none ring-2 transition-shadow ${
    invalid ? 'border-err ring-err/30' : 'border-accent ring-accent/30'
  }`;

const chip = (active: boolean) =>
  `h-6 rounded-md border px-2 text-[12px] font-mono transition-colors ${
    active ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface-2 text-fg-muted hover:text-fg'
  }`;

function keyHandler(onCommit: () => void, onCancel: () => void, onNext?: () => void) {
  return (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    // Never commit or navigate while an IME composition is in progress.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      onCommit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      onCommit();
      onNext?.();
    }
  };
}

/** Inline editor for object property names. */
export function KeyEditor({ model, node, onDone }: { model: TreeModel; node: TreeNode; onDone: () => void }) {
  const [value, setValue] = useState(String(node.key));
  const [invalid, setInvalid] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.select(), []);

  const commit = () => {
    const key = value.trim();
    const parent = node.parent;
    if (!key || !parent || (key !== node.key && Object.prototype.hasOwnProperty.call(parent.value, key))) {
      setInvalid(true);
      return;
    }
    if (key !== node.key) model.renameKey(node, key);
    onDone();
  };

  return (
    <input
      ref={ref}
      value={value}
      onChange={(event) => {
        setValue(event.target.value);
        setInvalid(false);
      }}
      onKeyDown={keyHandler(commit, onDone)}
      onBlur={commit}
      className={inputClass(invalid)}
      style={{ width: Math.max(120, value.length * 8 + 24) }}
      spellCheck={false}
      aria-invalid={invalid}
    />
  );
}

interface ValueEditorProps {
  model: TreeModel;
  node: TreeNode;
  onDone: () => void;
  onNext: (node: TreeNode) => void;
}

function StringValueEditor({ model, node, onDone, onNext }: ValueEditorProps) {
  const [value, setValue] = useState(node.value as string);
  const commit = () => {
    if (value !== node.value) model.setValue(node, value);
    onDone();
  };
  return (
    <input
      autoFocus
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={keyHandler(commit, onDone, () => onNext(node))}
      onBlur={commit}
      onFocus={(event) => event.target.select()}
      className={inputClass()}
      spellCheck={false}
    />
  );
}

function NumberValueEditor({ model, node, onDone, onNext }: ValueEditorProps) {
  const [value, setValue] = useState(isRawNumber(node.value) ? node.value.raw : String(node.value));
  const [invalid, setInvalid] = useState(false);
  const commit = () => {
    const parsed = parseNumericText(value);
    if (parsed === null) {
      setInvalid(true);
      return;
    }
    if (parsed !== node.value) model.setValue(node, parsed);
    onDone();
  };
  return (
    <input
      autoFocus
      value={value}
      onChange={(event) => {
        setValue(event.target.value);
        setInvalid(false);
      }}
      onKeyDown={keyHandler(commit, onDone, () => onNext(node))}
      onBlur={commit}
      onFocus={(event) => event.target.select()}
      className={`${inputClass(invalid)} w-32`}
      inputMode="decimal"
      spellCheck={false}
    />
  );
}

function BooleanValueEditor({ model, node, onDone }: ValueEditorProps) {
  const set = (value: boolean) => {
    if (value !== node.value) model.setValue(node, value);
    onDone();
  };
  return (
    <span className="flex items-center gap-1">
      <button type="button" autoFocus className={chip(!!node.value)} onClick={() => set(true)}>
        true
      </button>
      <button type="button" className={chip(!node.value)} onClick={() => set(false)}>
        false
      </button>
    </span>
  );
}

function NullValueEditor({ model, node, onDone }: ValueEditorProps) {
  const pick = (type: JsonType) => {
    model.setValue(node, defaultValueForType(type));
    onDone();
  };
  return (
    <span className="flex items-center gap-1">
      <span className="j-null italic">null</span>
      <span className="text-fg-subtle">→</span>
      {(['string', 'number', 'boolean'] as JsonType[]).map((type) => (
        <button key={type} type="button" className={chip(false)} onClick={() => pick(type)}>
          {type}
        </button>
      ))}
      <button type="button" className={chip(false)} onClick={onDone} aria-label="Cancel">
        ✕
      </button>
    </span>
  );
}

export function ValueEditor({ model, node, onDone, onNext }: ValueEditorProps) {
  switch (node.type) {
    case 'string':
      return <StringValueEditor model={model} node={node} onDone={onDone} onNext={onNext} />;
    case 'number':
      return <NumberValueEditor model={model} node={node} onDone={onDone} onNext={onNext} />;
    case 'boolean':
      return <BooleanValueEditor model={model} node={node} onDone={onDone} onNext={onNext} />;
    default:
      return <NullValueEditor model={model} node={node} onDone={onDone} onNext={onNext} />;
  }
}
