import { createError } from '../middleware/errorHandler.js';

/**
 * Parse a positive integer route parameter, rejecting `parseInt` coercion
 * surprises such as `1abc`, `1.5`, `0` and `-1`.
 */
export function parseId(raw: string): number {
  if (!/^\d+$/.test(raw)) {
    throw createError('Invalid id', 400);
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw createError('Invalid id', 400);
  }
  return id;
}
