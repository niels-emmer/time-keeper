import { describe, expect, it } from 'vitest';
import { parseId } from './parseId.js';

describe('parseId', () => {
  it('accepts positive integers', () => {
    expect(parseId('1')).toBe(1);
    expect(parseId('42')).toBe(42);
  });

  it.each(['1abc', '0', '-1', '1.5', '', ' 1', '1 '])(
    'rejects %j instead of coercing it',
    (raw) => {
      expect(() => parseId(raw)).toThrowError('Invalid id');
    }
  );
});
