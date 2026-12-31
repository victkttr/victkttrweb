import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import firebaseAppletConfig from '../firebase-applet-config.json' with { type: 'json' };

const KV_PREFIX = 'victkttr:';

export function isVercelRuntime(): boolean {
  return process.env['VERCEL'] === '1' || Boolean(process.env['VERCEL_ENV']);
}

export function getWritableDataDir(): string {
  const override = process.env['VICTKTTR_DATA_DIR']?.trim();
  if (override) {
    return path.resolve(override);
  }
  if (isVercelRuntime()) {
    return path.join(os.tmpdir(), 'victkttr-data');
  }
  return path.resolve(process.cwd(), 'data');
}

export function getBundledReadOnlyDataDir(): string {
  return path.resolve(process.cwd(), 'data');
}

function getKvConfig(): { url: string; token: string } | null {
  const url = (
    process.env['KV_REST_API_URL'] ||
    process.env['UPSTASH_REDIS_REST_URL'] ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const token = (
    process.env['KV_REST_API_TOKEN'] ||
    process.env['UPSTASH_REDIS_REST_TOKEN'] ||
    ''
  ).trim();
  if (!url || !token) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return { url, token };
}

export function isExternalKvConfigured(): boolean {
  return getKvConfig() !== null;
}

async function kvCommand(args: string[]): Promise<unknown> {
  const kv = getKvConfig();
  if (!kv) return null;
  const res = await fetch(kv.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${kv.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`KV store HTTP ${res.status}`);
  }
  const data = (await res.json().catch(() => ({}))) as { result?: unknown };
  return data.result ?? null;
}

function resolveSafeFilePath(dir: string, fileName: string): string | null {
  if (!/^[a-zA-Z0-9._-]{1,120}$/.test(fileName) || fileName.includes('..')) {
    return null;
  }
  const resolved = path.resolve(dir, fileName);
  if (!resolved.startsWith(dir + path.sep)) {
    return null;
  }
  return resolved;
}

function ensureDirSafe(dir: string): boolean {
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads a persisted text payload by logical file name (e.g. `pinterest-connection.enc`).
 * Priority:
 * 1. External Vercel KV / Upstash Redis (durable across all serverless invocations)
 * 2. Writable runtime directory (`data/` locally, `/tmp/victkttr-data` on Vercel)
 * 3. Bundled read-only `data/` fallback on Vercel (if present)
 */
export async function readStoreText(fileName: string): Promise<string | null> {
  const kv = getKvConfig();
  if (kv) {
    try {
      const result = await kvCommand(['GET', `${KV_PREFIX}${fileName}`]);
      if (typeof result === 'string' && result.length > 0) {
        return result;
      }
    } catch {
      // Fall through to local/tmp fallback
    }
  }

  const writableDir = getWritableDataDir();
  const writablePath = resolveSafeFilePath(writableDir, fileName);
  if (writablePath && fs.existsSync(writablePath)) {
    try {
      return fs.readFileSync(writablePath, 'utf8');
    } catch {
      // Ignore read errors
    }
  }

  // Fallback to read-only bundled data/ on Vercel when no override is active
  if (isVercelRuntime() && !process.env['VICTKTTR_DATA_DIR']) {
    const bundledDir = getBundledReadOnlyDataDir();
    const bundledPath = resolveSafeFilePath(bundledDir, fileName);
    if (bundledPath && fs.existsSync(bundledPath)) {
      try {
        return fs.readFileSync(bundledPath, 'utf8');
      } catch {
        // Ignore read errors
      }
    }
  }

  return null;
}

/**
 * Writes a text payload durably to external KV (when configured) and/or writable local/tmp disk.
 * Never throws EROFS on Vercel's read-only deployment filesystem.
 */
export async function writeStoreText(fileName: string, content: string): Promise<void> {
  const kv = getKvConfig();
  if (kv) {
    try {
      await kvCommand(['SET', `${KV_PREFIX}${fileName}`, content]);
    } catch (err) {
      console.error(`KV write failed for ${fileName}:`, err);
    }
  }

  const writableDir = getWritableDataDir();
  const writablePath = resolveSafeFilePath(writableDir, fileName);
  if (!writablePath) return;

  if (ensureDirSafe(writableDir)) {
    try {
      fs.writeFileSync(writablePath, content, { encoding: 'utf8', mode: 0o600 });
    } catch (err) {
      if (!kv) {
        console.error(`Disk write failed for ${fileName}:`, err);
      }
    }
  }
}

/**
 * Deletes a persisted key from external KV and local/tmp disk.
 */
export async function deleteStoreText(fileName: string): Promise<void> {
  const kv = getKvConfig();
  if (kv) {
    try {
      await kvCommand(['DEL', `${KV_PREFIX}${fileName}`]);
    } catch {
      // Non-fatal
    }
  }

  const writableDir = getWritableDataDir();
  const writablePath = resolveSafeFilePath(writableDir, fileName);
  if (writablePath && fs.existsSync(writablePath)) {
    try {
      fs.unlinkSync(writablePath);
    } catch {
      // Non-fatal
    }
  }
}

/**
 * Reads a public-readable Firestore document (`site_listening/main`) via Firestore's
 * official REST API without requiring service-account IAM credentials.
 */
export async function readPublicFirestoreJsonField(
  collectionId: string,
  documentId: string,
  fieldName: string
): Promise<string | null> {
  const projectId =
    process.env['FIREBASE_PROJECT_ID']?.trim() || firebaseAppletConfig.projectId || '';
  const databaseId =
    process.env['FIREBASE_DATABASE_ID']?.trim() ||
    firebaseAppletConfig.firestoreDatabaseId ||
    '(default)';

  if (!projectId) return null;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(collectionId) || !/^[a-zA-Z0-9_-]{1,64}$/.test(documentId)) {
    return null;
  }

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(
    collectionId
  )}/${encodeURIComponent(documentId)}`;

  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      fields?: Record<string, { stringValue?: string }>;
    } | null;
    const value = data?.fields?.[fieldName]?.stringValue;
    return typeof value === 'string' && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}
