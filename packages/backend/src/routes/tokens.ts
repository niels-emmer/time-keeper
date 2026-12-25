import { Router } from 'express';
import { randomBytes, createHash } from 'crypto';
import { eq, and } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { apiTokens } from '../db/schema.js';
import { createTokenExpiryTimestamp } from '../lib/apiTokenExpiry.js';
import { requireTokenManagementAuth } from '../middleware/auth.js';

export const tokensRouter = Router();

// Token management is interactive only (Q9 / I-009):
//   * a Bearer token cannot create, list, or revoke tokens — prevents a
//     compromised machine credential from minting more;
//   * a session is accepted in local/hybrid mode, but only with a credential
//     check in the last five minutes (Q17);
//   * the Authentik header remains the interactive path in proxy mode.
tokensRouter.use(requireTokenManagementAuth);

const createSchema = z.object({
  label: z.string().min(1).max(64).trim(),
});

/** List all tokens for the current user. Never exposes the token hash. */
tokensRouter.get('/', (req, res) => {
  const rows = db
    .select({
      id: apiTokens.id,
      label: apiTokens.label,
      createdAt: apiTokens.createdAt,
      lastUsedAt: apiTokens.lastUsedAt,
      expiresAt: apiTokens.expiresAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, req.userId))
    .all();

  res.json(rows);
});

/**
 * Create a new token.
 * The raw token is returned ONCE in the response and is never stored.
 * Only the SHA-256 hash is stored in the database.
 * Tokens expire one year after creation.
 */
tokensRouter.post('/', (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', issues: parsed.error.issues });
    return;
  }

  const rawToken = randomBytes(32).toString('base64url'); // 256-bit, URL-safe, ~43 chars
  const tokenHash = createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = createTokenExpiryTimestamp();

  const [row] = db
    .insert(apiTokens)
    .values({
      userId: req.userId,
      tokenHash,
      label: parsed.data.label,
      expiresAt,
    })
    .returning({
      id: apiTokens.id,
      label: apiTokens.label,
      createdAt: apiTokens.createdAt,
      expiresAt: apiTokens.expiresAt,
    })
    .all();

  // token is returned ONCE — not stored, not retrievable again
  res.status(201).json({ ...row, token: rawToken });
});

/** Revoke (delete) a token. Only the owner can revoke their own tokens. */
tokensRouter.delete('/:id', (req, res) => {
  if (!/^\d+$/.test(req.params.id)) {
    res.status(400).json({ error: 'Invalid token id' });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid token id' });
    return;
  }

  const result = db
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, req.userId)))
    .run();

  if (result.changes === 0) {
    res.status(404).json({ error: 'Token not found' });
    return;
  }

  res.status(204).end();
});
