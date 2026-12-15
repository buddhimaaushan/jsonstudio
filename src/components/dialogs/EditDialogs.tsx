import { useEffect, useRef, useState } from 'react';
import { Check, MapPin, Save } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore } from '../../store/app';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input, Textarea } from '../ui/Controls';
import { getModel } from '../../model/registry';
import { switchMode } from '../../commands';
import { toPathString } from '../../lib/json/types';

/** Editor for long strings (multi-line, API keys, base64…) that don't fit in a single tree row. */
export function StringEditorDialog() {
  const payload = useAppStore((state) => state.stringEditor);
  const close = useAppStore((state) => state.closeStringEditor);
  const [value, setValue] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (payload) {
      setValue(payload.value);
      setTimeout(() => ref.current?.focus(), 50);
    }
  }, [payload]);

  if (!payload) return null;
  const model = getModel(payload.docId);
  const node = model?.getNodeAt(payload.path);

  const save = () => {
    if (model && node) {
      model.setValue(node, value);
      toast.success('String updated');
    }
    close();
  };

  return (
    <Modal
      open={!!payload}
      onOpenChange={(open) => !open && close()}
      title="Edit string"
      description={node ? <span className="font-mono text-xs text-accent">{toPathString(payload.path)}</span> : undefined}
      size="lg"
      footer={
        <>
          <span className="mr-auto text-[11px] text-fg-subtle">
            {value.length} characters · {value.split('\n').length} lines
          </span>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" icon={<Save />} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <Textarea
        ref={ref}
        aria-label="Edit string value"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) save();
        }}
        rows={14}
        className="font-mono text-[12px] leading-relaxed"
        spellCheck={false}
      />
    </Modal>
  );
}

export function GoToDialog() {
  const open = useAppStore((state) => state.dialog === 'go-to');
  const setDialog = useAppStore((state) => state.setDialog);
  const activeId = useAppStore((state) => state.activeId);
  const [target, setTarget] = useState('1:1');
  const close = () => setDialog(null);

  useEffect(() => {
    if (open) setTarget('1:1');
  }, [open]);

  const go = () => {
    const [line, column] = target.split(':').map((value) => Number(value.trim()) || 1);
    if (activeId) {
      void switchMode('code').then(() => useAppStore.getState().requestGoTo(activeId, line, column));
    }
    close();
  };

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !value && close()}
      title="Go to position"
      description="Jump to a line and column in the code view."
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" icon={<MapPin />} onClick={go}>
            Go
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-2">
        <Input
          autoFocus
          aria-label="Line and column"
          value={target}
          onChange={(event) => setTarget(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter') go();
          }}
          placeholder="line:column"
          className="font-mono"
        />
        <span className="text-xs text-fg-subtle">e.g. 120:8</span>
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-[11px] text-fg-subtle">
        <Check className="h-3 w-3 text-ok" /> Also available from the status bar error message.
      </p>
    </Modal>
  );
}
