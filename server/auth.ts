import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const FIREBASE_JWKS_URL = new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
);
const JWKS = createRemoteJWKSet(FIREBASE_JWKS_URL);

function loadFirebaseProjectId(): string {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return parsed.projectId ?? '';
  } catch {
    return '';
  }
}

export const FIREBASE_PROJECT_ID = loadFirebaseProjectId();
const PRIMARY_OWNER_EMAIL = 'victorhugo.jesusbraga01@gmail.com';
const configuredAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
export const ADMIN_EMAIL = configuredAdminEmail || PRIMARY_OWNER_EMAIL;
const ALLOWED_ADMIN_EMAILS = new Set(
  [PRIMARY_OWNER_EMAIL, configuredAdminEmail].filter(Boolean)
);

export interface VerifiedAdminUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface AuthenticatedRequest extends Request {
  adminUser?: VerifiedAdminUser;
}

/**
 * Verifies a Firebase ID Token cryptographically against Google's official JWKS keys,
 * enforcing issuer, audience, verified email, and strict single-owner admin authorization.
 */
export async function verifyAdminIdToken(idToken: string): Promise<VerifiedAdminUser | null> {
  if (!idToken || !FIREBASE_PROJECT_ID) return null;
  try {
    const { payload } = await jwtVerify(idToken, JWKS, {
      issuer: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
      audience: FIREBASE_PROJECT_ID,
      algorithms: ['RS256'],
    });

    const uid = typeof payload.sub === 'string' ? payload.sub : '';
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const emailVerified = payload.email_verified === true;

    if (!uid || !email || !emailVerified) return null;
    if (!ALLOWED_ADMIN_EMAILS.has(email)) return null;

    return { uid, email, emailVerified };
  } catch {
    return null;
  }
}

/**
 * Express middleware protecting all /api/admin/* endpoints.
 * Rejects unauthenticated or non-owner requests with HTTP 401/403.
 */
export async function requireAdminAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Autenticação administrativa obrigatória.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const verified = await verifyAdminIdToken(token);
  if (!verified) {
    res.status(403).json({ error: 'Acesso negado. Conta sem permissão administrativa.' });
    return;
  }

  req.adminUser = verified;
  next();
}
