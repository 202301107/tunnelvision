import { useEffect, useRef, useState } from 'react';
import { submitOtp } from '../state/actions';
import { useRider, useSession, type Order } from '../state/store';

export function OtpSheet({ order, onClose }: { order: Order; onClose: () => void }) {
  const [otp, setOtp] = useState('');
  const [msg, setMsg] = useState<string>();
  const ses = useSession();
  const busy = useRider((s) => s.busy === 'otp');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (otp.length !== 4 || busy) return;
    setMsg(undefined);
    const r = await submitOtp(ses, order, otp);
    if (r === 'verified' || r === 'queued') onClose();
    else setMsg(r === 'wrong' ? 'That code is not right. Check it with the customer.' : 'Could not check the code. Try again.');
  }

  return (
    <div className="fixed inset-0 z-[1100] flex items-end bg-black/60" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="otp-h"
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="mx-auto w-full max-w-md rounded-t-3xl border border-ink-600 bg-ink-800 p-5"
      >
        <h2 id="otp-h" className="font-display text-xl font-bold">
          Enter the customer's code
        </h2>
        <p className="mt-1 text-sm text-paper/70">Ask {order.customer_name} for their 4-digit code.</p>
        <label htmlFor="otp" className="sr-only">
          4-digit code
        </label>
        <input
          id="otp"
          ref={input}
          value={otp}
          onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={4}
          className="num mt-4 h-16 w-full rounded-2xl border-2 border-ink-600 bg-ink text-center text-3xl tracking-[0.5em]"
        />
        {msg && (
          <p role="alert" className="mt-2 text-sm font-semibold text-amber">
            {msg}
          </p>
        )}
        <div className="mt-4 flex gap-3">
          <button type="button" onClick={onClose} className="min-h-touch flex-1 rounded-2xl border-2 border-ink-600 font-semibold">
            Cancel
          </button>
          <button
            type="submit"
            disabled={otp.length !== 4 || busy}
            className="min-h-touch flex-1 rounded-2xl bg-teal font-bold text-ink disabled:opacity-40"
          >
            {busy ? 'Checking…' : 'Confirm code'}
          </button>
        </div>
      </form>
    </div>
  );
}
