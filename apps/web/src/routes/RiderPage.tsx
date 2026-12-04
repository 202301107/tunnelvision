import { hello } from '@tunnelvision/sdk';

export function RiderPage() {
  return (
    <section>
      <h1 className="text-xl font-semibold">Rider</h1>
      <p className="mt-2 text-slate-300">
        Delivery rider app. Predictive network-aware request scheduling lives here.
      </p>
      <p className="mt-4 text-xs text-slate-500">SDK: {hello()}</p>
    </section>
  );
}
