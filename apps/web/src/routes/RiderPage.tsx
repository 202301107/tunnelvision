import { useEffect } from 'react';
import { DevPanel } from '../components/DevPanel';
import { RiderView } from '../components/RiderView';
import { boot } from '../state/actions';
import { useSession } from '../state/store';

export function RiderPage() {
  const ses = useSession();

  useEffect(() => {
    void boot(ses, 'live');
  }, [ses]);

  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 pb-28">
      <h1 className="sr-only">Rider</h1>
      <RiderView />
      <DevPanel />
    </div>
  );
}
