import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import type { AuthorizedTerminalRequest, TerminalChannel, TerminalControlChannel } from '@selarikru/view-protocol';
import { AxisBadges, Chip, buttonQuiet, formatExact, type Tone } from '@selarikru/ui';
import { DemoBadge } from '../../data-source/DemoBadge.tsx';
import { decisionHref } from '../../shell/route.ts';
import { ActivitySignalView, HealthSignalView, PROVENANCE_CHIP, ResultSignalView, roleName } from './TeamSignals.tsx';
import type { Fact, TeamRow, WorkerDetail } from './model.ts';
import { TerminalPanel } from './TerminalPanel.tsx';

/** A key name, drawn as a key. */
const KBD = 'rounded-chip border border-line-strong px-1 font-mono text-mono text-fg';
/**
 * The reference's tab order (T5.12): Terminal (read-only stream), Shell (control mode), Task (task, criteria, artifacts, Context and packs),
 * Sandbox (runtime, handover, usage), Messages (requests and activity), Settings. The tabs that existed before are folded in, so nothing is lost.
 */
const TABS = [
  { id: 'terminal', label: 'Terminal' }, { id: 'shell', label: 'Shell' }, { id: 'task', label: 'Task' }, { id: 'sandbox', label: 'Sandbox' }, { id: 'messages', label: 'Messages' }, { id: 'settings', label: 'Settings' },
] as const;
export type TabId = (typeof TABS)[number]['id'];
/** Old links name tabs that are now part of another one. */
const LEGACY_TAB: Readonly<Record<string, TabId>> = { timeline: 'messages', permissions: 'messages', checks: 'task', artifacts: 'task', context: 'task', usage: 'sandbox' };
export const tabOf = (v: string | null): TabId | null => (v === null ? null : TABS.some((t) => t.id === v) ? (v as TabId) : LEGACY_TAB[v] ?? null);
export const isTabId = (v: string | null): v is TabId => TABS.some((t) => t.id === v);

/** The reference's header and session bar, from the host's reading of the worker and its attempt. */
export interface DrawerIdentity {
  readonly portrait: ReactNode;
  readonly name: string;
  readonly chip: { readonly label: string; readonly bg: string; readonly fg: string };
  /** "<role> · <coding agent> <model> · <runtime>". */
  readonly line: string;
  readonly session: { readonly state: 'running' | 'idle' | 'stopped'; readonly label: string; readonly workspace: string };
  /** What it is doing now: the latest tool or task, or for restricted work only the server's category. */
  readonly activity: string;
}

const Exact = ({ iso }: { iso: string }) => <time dateTime={iso}>{formatExact(iso)}</time>;

function Facts({ facts }: { facts: readonly Fact[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[minmax(8rem,auto)_minmax(0,1fr)]">
      {facts.map((f) => (
        <div key={f.label} className="contents">
          <dt className="text-sm text-muted">{f.label}</dt>
          <dd className={`m-0 wrap-anywhere text-fg ${f.mono ? 'font-mono text-mono' : ''}`}>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted">{children}</p>;
const Empty = ({ children }: { children: ReactNode }) => <p className="py-2 text-muted">{children}</p>;
const SIMULATED_NOTE = <p className="mb-3 text-sm text-warning">Simulated data. It is not evidence.</p>;


function TaskPanel({ detail, row, onSettings, aiActions }: { detail: WorkerDetail; row: TeamRow; onSettings: () => void; aiActions?: ReactNode }) {
  const t = detail.task;
  return (
    <div className="space-y-4">
      {detail.blockers.length > 0 ? (
        <section aria-label="Blockers" className="rounded-chip border border-warning bg-warning-tint p-3">
          <h3 className="font-medium text-warning">Blocked by</h3>
          <ul className="mt-1 space-y-2">
            {detail.blockers.map((b, i) => (
              <li key={i} className="wrap-anywhere">
                <span className="text-sm text-muted">{b.kind}: </span><span className="text-fg">{b.text}</span>
                {b.code ? <span className="mt-0.5 block break-all font-mono text-mono text-muted">{b.code}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {t ? (
        <>
          <section aria-label="Task summary">
            {!t.current ? <p className="mb-1 text-sm text-muted">No task is assigned now. This is the last work it did.</p> : null}
            <p className="text-lg font-semibold wrap-anywhere text-fg">{t.title}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Chip tone={t.statusTone}>{t.statusLabel}</Chip>
              <span className="text-sm text-muted">Revision {t.revision}</span>
              {t.role ? <span className="text-sm text-muted">{roleName(t.role)}</span> : null}
            </div>
            {t.assignedBy ? <p className="mt-1 text-sm text-muted" data-testid="drawer-assigned-by">{t.assignedBy}</p> : null}
            {t.reason && !detail.blockers.some((b) => b.code === t.reasonCode) ? <p className="mt-2 wrap-anywhere text-fg">{t.reason} {t.reasonCode ? <span className="block break-all font-mono text-mono text-muted">{t.reasonCode}</span> : null}</p> : null}
          </section>
          <section aria-label="Dependencies">
            <h3 className="mb-1 font-medium text-fg">Dependencies</h3>
            {t.dependencies === null ? <Note>Not known yet.</Note> : t.dependencies.length === 0 ? <Note>None.</Note> : (
              <ul className="space-y-1">
                {t.dependencies.map((d) => <li key={d.taskId} className="flex flex-wrap justify-between gap-2 wrap-anywhere"><span className="text-fg">{d.title}</span><span className="text-sm text-muted">{d.status}</span></li>)}
              </ul>
            )}
          </section>
          <Facts facts={[
            { label: 'Run', value: t.runId, mono: true },
            ...(t.attempt ? [{ label: 'Attempt', value: t.attempt }] : []),
            ...(t.runCriteria ? [{ label: 'Run progress', value: t.runCriteria }] : []),
          ]} />
          {t.current ? <Note>Accepted contract versions, per-task criteria and the branch or pull request are not reported in this snapshot.</Note> : null}
          {aiActions ?? null}
        </>
      ) : <Empty>No task has been assigned to this worker.</Empty>}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3 text-sm text-muted">
        <span>Model, cancelling and control mode are in Settings, with any decision on this task.</span>
        <button type="button" className={buttonQuiet} onClick={onSettings}>Open Settings</button>
      </p>
    </div>
  );
}

function TimelinePanel({ detail }: { detail: WorkerDetail }) {
  return (
    <div>
      {detail.timeline.length > 0 ? <p className="mb-3 text-sm text-muted">Built from what this snapshot records. The full event history is not connected.</p> : null}
      {detail.timeline.length === 0 ? <Empty>Nothing recorded for this worker yet.</Empty> : (
        <ol className="space-y-3">
          {detail.timeline.map((e, i) => (
            <li key={`${e.at}-${i}`} className="border-l-2 border-line-strong pl-3">
              <p className="wrap-anywhere text-fg">{e.label} <span className="text-sm text-muted">{e.source}</span></p>
              {e.detail ? <p className="wrap-anywhere text-sm text-muted">{e.detail}</p> : null}
              <p className="text-sm text-muted"><Exact iso={e.at} /></p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function ChecksPanel({ detail, simulated }: { detail: WorkerDetail; simulated: boolean }) {
  return (
    <div>
      {simulated ? SIMULATED_NOTE : null}
      <p className="mb-3 text-sm text-muted">A check that has started is not a passing check.</p>
      {detail.checks.length === 0 ? <Empty>No checks have reported for this task yet.</Empty> : (
        <ul className="space-y-3">
          {detail.checks.map((c) => (
            <li key={c.checkId} className="rounded-chip border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><Chip tone={c.tone}>{c.label}</Chip><span className="break-all font-mono text-mono text-muted">{c.checkId}</span></div>
              {c.summary ? <p className="mt-2 wrap-anywhere text-fg">{c.summary}</p> : null}
              <p className="mt-1 text-sm text-muted"><Exact iso={c.at} /></p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ArtifactsPanel({ detail, simulated }: { detail: WorkerDetail; simulated: boolean }) {
  return (
    <div>
      {simulated ? SIMULATED_NOTE : null}
      {detail.artifacts.length === 0 ? <Empty>No artifacts recorded yet.</Empty> : (
        <ul className="space-y-3">
          {detail.artifacts.map((a) => (
            <li key={a.ref}>
              <p className="wrap-anywhere text-fg">{a.label}</p>
              <p className="break-all font-mono text-mono text-muted">{a.ref}</p>
              <p className="text-sm text-muted"><Exact iso={a.at} /></p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PermissionsPanel({ detail }: { detail: WorkerDetail }) {
  return (
    <div>
      <p className="mb-3 text-sm text-muted">Requests for this task. Inspecting here grants nothing.</p>
      {detail.permissions.length === 0 ? <Empty>No permission requests for this task.</Empty> : (
        <ul className="space-y-3">
          {detail.permissions.map((p) => (
            <li key={p.approvalId} className="rounded-chip border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="wrap-anywhere text-fg">{p.reason}</span><Chip tone={p.tone}>{p.state}</Chip></div>
              <dl className="mt-2 grid gap-x-3 gap-y-1 text-sm text-muted sm:grid-cols-[auto_1fr]">
                <dt>Reason code</dt><dd className="m-0 break-all font-mono text-mono">{p.reasonCode ?? 'None recorded'}</dd>
                <dt>Scope</dt><dd className="m-0 break-all font-mono text-mono">{p.scopeHash ?? 'Not recorded'}</dd>
                <dt>Requested</dt><dd className="m-0"><Exact iso={p.requestedAt} /></dd>
                {p.expiresAt ? <><dt>Expires</dt><dd className="m-0"><Exact iso={p.expiresAt} /></dd></> : null}
                {p.resolvedAt ? <><dt>Resolved</dt><dd className="m-0"><Exact iso={p.resolvedAt} /></dd></> : null}
              </dl>
              {p.state === 'Pending' || p.state === 'Expired' ? <a className="mt-2 inline-block text-sm font-medium text-active underline underline-offset-2" href={decisionHref(`decision:${p.approvalId}`)}>Open in Action items</a> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function UsagePanel({ detail }: { detail: WorkerDetail }) {
  if (detail.usage.length === 0) return <Empty>No usage figures reported for this task.</Empty>;
  return (
    <div>
      <p className="mb-3 text-sm text-muted">Figures cover the whole task, across its attempts. Each keeps its source. Unavailable means unknown, not zero.</p>
      <ul className="divide-y divide-line">
        {detail.usage.map((u) => (
          <li key={u.key} className="grid grid-cols-[1fr_auto] items-center gap-x-3 py-2">
            <span className="text-fg">{u.metric}</span>
            <span className="flex items-center justify-end gap-2">
              <span className="font-semibold text-fg">{u.value}</span>
              <Chip tone={PROVENANCE_CHIP[u.provenance]!.tone}>{PROVENANCE_CHIP[u.provenance]!.text}</Chip>
            </span>
            <span className="col-span-2 break-all font-mono text-mono text-muted">{u.source}{u.attempt ? ` · ${u.attempt}` : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const MIN_WIDTH = 440;
const maxWidth = (): number => Math.max(MIN_WIDTH, Math.min(window.innerWidth - 120, 1100));
const clampWidth = (w: number): number => Math.min(maxWidth(), Math.max(MIN_WIDTH, w));

export interface WorkerDrawerProps {
  readonly row: TeamRow;
  readonly mode: 'mock' | 'live';
  readonly simulated: boolean;
  readonly wide: boolean;
  /** False where the team panel is beside the page: the drawer then leaves the panel usable, so choosing another worker switches the drawer to it. */
  readonly modal?: boolean;
  readonly nowMs: number;
  readonly onClose: () => void;
  /** The tab to open on, from a deep link. Task when absent. */
  readonly initialTab?: TabId;
  /** Called on every tab change, so the link to this drawer can name the tab. */
  readonly onTab?: (tab: TabId) => void;
  /** The Settings tab's content. Given a way to bring up the Terminal tab, where control mode is entered. */
  readonly settings: (openTerminal: () => void) => ReactNode;
  readonly onOpenTerminal: (request: AuthorizedTerminalRequest) => Promise<TerminalChannel>;
  readonly onOpenTerminalControl: ((request: AuthorizedTerminalRequest) => TerminalControlChannel) | undefined;
  /** The Context tab's content: the Project Brain bundle the attempt received. Absent: the tab says none is connected. */
  readonly context?: ReactNode;
  /** "Continue in cloud" for this worker's task, on the Sandbox tab. Absent: the source has no handovers. */
  readonly handover?: ReactNode;
  readonly identity?: DrawerIdentity | null;
  /** This worker's requests, as the same cards the Action items drawer shows. */
  readonly messages?: ReactNode;
  /** The task's AI actions, in the Task tab. */
  readonly aiActions?: (taskId: string) => ReactNode;
}

export function WorkerDrawer({ row, mode, simulated, wide, modal = true, nowMs, onClose, initialTab = 'task', onTab, settings, onOpenTerminal, onOpenTerminalControl, context, handover, identity = null, messages = null, aiActions }: WorkerDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const titleId = useId();
  const tabsId = useId();
  const [tab, setTab] = useState<TabId>(initialTab);
  const [width, setWidth] = useState(() => clampWidth(720));
  const [maximized, setMaximized] = useState(false);
  const dragging = useRef(false);
  // How the dialog is open now. Crossing the panel's width re-opens it the other way in place, so nothing inside is remounted.
  const shownAs = useRef<boolean | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      if (modal) dialog.showModal();
      else dialog.show();
      shownAs.current = modal;
    }
    tabRefs.current[initialTab]?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  // In StrictMode the effect above closes and reopens, queueing a close event for a dialog that is open again. Only a real close counts.
  const onDialogClose = (): void => {
    if (dialogRef.current?.open) return;
    onClose();
  };

  const onDialogClick = (e: MouseEvent<HTMLDialogElement>): void => {
    if (e.target !== dialogRef.current) return;
    const box = dialogRef.current!.getBoundingClientRect();
    const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
    if (!inside) dialogRef.current!.close();
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !dialog.open || shownAs.current === null || shownAs.current === modal) return;
    const focused = document.activeElement;
    // The close event this queues arrives with the dialog open again, so it is not read as the person closing it.
    dialog.close();
    if (modal) dialog.showModal();
    else dialog.show();
    shownAs.current = modal;
    if (focused instanceof HTMLElement && dialog.contains(focused)) focused.focus();
  }, [modal]);

  // A modal dialog closes on Escape by itself. Beside the panel it is not modal, so Escape is heard from anywhere on the page, as the modal one is, unless a dialog
  // opened over it (a confirmation) is taking that key for itself.
  useEffect(() => {
    if (modal) return;
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('dialog:modal') !== null) return;
      e.preventDefault();
      dialogRef.current?.close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [modal]);

  const selectTab = (id: TabId, focus: boolean): void => {
    setTab(id);
    onTab?.(id);
    if (focus) tabRefs.current[id]?.focus();
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next === null) return;
    e.preventDefault();
    selectTab(TABS[next]!.id, true);
  };

  const onResizeKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = e.key === 'ArrowLeft' ? 40 : e.key === 'ArrowRight' ? -40 : 0;
    if (step !== 0) {
      e.preventDefault();
      setWidth((w) => clampWidth(w + step));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setWidth(MIN_WIDTH);
    } else if (e.key === 'End') {
      e.preventDefault();
      setWidth(maxWidth());
    }
  };
  const onResizeDown = (e: PointerEvent<HTMLDivElement>): void => {
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onResizeMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (dragging.current) setWidth(clampWidth(window.innerWidth - e.clientX));
  };

  const stopResize = (): void => {
    dragging.current = false;
  };

  const { detail } = row;
  const widthStyle = wide ? { width: maximized ? '100vw' : `${width}px` } : undefined;
  const canResize = wide && !maximized;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-testid="worker-drawer"
      onClose={onDialogClose}
      onClick={onDialogClick}
      data-modal={modal ? 'true' : 'false'}
      style={widthStyle}
      // Beside the panel it starts below the header, so no header control is ever under it.
      className={`motion-drawer wrap-anywhere fixed right-0 left-auto m-0 max-h-none w-full max-w-full border-0 border-l border-line-strong bg-panel p-0 text-fg backdrop:bg-backdrop sm:w-[36rem] ${modal ? 'inset-y-0 h-dvh' : 'top-[var(--header-h,6rem)] bottom-0 z-50 h-[calc(100dvh-var(--header-h,6rem))] shadow-[-12px_0_32px_-8px_var(--color-backdrop)]'}`}
    >
        {canResize ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Drawer width"
            aria-valuenow={width}
            aria-valuemin={MIN_WIDTH}
            aria-valuemax={maxWidth()}
            tabIndex={0}
            onKeyDown={onResizeKey}
            onPointerDown={onResizeDown}
            onPointerMove={onResizeMove}
            onPointerUp={stopResize}
            onPointerCancel={stopResize}
            onLostPointerCapture={stopResize}
            className="group absolute inset-y-0 left-0 z-10 flex w-6 cursor-col-resize touch-none justify-center"
          >
            <span aria-hidden="true" className="h-full w-0.5 bg-transparent group-hover:bg-active group-focus-visible:bg-active" />
          </div>
        ) : null}

      <div className="flex h-full flex-col overflow-y-auto overscroll-contain">
        <div className="border-b-2 border-ink p-3 sm:pl-6">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <div className="flex min-w-0 items-start gap-3">
              {identity?.portrait ?? null}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id={titleId} className="text-lg font-bold text-fg">{identity ? identity.name : `${roleName(row.role)} worker`}</h2>
                  {identity ? <span className="chip chip-dot" data-testid="drawer-state-chip" style={{ background: identity.chip.bg, color: identity.chip.fg }}>{identity.chip.label}</span> : null}
                </div>
                {identity ? <p className="text-[13px] text-muted wrap-anywhere" data-testid="drawer-identity">{identity.line}</p> : null}
                <p className="break-all font-mono text-mono text-muted">{row.workerId}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <DemoBadge mode={mode} testId="drawer-demo-badge" />
              {wide ? <button type="button" className={buttonQuiet} onClick={() => setMaximized((m) => !m)}>{maximized ? 'Restore' : 'Maximize'}</button> : null}
              <button type="button" className={buttonQuiet} onClick={() => dialogRef.current?.close()}>Close</button>
            </div>
          </div>
          {identity ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2" data-testid="drawer-session">
              <span className="chip" style={{ background: identity.session.state === 'running' ? 'var(--color-leaf)' : identity.session.state === 'stopped' ? 'var(--color-paper-2)' : 'var(--color-paper-3)', color: 'var(--color-ink)' }}>{identity.session.label}</span>
              <span className="min-w-0 truncate font-mono text-mono text-muted" title={identity.session.workspace}>{identity.session.workspace}</span>
              {identity.session.state === 'running' ? (
                // The stop request and its states are the Settings tab's; this takes you to it.
                <>
                  <button type="button" className={`${buttonQuiet} ml-auto`} data-testid="drawer-stop" aria-describedby={`${titleId}-stop-note`}
                    onClick={() => {
                      selectTab('settings', false);
                      requestAnimationFrame(() => {
                        // The cancel control itself when it can take focus; otherwise the section's heading, so focus never lands nowhere.
                        const section = document.querySelector<HTMLElement>('[data-testid="settings-stop"]');
                        const button = section?.querySelector<HTMLButtonElement>('[data-action]:not(:disabled)');
                        (button ?? section?.querySelector<HTMLElement>('[data-section-title]'))?.focus();
                      });
                    }}>Cancel task…</button>
                  <span id={`${titleId}-stop-note`} className="sr-only">Opens Settings, where you can cancel this task.</span>
                </>
              ) : null}
            </div>
          ) : null}
          {identity ? <p className="mt-1 truncate text-[13px] text-fg" data-testid="drawer-activity" title={identity.activity}><span className="sr-only">Now: </span>{identity.activity}</p> : null}
          {detail.summary !== row.activity.label ? <p className="mt-2 wrap-anywhere text-fg" data-testid="drawer-summary">{detail.summary}</p> : null}
          <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div><dt className="mb-1 text-sm font-medium text-muted">Activity</dt><dd className="m-0"><ActivitySignalView row={row} /></dd></div>
            <div><dt className="mb-1 text-sm font-medium text-muted">Health</dt><dd className="m-0"><HealthSignalView row={row} nowMs={nowMs} /></dd></div>
            <div><dt className="mb-1 text-sm font-medium text-muted">Results</dt><dd className="m-0"><ResultSignalView row={row} nowMs={nowMs} /></dd></div>
          </dl>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line pt-2">
            <AxisBadges execution={row.execution} modelRoute={row.modelRoute} model={row.modelDetail} />
            <p className="text-sm text-muted" data-testid="drawer-confirmed">Last confirmed <Exact iso={row.lastConfirmedAt} /></p>
          </div>
        </div>

        <div role="tablist" aria-label="Worker detail" className="sticky top-0 z-10 flex flex-wrap gap-0.5 border-b border-line bg-panel px-2 sm:px-4">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`${tabsId}-${t.id}`}
              ref={(el) => { tabRefs.current[t.id] = el; }}
              aria-selected={tab === t.id}
              aria-controls={`${tabsId}-panel`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => selectTab(t.id, false)}
              onKeyDown={(e) => onTabKey(e, i)}
              className={`shrink-0 whitespace-nowrap border-b-2 px-2 py-2 focus-visible:outline-offset-[-2px] text-sm font-medium ${tab === t.id ? 'border-active text-fg' : 'border-transparent text-muted hover:text-fg'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {row.humanIntervenedAt !== null ? <p className="border-b border-line px-4 py-2 text-sm text-fg sm:px-6" data-testid="drawer-human-intervened"><Chip tone="warning">Human-intervened</Chip> <span className="ml-2 text-muted">A person opened a shell in this attempt's sandbox. The recorded model cannot vouch for what was run.</span></p> : null}
        <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${tab}`} tabIndex={0} className="flex-1 p-4 sm:px-6" data-testid="drawer-panel">
          {tab === 'terminal' ? <TerminalPanel target={row.terminalTarget} onOpen={onOpenTerminal} humanIntervenedAt={row.humanIntervenedAt} /> : null}
          {tab === 'shell' ? (
            <div className="space-y-3" data-testid="drawer-shell">
              {onOpenTerminalControl
                ? <p className="text-sm text-muted">Control mode lets you type into this worker's sandbox, one line at a time, after you confirm. It is refused for restricted work and for benchmark trials.</p>
                : <p className="text-sm text-fg" data-testid="shell-unavailable">Control mode is not available from this source, so there is no shell to type into. The read-only output is on Terminal.</p>}
              <TerminalPanel target={row.terminalTarget} onOpen={onOpenTerminal} onOpenControl={onOpenTerminalControl} humanIntervenedAt={row.humanIntervenedAt} />
            </div>
          ) : null}
          {tab === 'task' ? (
            <div className="space-y-6">
              <TaskPanel detail={detail} row={row} onSettings={() => selectTab('settings', true)} aiActions={detail.task && aiActions ? aiActions(detail.task.taskId) : null} />
              <section aria-label="Checks and criteria"><h3 className="mb-2 font-semibold text-fg">Checks and criteria</h3><ChecksPanel detail={detail} simulated={simulated} /></section>
              <section aria-label="Artifacts"><h3 className="mb-2 font-semibold text-fg">Artifacts</h3><ArtifactsPanel detail={detail} simulated={simulated} /></section>
              <section aria-label="Context and knowledge"><h3 className="mb-2 font-semibold text-fg">Context and knowledge packs</h3>{context ?? <Empty>The Project Brain is not connected here.</Empty>}</section>
            </div>
          ) : null}
          {tab === 'sandbox' ? (
            <div className="space-y-6">
              <Facts facts={[...detail.sandbox]} />
              {handover ?? null}
              <section aria-label="Usage figures"><h3 className="mb-2 font-semibold text-fg">Usage</h3><UsagePanel detail={detail} /></section>
            </div>
          ) : null}
          {tab === 'messages' ? (
            <div className="space-y-6">
              {messages ? <section aria-label="Waiting on you"><h3 className="mb-2 font-semibold text-fg">Waiting on you</h3>{messages}</section> : null}
              <section aria-label="Permission requests"><h3 className="mb-2 font-semibold text-fg">Requests</h3><PermissionsPanel detail={detail} /></section>
              <section aria-label="Activity events"><h3 className="mb-2 font-semibold text-fg">Activity events</h3><TimelinePanel detail={detail} /></section>
            </div>
          ) : null}
          {/* Kept mounted while another tab shows, so a retry's idempotency key, a reported outcome and an unsaved choice survive a look at another tab. */}
          <div hidden={tab !== 'settings'}>{settings(() => selectTab('shell', true))}</div>
        </div>

        <footer className="border-t border-line px-4 py-2 text-sm text-muted sm:px-6">
          <span className="mb-1 block" data-testid="drawer-keys"><kbd className={KBD}>Esc</kbd> closes this. On the tabs, <kbd className={KBD}><span aria-hidden="true">←</span><span className="sr-only">Left arrow</span></kbd> and <kbd className={KBD}><span aria-hidden="true">→</span><span className="sr-only">Right arrow</span></kbd> switch tabs; <kbd className={KBD}>Home</kbd> and <kbd className={KBD}>End</kbd> go to the first and last.</span>
          Viewing changes nothing; only the buttons in Settings act, each after you confirm what it does. Closing this never stops the worker, and ends any control mode.
        </footer>
      </div>
    </dialog>
  );
}
