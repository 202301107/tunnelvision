import { useState } from 'react';
import { RecordList } from '../components/RecordList';
import { toReports, toTrace, traceToJson } from '../lib/recorder';
import { sendReports } from '../lib/zoneReports';
import { locationSupport, useRecorder } from '../state/useRecorder';

const LABELS = ['Basement', 'Lift', 'Tunnel'];
const BTN = 'min-h-16 w-full rounded-2xl px-4 text-lg font-bold disabled:opacity-40';

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const stamp = (): string => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="alert" className="rounded-2xl border-2 border-amber p-4 text-sm">
      <p className="font-display text-base font-bold text-amber">{title}</p>
      <p className="mt-1 text-paper/90">{children}</p>
    </div>
  );
}

export function RecordPage() {
  const rec = useRecorder();
  const { secure, hasGeo } = locationSupport();
  const [message, setMessage] = useState<string>();
  const [sending, setSending] = useState<{ sent: number; failed: number; total: number } | undefined>();

  const total = rec.rows.length;
  const fails = rec.rows.filter((r) => r.probe && !r.probe.ok).length;
  const withFix = rec.rows.filter((r) => r.fix).length;
  const blocked = !secure || !hasGeo;
  // On an insecure page the browser reports "denied" for everything: the HTTPS notice is the real reason.
  const denied = !blocked && (rec.geo === 'denied' || rec.permission === 'denied');

  function exportTrace(): void {
    const trace = toTrace(rec.rows);
    if (trace.length === 0) {
      setMessage('Nothing to export yet: no sample has a GPS position.');
      return;
    }
    download(`trace-${stamp()}.json`, traceToJson(trace));
    setMessage(`Exported ${trace.length} samples. Drop the file into traces/ to replay it.`);
  }

  async function shareReports(): Promise<void> {
    const reports = toReports(rec.rows);
    if (reports.length === 0) {
      setMessage('Nothing to send yet: no sample has a GPS position.');
      return;
    }
    setMessage(undefined);
    setSending({ sent: 0, failed: 0, total: reports.length });
    try {
      const done = await sendReports(reports, (p) => setSending({ ...p, total: reports.length }));
      setMessage(
        done.failed === 0
          ? `Sent ${done.sent} anonymous reports. Thank you.`
          : `Sent ${done.sent}, ${done.failed} failed. You may be offline: try again when the signal is back.`
      );
    } catch {
      setMessage('Could not reach the server. Try again when you have a signal.');
    } finally {
      setSending(undefined);
    }
  }

  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 pb-12">
      <h1 className="font-display text-2xl font-bold">Trace recorder</h1>
      <p className="text-paper/80">
        Walk or ride a route with this page open. Every second it logs your position and tests the network, so
        the Lab can replay the run later.
      </p>

      {!secure && (
        <Notice title="This page is not on HTTPS">
          Browsers only allow location on secure pages, so recording is switched off. Open this page over
          https:// (or on localhost) and try again.
        </Notice>
      )}
      {secure && !hasGeo && (
        <Notice title="No location on this device">This browser does not offer location, so a route cannot be recorded.</Notice>
      )}
      {denied && (
        <Notice title="Location permission is denied">
          Allow location for this site in your browser settings (the lock icon next to the address), then tap
          Start recording again.
        </Notice>
      )}
      {rec.running && rec.geo === 'waiting' && <p className="text-sm text-paper/70">Waiting for the first GPS fix…</p>}
      {rec.running && rec.geo === 'unavailable' && (
        <p className="text-sm text-amber">No GPS signal right now. Still recording; the last position is reused.</p>
      )}
      {rec.restored && !rec.running && total > 0 && (
        <p className="text-sm text-paper/80">Restored an unsaved recording of {total} samples. Export it, or discard it.</p>
      )}

      <button
        type="button"
        onClick={() => (rec.running ? void rec.stop() : rec.start())}
        disabled={blocked && !rec.running}
        className={`${BTN} ${rec.running ? 'bg-amber text-ink' : 'bg-teal text-ink'}`}
      >
        {rec.running ? '■ Stop recording' : '● Start recording'}
      </button>

      <p className="text-sm text-paper/70" aria-live="polite">
        {rec.running
          ? rec.wake === 'on'
            ? 'Recording. The screen is being kept awake: leave this page open in front.'
            : rec.wake === 'unsupported'
              ? 'Recording. This browser cannot keep the screen awake: keep it on yourself and leave this page open.'
              : 'Recording. Could not keep the screen awake: keep it on yourself and leave this page open.'
          : 'Not recording.'}
      </p>

      <dl className="grid grid-cols-3 gap-2 text-center">
        {[
          ['Samples', total],
          ['With GPS', withFix],
          ['Failed probes', fails],
        ].map(([k, v]) => (
          <div key={k} className="rounded-2xl border border-ink-600 bg-ink-800 p-2">
            <dd className="num text-2xl font-bold">{v}</dd>
            <dt className="text-xs text-paper/70">{k}</dt>
          </div>
        ))}
      </dl>

      <section aria-labelledby="label-h">
        <h2 id="label-h" className="font-display text-sm font-medium uppercase tracking-widest text-paper/70">
          Label where you are
        </h2>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {LABELS.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={rec.label === l}
              onClick={() => rec.setLabel(rec.label === l ? undefined : l)}
              className={`min-h-16 rounded-2xl border-2 px-2 text-base font-bold ${
                rec.label === l ? 'border-amber bg-amber text-ink' : 'border-ink-600'
              }`}
            >
              {l}
            </button>
          ))}
        </div>
        <p className="mt-2 text-sm text-paper/70">
          {rec.label ? `Labelling samples “${rec.label}”. Tap it again to stop.` : 'No label. Tap one when you enter a place.'}
        </p>
      </section>

      <section aria-labelledby="live-h" className="flex flex-col gap-2">
        <h2 id="live-h" className="font-display text-sm font-medium uppercase tracking-widest text-paper/70">
          Live samples
        </h2>
        <RecordList rows={rec.rows} />
      </section>

      <section aria-labelledby="out-h" className="flex flex-col gap-3">
        <h2 id="out-h" className="font-display text-sm font-medium uppercase tracking-widest text-paper/70">
          Save
        </h2>
        <button type="button" onClick={exportTrace} disabled={total === 0} className={`${BTN} border-2 border-paper/40`}>
          Export trace JSON
        </button>
        <button type="button" onClick={() => void shareReports()} disabled={total === 0 || !!sending} className={`${BTN} border-2 border-paper/40`}>
          {sending ? `Sending ${sending.sent + sending.failed} of ${sending.total}…` : 'Send anonymous zone reports'}
        </button>
        <p className="text-sm text-paper/70">
          A zone report is only a ~150 m grid cell, the speed in kbps and whether the probe worked. No exact
          position, no time, no name.
        </p>
        <button
          type="button"
          onClick={rec.discard}
          disabled={total === 0 || rec.running}
          className="min-h-14 w-full rounded-2xl border-2 border-ink-600 text-base font-semibold disabled:opacity-40"
        >
          Discard recording
        </button>
        {message && (
          <p role="status" className="text-sm font-semibold text-teal">
            {message}
          </p>
        )}
      </section>
    </div>
  );
}
