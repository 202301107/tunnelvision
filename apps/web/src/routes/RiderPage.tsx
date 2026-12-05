import { useEffect } from 'react';
import { DevPanel } from '../components/DevPanel';
import { ForecastStrip } from '../components/ForecastStrip';
import { FuelGauge } from '../components/FuelGauge';
import { OrderCard } from '../components/OrderCard';
import { OutboxBadge } from '../components/OutboxBadge';
import { Toasts } from '../components/Toasts';
import { boot } from '../state/actions';
import { useRider } from '../state/store';

export function RiderPage() {
  const gpsError = useRider((s) => s.gpsError);

  useEffect(() => {
    void boot('live');
  }, []);

  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 pb-28">
      <h1 className="sr-only">Rider</h1>
      <div className="sticky top-0 z-[900] -mx-4 flex flex-col gap-2 bg-ink/95 px-4 pb-2 pt-1 backdrop-blur">
        <ForecastStrip />
        <OutboxBadge />
      </div>
      {gpsError && <p className="text-sm text-amber">{gpsError}</p>}
      <FuelGauge />
      <OrderCard />
      <DevPanel />
      <Toasts />
    </div>
  );
}
