import { useEffect, useState } from 'react';
import { Check, Copy, Link2, Lock, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore } from '../../store/app';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input, Toggle, Badge, Segmented } from '../ui/Controls';
import { useSettingsStore, type Theme } from '../../store/settings';
import { applyModelSettings } from '../../model/useTreeModel';
import { encodeShare, buildShareUrl, SHARE_SOFT_LIMIT } from '../../lib/json/share';
import { outputText } from '../../commands';
import { copyText, formatBytes } from '../../lib/utils';

/* -------------------------------- settings -------------------------------- */

export function SettingsDialog() {
  const open = useAppStore((state) => state.dialog === 'settings');
  const setDialog = useAppStore((state) => state.setDialog);
  const settings = useSettingsStore();
  const close = () => setDialog(null);

  return (
    <Modal open={open} onOpenChange={(value) => !value && close()} title="Settings" description="Preferences are stored in this browser only." size="md">
      <div className="flex flex-col gap-5">
        <Section title="Appearance">
          <Row label="Theme" hint="Follow the system or pick a theme.">
            <Segmented
              value={settings.theme}
              onChange={(theme) => settings.set('theme', theme as Theme)}
              options={[
                { value: 'dark', label: 'Dark' },
                { value: 'light', label: 'Light' },
                { value: 'system', label: 'System' },
              ]}
            />
          </Row>
          <Row label="Font size" hint="Code editor font size.">
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={11}
                max={20}
                step={1}
                value={settings.fontSize}
                onChange={(event) => settings.set('fontSize', Number(event.target.value))}
                aria-label="Font size"
                className="w-32 accent-[var(--accent)]"
              />
              <span className="w-10 text-right text-xs text-fg-muted tabular">{settings.fontSize}px</span>
            </div>
          </Row>
        </Section>
        <Section title="Editor">
          <Row label="Line wrap" hint="Deeply nested or huge documents scroll horizontally instead.">
            <Toggle checked={settings.lineWrap} onChange={(value) => settings.set('lineWrap', value)} label="Line wrap" />
          </Row>
          <Row label="Line numbers">
            <Toggle checked={settings.showLineNumbers} onChange={(value) => settings.set('showLineNumbers', value)} label="Line numbers" />
          </Row>
          <Row label="Highlight active line">
            <Toggle checked={settings.highlightActiveLine} onChange={(value) => settings.set('highlightActiveLine', value)} label="Active line" />
          </Row>
          <Row label="Autocomplete" hint="Suggest property names and values from the document.">
            <Toggle checked={settings.autocomplete} onChange={(value) => settings.set('autocomplete', value)} label="Autocomplete" />
          </Row>
          <Row label="Indent" hint="Used when formatting and serializing.">
            <Segmented
              value={String(settings.indent)}
              onChange={(value) => settings.set('indent', value === 'tab' ? 'tab' : (Number(value) as 0 | 2 | 4))}
              options={[
                { value: '2', label: '2 spaces' },
                { value: '4', label: '4 spaces' },
                { value: 'tab', label: 'Tab' },
              ]}
            />
          </Row>
        </Section>
        <Section title="Tree view">
          <Row label="Expand on open" hint="How many levels are expanded for each document.">
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={6}
                value={settings.expandLevel}
                onChange={(event) => {
                  settings.set('expandLevel', Number(event.target.value));
                  applyModelSettings();
                }}
                aria-label="Expand on open"
                className="w-32 accent-[var(--accent)]"
              />
              <span className="w-16 text-right text-xs text-fg-muted">{settings.expandLevel} levels</span>
            </div>
          </Row>
          <Row label="Rows per page" hint="Large arrays and objects load in pages for speed.">
            <Segmented
              value={String(settings.pageSize)}
              onChange={(value) => {
                settings.set('pageSize', Number(value));
                applyModelSettings();
              }}
              options={[
                { value: '50', label: '50' },
                { value: '100', label: '100' },
                { value: '250', label: '250' },
                { value: '500', label: '500' },
              ]}
            />
          </Row>
          <Row label="Natural sort" hint="Sort “item2” before “item10”.">
            <Toggle checked={settings.naturalSort} onChange={(value) => settings.set('naturalSort', value)} label="Natural sort" />
          </Row>
        </Section>
        <Section title="Safety">
          <Row label="Confirm before closing" hint="Warn when closing a tab with unsaved changes.">
            <Toggle checked={settings.confirmClose} onChange={(value) => settings.set('confirmClose', value)} label="Confirm close" />
          </Row>
        </Section>
        <div className="flex items-center justify-between border-t border-line pt-3">
          <span className="text-xs text-fg-subtle">JSON Studio v1.0 · 100% client-side</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              settings.reset();
              applyModelSettings();
              toast.success('Settings reset');
            }}
          >
            Reset to defaults
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{title}</h3>
      <div className="flex flex-col gap-2.5">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[13px] text-fg">{label}</div>
        {hint && <div className="text-[11px] text-fg-subtle">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/* --------------------------------- share --------------------------------- */

export function ShareDialog() {
  const open = useAppStore((state) => state.dialog === 'share');
  const setDialog = useAppStore((state) => state.setDialog);
  const doc = useAppStore((state) => state.docs.find((entry) => entry.id === state.activeId));
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const close = () => setDialog(null);

  useEffect(() => {
    if (!open || !doc) return;
    let cancelled = false;
    setBusy(true);
    setLink('');
    void (async () => {
      const text = (await outputText(doc)) ?? doc.text;
      const payload = await encodeShare(text);
      if (!cancelled) {
        setLink(buildShareUrl(payload));
        setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, doc]);

  const tooLong = link.length > SHARE_SOFT_LIMIT;

  return (
    <Modal open={open} onOpenChange={(value) => !value && close()} title="Share this document" description="The whole document is compressed and embedded in the link. Nothing is uploaded to a server." size="lg">
      <div className="flex flex-col gap-3">
        <div className="flex items-start gap-2 rounded-lg border border-line bg-surface-2 p-2.5 text-xs text-fg-muted">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" />
          <span>
            Anyone with the link can read the document. Remove the <code className="rounded bg-surface-3 px-1">#data=…</code> part of the URL to revoke it — there is no server copy.
          </span>
        </div>
        {busy ? (
          <div className="flex h-24 items-center justify-center text-sm text-fg-muted">Compressing…</div>
        ) : (
          <>
            <Input
              readOnly
              aria-label="Share link"
              value={tooLong ? 'This document is too large for a share link — use Download instead.' : link}
              className="font-mono text-[11px]"
              onFocus={(event) => event.target.select()}
            />
            <div className="flex items-center gap-2">
              <Badge tone={tooLong ? 'err' : 'accent'}>{formatBytes(link.length)}</Badge>
              <span className="text-[11px] text-fg-subtle">Links work best under 4 MB. Very long URLs may be truncated by some chat apps.</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                icon={copied ? <Check /> : <Copy />}
                disabled={tooLong || !link}
                onClick={async () => {
                  if (await copyText(link)) {
                    setCopied(true);
                    toast.success('Share link copied');
                    setTimeout(() => setCopied(false), 1500);
                  } else toast.error('Clipboard access was blocked');
                }}
              >
                {copied ? 'Copied' : 'Copy link'}
              </Button>
              <Button
                variant="ghost"
                icon={<Share2 />}
                disabled={tooLong || !link}
                onClick={async () => {
                  if (navigator.share) {
                    try {
                      await navigator.share({ title: doc?.name ?? 'JSON Studio document', url: link });
                    } catch {
                      /* dismissed */
                    }
                  } else {
                    toast.message('Sharing is not available in this browser');
                  }
                }}
              >
                Share…
              </Button>
              <Button variant="ghost" icon={<Link2 />} className="ml-auto" onClick={() => window.open(link, '_blank', 'noopener')} disabled={!link || tooLong}>
                Preview
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
