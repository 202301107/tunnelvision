import { describe, it, expect } from 'vitest';
import { hello, SDK_VERSION } from './index.js';

describe('sdk entrypoint', () => {
  it('reports its version', () => {
    expect(hello()).toContain(SDK_VERSION);
  });
});
