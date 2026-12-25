import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const mockGet = vi.fn();
const mockRun = vi.fn();

vi.mock('../db/client.js', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({ get: mockGet }),
      }),
    }),
    update: () => ({
      set: () => ({
        where: () => ({ run: mockRun }),
      }),
    }),
  },
}));

vi.mock('../db/schema.js', () => ({
  apiTokens: {
    tokenHash: 'token_hash',
    id: 'id',
  },
  users: {
    id: 'users.id',
    email: 'users.email',
  },
  sessions: {
    idHash: 'sessions.id_hash',
    userId: 'sessions.user_id',
  },
}));

/**
 * Phase A (D7): the header path now resolves the email to a `users` row and
 * attaches `users.id`. The unit tests below mock that lookup, so this is the
 * account the mocked `get()` returns.
 */
const resolvedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'alice@example.com',
  role: 'user' as const,
  disabled: false,
};

const originalEnv = { ...process.env };

function makeRequest(overrides: Partial<Request> = {}): Request {
  return {
    headers: {},
    method: 'GET',
    // Default to a private proxy peer so header-auth tests model the nginx hop.
    socket: { remoteAddress: '127.0.0.1' },
    ...overrides,
  } as unknown as Request;
}

function makeResponse() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };

  return res as Response & { statusCode: number; body: unknown };
}

function makeNext(): ReturnType<typeof vi.fn> & NextFunction {
  return vi.fn() as ReturnType<typeof vi.fn> & NextFunction;
}

describe('authMiddleware', () => {
  beforeEach(() => {
    process.env = { ...originalEnv };
    // This unit suite exercises the Authentik header path only; pin the mode so
    // it behaves the same when the whole suite runs under AUTH_MODE=local.
    process.env.AUTH_MODE = 'proxy';
    delete process.env.INTERNAL_PROXY_SECRET;
    delete process.env.DEV_USER_ID;
    process.env.NODE_ENV = 'production';
    mockGet.mockReset();
    mockRun.mockReset();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('rejects header auth in production when INTERNAL_PROXY_SECRET is missing', async () => {
    const { authMiddleware } = await import('./auth.js');
    const req = makeRequest({ headers: { 'x-authentik-email': 'alice@example.com' } });
    const res = makeResponse();
    const next = makeNext();

    authMiddleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Unauthorized' });
  });

  it('rejects header auth in production when X-Internal-Token does not match', async () => {
    const { authMiddleware } = await import('./auth.js');
    process.env.INTERNAL_PROXY_SECRET = 'expected-secret';

    const req = makeRequest({
      headers: {
        'x-authentik-email': 'alice@example.com',
        'x-internal-token': 'wrong-secret',
      },
    });
    const res = makeResponse();
    const next = makeNext();

    authMiddleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Unauthorized' });
  });

  it('accepts header auth in production when X-Internal-Token matches', async () => {
    const { authMiddleware } = await import('./auth.js');
    process.env.INTERNAL_PROXY_SECRET = 'expected-secret';
    mockGet.mockReturnValue(resolvedUser);

    const req = makeRequest({
      headers: {
        'x-authentik-email': 'alice@example.com',
        'x-internal-token': 'expected-secret',
      },
    });
    const res = makeResponse();
    const next = makeNext();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.userId).toBe(resolvedUser.id);
    expect(req.userEmail).toBe('alice@example.com');
    expect(req.authMethod).toBe('header');
    expect(res.statusCode).toBe(200);
  });

  it('rejects header auth in production when the peer is a public address', async () => {
    const { authMiddleware } = await import('./auth.js');
    process.env.INTERNAL_PROXY_SECRET = 'expected-secret';

    const req = makeRequest({
      headers: {
        'x-authentik-email': 'alice@example.com',
        'x-internal-token': 'expected-secret',
      },
      socket: { remoteAddress: '203.0.113.10' } as unknown as Request['socket'],
    });
    const res = makeResponse();
    const next = makeNext();

    authMiddleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Unauthorized' });
  });

  it('treats an IPv4-mapped loopback peer as trusted', async () => {
    const { authMiddleware } = await import('./auth.js');
    process.env.INTERNAL_PROXY_SECRET = 'expected-secret';
    mockGet.mockReturnValue(resolvedUser);

    const req = makeRequest({
      headers: {
        'x-authentik-email': 'alice@example.com',
        'x-internal-token': 'expected-secret',
      },
      socket: { remoteAddress: '::ffff:127.0.0.1' } as unknown as Request['socket'],
    });
    const res = makeResponse();
    const next = makeNext();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.userId).toBe(resolvedUser.id);
    expect(req.userEmail).toBe('alice@example.com');
  });

  it.each([
    ['a duplicated header (array)', ['alice@example.com', 'bob@example.com']],
    ['a comma-joined duplicate header', 'alice@example.com, bob@example.com'],
    ['an oversized value', `${'a'.repeat(321)}@example.com`],
    ['a value without a domain', 'alice'],
  ])('rejects header auth with %s without provisioning an account', async (_label, value) => {
    const { authMiddleware } = await import('./auth.js');
    process.env.INTERNAL_PROXY_SECRET = 'expected-secret';

    const req = makeRequest({
      headers: {
        'x-authentik-email': value as unknown as string,
        'x-internal-token': 'expected-secret',
      },
    });
    const res = makeResponse();
    const next = makeNext();

    authMiddleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Unauthorized' });
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('does not gate a header-authenticated administrator on local MFA enrolment (documented exemption)', async () => {
    const { requireAdmin, adminMfaEnrolmentRequired } = await import('./auth.js');

    expect(
      adminMfaEnrolmentRequired({ role: 'admin', mfaEnabled: false, authMethod: 'header' })
    ).toBe(false);
    expect(
      adminMfaEnrolmentRequired({ role: 'admin', mfaEnabled: false, authMethod: 'session' })
    ).toBe(true);

    const req = makeRequest({
      userRole: 'admin',
      authMethod: 'header',
      authUser: { mfaEnabled: false },
    } as unknown as Partial<Request>);
    const next = makeNext();

    requireAdmin(req, makeResponse(), next);

    expect(next).toHaveBeenCalledOnce();
  });

  it('lets a header-authenticated request through requireFreshSession (documented exemption)', async () => {
    const { requireFreshSession } = await import('./auth.js');
    const req = makeRequest({ authMethod: 'header' } as Partial<Request>);
    const next = makeNext();

    requireFreshSession(req, makeResponse(), next);

    expect(next).toHaveBeenCalledOnce();
  });

  it('keeps DEV_USER_ID fallback available outside production', async () => {
    const { authMiddleware } = await import('./auth.js');
    process.env.NODE_ENV = 'development';
    process.env.DEV_USER_ID = 'dev@example.com';
    mockGet.mockReturnValue({ ...resolvedUser, email: 'dev@example.com' });

    const req = makeRequest();
    const res = makeResponse();
    const next = makeNext();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.userId).toBe(resolvedUser.id);
    expect(req.userEmail).toBe('dev@example.com');
    expect(req.authMethod).toBe('header');
  });

  it('does not fall through to header auth when a bearer token is invalid', async () => {
    const { authMiddleware } = await import('./auth.js');
    process.env.INTERNAL_PROXY_SECRET = 'expected-secret';
    mockGet.mockReturnValue(undefined);

    const req = makeRequest({
      headers: {
        authorization: 'Bearer invalid-token',
        'x-authentik-email': 'alice@example.com',
        'x-internal-token': 'expected-secret',
      },
    });
    const res = makeResponse();
    const next = makeNext();

    authMiddleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Unauthorized' });
  });

  it('rejects expired bearer tokens', async () => {
    const { authMiddleware } = await import('./auth.js');
    mockGet.mockReturnValue({
      id: 1,
      userId: 'alice@example.com',
      expiresAt: '2026-05-12T12:00:00.000Z',
    });

    const req = makeRequest({
      headers: {
        authorization: 'Bearer expired-token',
      },
    });
    const res = makeResponse();
    const next = makeNext();

    authMiddleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Unauthorized' });
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('allows requireHeaderAuth only for browser-authenticated requests', async () => {
    const { requireHeaderAuth } = await import('./auth.js');
    const headerReq = makeRequest({ authMethod: 'header' as const });
    const tokenReq = makeRequest({ authMethod: 'token' as const });
    const next = makeNext();

    requireHeaderAuth(headerReq, makeResponse(), next);
    expect(next).toHaveBeenCalledOnce();

    const res = makeResponse();
    requireHeaderAuth(tokenReq, res, makeNext());
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'Token management requires interactive (browser) authentication' });
  });
});
