import { useRef, useState } from 'react';
import { boot, markDelivered, nextOrder, submitProof } from '../state/actions';
import { formatBytes } from '../lib/format';
import { useRider, useSession } from '../state/store';
import { OrderMap } from './OrderMap';
import { OtpSheet } from './OtpSheet';

const BTN = 'min-h-touch w-full rounded-2xl px-4 text-base font-bold disabled:opacity-40';

export function OrderCard() {
  const ses = useSession();
  const ready = useRider((s) => s.ready);
  const error = useRider((s) => s.error);
  const order = useRider((s) => s.current);
  const progress = useRider((s) => (s.current ? s.progress[s.current.id] : undefined));
  const busy = useRider((s) => s.busy);
  const mode = useRider((s) => s.mode);
  const [otpOpen, setOtpOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  if (!ready) return <Panel role="status">Loading your orders…</Panel>;
  if (error && !order) {
    return (
      <Panel role="alert">
        <p className="font-semibold">Could not load orders</p>
        <p className="mt-1 text-sm">{error}</p>
        <button
          type="button"
          className="mt-4 min-h-touch rounded-2xl border-2 border-teal px-5 text-base font-bold text-teal"
          onClick={() => void boot(ses, mode === 'trace' ? 'trace' : 'live')}
        >
          Try again
        </button>
      </Panel>
    );
  }
  if (!order) return <Panel role="status">All orders delivered. Nice work.</Panel>;

  const delivered = !!progress?.delivered;
  const otp = progress?.otp;
  const proof = progress?.proof;
  const canDeliver = !!otp && !!proof && !delivered && !busy;

  return (
    <section aria-labelledby="order-h" className="rounded-3xl border border-ink-600 bg-ink-800 p-4">
      <h2 id="order-h" className="font-display text-sm font-medium uppercase tracking-widest text-paper/70">
        Current order
      </h2>
      <p className="mt-2 font-display text-2xl font-bold">{order.customer_name}</p>
      <p className="text-paper/80">{order.address}</p>
      <ul className="mt-2 text-sm text-paper/80">
        {order.items.map((i) => (
          <li key={i.name}>
            <span className="num">{i.qty}×</span> {i.name}
          </li>
        ))}
      </ul>

      <div className="mt-3">
        <OrderMap order={order} />
      </div>

      <div className="mt-4 flex flex-col gap-3">
        <button type="button" className={`${BTN} ${otp ? 'border-2 border-teal text-teal' : 'bg-paper text-ink'}`} disabled={!!otp || delivered} onClick={() => setOtpOpen(true)}>
          {otp === 'verified' ? '✓ Code verified' : otp === 'queued' ? '⏳ Code saved, will verify when online' : 'Enter OTP'}
        </button>

        <input
          ref={file}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          aria-label="Proof photo"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void submitProof(ses, order, f);
          }}
        />
        <button type="button" className={`${BTN} border-2 border-paper/40`} disabled={delivered || busy === 'proof'} onClick={() => file.current?.click()}>
          {busy === 'proof' ? 'Uploading photo…' : proof ? 'Retake proof photo' : 'Upload proof photo'}
        </button>
        {proof && (
          <div className="flex items-center gap-3 text-sm">
            {proof.previewUrl && <img src={proof.previewUrl} alt="Proof of delivery" className="h-14 w-14 rounded-xl object-cover" />}
            <span className="font-semibold">
              {proof.status === 'sent' ? '✓ Photo uploaded' : '⏳ Photo saved, will upload when online'}{' '}
              <span className="num font-normal text-paper/70">({formatBytes(proof.bytes)})</span>
            </span>
          </div>
        )}

        <button type="button" className={`${BTN} bg-teal text-ink`} disabled={!canDeliver} onClick={() => void markDelivered(ses, order)}>
          {delivered ? (progress?.delivered === 'sent' ? '✓ Delivered' : '⏳ Delivered, will sync when online') : 'Mark delivered'}
        </button>
        {!delivered && !canDeliver && <p className="text-sm text-paper/70">Verify the code and add a photo to finish.</p>}

        {delivered && (
          <button type="button" className={`${BTN} bg-amber text-ink`} disabled={busy === 'next'} onClick={() => void nextOrder(ses)}>
            {busy === 'next' ? 'Loading…' : 'Next order'}
          </button>
        )}
      </div>

      {otpOpen && <OtpSheet order={order} onClose={() => setOtpOpen(false)} />}
    </section>
  );
}

function Panel({ role, children }: { role: 'status' | 'alert'; children: React.ReactNode }) {
  return (
    <section role={role} className="rounded-3xl border border-ink-600 bg-ink-800 p-6 text-center text-paper/80">
      {children}
    </section>
  );
}
