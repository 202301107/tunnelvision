import { describe, expect, it } from 'vitest';
import { countdownSec, formatBytes, formatKbps, waitingLabel } from './format';
import { distanceM, parentTile, pointToTile, tileGrid, tileUrl } from './geo';
import { buildDemoTrace } from './demoTrace';

describe('format', () => {
  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(412 * 1024)).toBe('412 KB');
    expect(formatBytes(3.1 * 1024 * 1024)).toBe('3.1 MB');
  });
  it('formats kbps and labels', () => {
    expect(formatKbps(1500)).toBe('1.5 Mbps');
    expect(waitingLabel(1)).toBe('1 action waiting to sync');
    expect(waitingLabel(2)).toBe('2 actions waiting to sync');
    expect(countdownSec(13.2)).toBe(14);
    expect(countdownSec(0)).toBe(0);
  });
});

describe('geo', () => {
  it('maps a point to the known OSM tile', () => {
    expect(pointToTile({ lat: 0, lng: 0 }, 1)).toEqual({ z: 1, x: 1, y: 1 });
    expect(tileUrl({ z: 3, x: 4, y: 5 })).toBe('https://tile.openstreetmap.org/3/4/5.png');
  });
  it('builds a 3x3 grid and parent quadrants', () => {
    expect(tileGrid({ lat: 12.93, lng: 77.62 }, 15, 1)).toHaveLength(9);
    expect(parentTile({ z: 16, x: 5, y: 6 })).toEqual({ z: 15, x: 2, y: 3, qx: 1, qy: 0 });
  });
  it('measures distance', () => {
    const d = distanceM({ lat: 0, lng: 0 }, { lat: 0, lng: 0.001 });
    expect(d).toBeGreaterThan(110);
    expect(d).toBeLessThan(112);
  });
});

describe('demo trace', () => {
  it('has outage samples and recovers', () => {
    const t = buildDemoTrace();
    const dead = t.map((s) => s.downKbps === 0);
    expect(dead.some(Boolean)).toBe(true);
    expect(t[0]!.downKbps).toBeGreaterThan(0);
    expect(dead[dead.length - 1]).toBe(false);
  });
});
