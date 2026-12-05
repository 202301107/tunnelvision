import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StatePill } from './StatePill';
import { groupViews, PlanList } from './PlanList';
import { headline } from './ForecastStrip';

describe('components', () => {
  it('shows the state in words', () => {
    for (const s of ['NORMAL', 'PREPARE', 'DARK', 'RECOVER'] as const) {
      expect(renderToString(<StatePill state={s} />)).toContain(s);
    }
  });
  it('headline counts down with the zone name', () => {
    const f = { etaDarkSec: 13.4, zoneLabel: 'Basement P2', reasons: [] } as never;
    expect(headline('PREPARE', f).main).toBe('Dark in 14s · Basement P2');
    expect(headline('NORMAL', { etaDarkSec: null, reasons: [] } as never).main).toBe('Signal steady');
  });
  it('plan list uses words, not just icons', () => {
    const groups = [
      { id: 'a', label: 'Next order', short: 'n', ids: ['x'] },
      { id: 'b', label: 'Map', short: 'm', ids: ['y'] },
      { id: 'c', label: 'Zones', short: 'z', ids: ['z'] },
    ];
    const views = groupViews(groups, { chosen: [{ id: 'y' }] } as never, ['x']);
    expect(views.map((v) => v.status)).toEqual(['done', 'queued', 'deferred']);
    const html = renderToString(<PlanList views={views} />);
    expect(html).toContain('Prefetched');
    expect(html).toContain('Queued');
    expect(html).toContain('Deferred');
  });
});
