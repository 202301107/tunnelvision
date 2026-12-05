import { ForecastStrip } from './ForecastStrip';
import { FuelGauge } from './FuelGauge';
import { OrderCard } from './OrderCard';
import { OutboxBadge } from './OutboxBadge';
import { ReactiveStrip } from './ReactiveStrip';
import { Toasts } from './Toasts';
import { useRider, useSession } from '../state/store';

/**
 * The Rider app's screen, for whichever session is provided by SessionContext. `/` uses it as the
 * page body; the Lab renders one per side. A reactive session shows no forecast or fuel gauge,
 * because the baseline has none to show.
 */
export function RiderView({ contained = false }: { contained?: boolean }) {
  const ses = useSession();
  const gpsError = useRider((s) => s.gpsError);
  const predictive = ses.sdkMode === 'predictive';

  return (
    <div className="flex flex-col gap-4">
      <div className={`${contained ? '' : 'sticky top-0 z-[900] -mx-4 bg-ink/95 px-4 pb-2 pt-1 backdrop-blur'} flex flex-col gap-2`}>
        {predictive ? <ForecastStrip /> : <ReactiveStrip />}
        <OutboxBadge />
      </div>
      {gpsError && <p className="text-sm text-amber">{gpsError}</p>}
      {predictive && <FuelGauge />}
      <OrderCard />
      <Toasts contained={contained} />
    </div>
  );
}
