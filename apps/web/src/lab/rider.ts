import type { Clock } from '@tunnelvision/sdk';
import { loadQueue, markDelivered, nextOrder, submitOtp, submitProof } from '../state/actions';
import type { Order, Session } from '../state/store';
import type { LabOrder } from './labApi';
import { viewMap } from './mapView';
import { BlockedError, type Rider, type StepId } from './scenario';

/**
 * The scripted rider for one side: each step calls the same app functions the buttons call
 * (loadQueue, submitOtp, submitProof, markDelivered, nextOrder), so both sides do exactly what the
 * real Rider app would on the same taps.
 */
export function createLabRider(ses: Session, clock: Clock, orders: readonly LabOrder[], photo: File): Rider {
  const otps = new Map(orders.map((o) => [o.id, o.otp]));
  const tilesOnScreen = new Map<string, Set<string>>();
  let advanced = false;

  const current = (): Order => {
    const order = ses.store.getState().current;
    if (!order) throw new Error('No order on screen');
    return order;
  };
  const tiles = (id: string): Set<string> => {
    let set = tilesOnScreen.get(id);
    if (!set) tilesOnScreen.set(id, (set = new Set()));
    return set;
  };

  const steps: Record<StepId, () => Promise<void>> = {
    async open() {
      await loadQueue(ses);
      ses.store.setState({ ready: true });
    },
    async map() {
      const order = current();
      await viewMap(ses, order, tiles(order.id));
    },
    async otp() {
      const order = current();
      const result = await submitOtp(ses, order, otps.get(order.id) ?? '');
      if (result === 'wrong' || result === 'error') throw new Error(`The OTP was not accepted (${result})`);
    },
    async photo() {
      await submitProof(ses, current(), photo);
    },
    async deliver() {
      const order = current();
      const p = ses.store.getState().progress[order.id];
      if (!p?.otp || !p.proof) throw new BlockedError('Needs the OTP and the photo first');
      await markDelivered(ses, order);
    },
    async next() {
      // A retry after the order changed must not skip a second order: only the map is left to do.
      if (!advanced) {
        await nextOrder(ses);
        advanced = true;
      }
      const order = current();
      await viewMap(ses, order, tiles(order.id));
    },
  };

  return {
    now: () => clock.now(),
    sleep: (sec) => clock.sleep(sec * 1000),
    do: (step) => steps[step](),
  };
}
