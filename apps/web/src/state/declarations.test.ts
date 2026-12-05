import { describe, expect, it } from 'vitest';
import { buildDeclarations } from './declarations';
import type { Order } from './store';

const o = (id: string, lat: number): Order => ({ id, status: 'assigned', customer_name: 'A', address: 'B', lat, lng: 77.62, items: [] });

describe('buildDeclarations', () => {
  it('declares order details as critical and tiles as before-drop', () => {
    const { items, groups } = buildDeclarations(o('a', 12.93), o('b', 12.94));
    expect(items.some((i) => i.deadline === 'critical')).toBe(true);
    expect(items.some((i) => i.deadline === 'before-drop')).toBe(true);
    expect(items.some((i) => i.deadline === 'whenever')).toBe(true);
    expect(groups.length).toBeGreaterThan(0);
    const ids = new Set(items.map((i) => i.id));
    expect(ids.size).toBe(items.length);
  });
});
