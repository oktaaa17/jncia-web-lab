import { describe, expect, it } from 'vitest';

describe('scaffold smoke test', () => {
  it('runs Vitest in node environment', () => {
    expect(1 + 1).toBe(2);
  });
});
