import { put as vercelBlobClientPut } from '@vercel/blob/client';
import { auth } from './firebase';

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const DIRECT_BACKEND_UPLOAD_LIMIT_BYTES = 4 * 1024 * 1024;

const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/avif': '.avif',
};

const VERCEL_BLOB_HOST_PATTERN = /^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/i;
const VERCEL_BLOB_UPLOAD_PATH_PATTERN = /^\/uploads\/[a-z0-9._-]+\.(jpg|jpeg|png|webp|avif)$/i;
const LEGACY_LOCAL_UPLOAD_PATTERN = /^\/api\/uploads\/([a-f0-9-]{36}\.(jpg|png|webp|avif))$/i;

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Autenticação administrativa necessária.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

function resolveMimeType(file: File): string {
  if (ALLOWED_MIME_TO_EXT[file.type]) {
    return file.type;
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return '';
}

export function isVercelBlobUploadUrl(imageUrl: string): boolean {
  if (!imageUrl) return false;
  try {
    const parsed = new URL(imageUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    return (
      VERCEL_BLOB_HOST_PATTERN.test(parsed.hostname) &&
      VERCEL_BLOB_UPLOAD_PATH_PATTERN.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function isLegacyLocalUploadUrl(imageUrl: string): boolean {
  return LEGACY_LOCAL_UPLOAD_PATTERN.test((imageUrl || '').trim());
}

export async function adminFetchJson<T>(
  url: string,
  options: { method?: string; body?: unknown } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(await getBearerHeader()),
  };

  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body,
    credentials: 'include',
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Erro HTTP ${res.status}`);
  }
  return data;
}

async function uploadViaBackendMultipart(
  file: File,
  fallbackMimeType: string
): Promise<{
  imageUrl: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}> {
  const headers = await getBearerHeader();
  const formData = new FormData();
  formData.append('photo', file);

  const res = await fetch('/api/admin/upload', {
    method: 'POST',
    headers,
    body: formData,
    credentials: 'include',
  });

  const data = (await res.json().catch(() => ({}))) as {
    imageUrl?: string;
    fileName?: string;
    mimeType?: string;
    sizeBytes?: number;
    error?: string;
  };

  if (res.status === 413) {
    throw new Error('A imagem excede o limite permitido pela requisição.');
  }

  if (!res.ok || !data.imageUrl || !data.fileName) {
    throw new Error(data.error || `Falha ao enviar imagem (HTTP ${res.status}).`);
  }

  return {
    imageUrl: data.imageUrl,
    fileName: data.fileName,
    mimeType: data.mimeType || fallbackMimeType,
    sizeBytes: data.sizeBytes || file.size,
  };
}

/**
 * Uploads an image to Vercel Blob via protected backend routes:
 * - Files up to 4 MB: direct multipart POST to `/api/admin/upload` (server verifies
 *   admin auth + file magic bytes and writes via `BLOB_READ_WRITE_TOKEN`).
 * - Files between 4 MB and 15 MB: requests a short-lived, single-file scoped token
 *   from `/api/admin/blob/client-token` and uploads directly to Vercel Blob to avoid
 *   Vercel's 4.5 MB Serverless Function payload limit (`BLOB_READ_WRITE_TOKEN` stays on server).
 */
export async function adminUploadImage(file: File): Promise<{
  imageUrl: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}> {
  if (!auth.currentUser) {
    throw new Error('Autenticação administrativa necessária.');
  }

  const mimeType = resolveMimeType(file);
  if (!mimeType || !ALLOWED_MIME_TO_EXT[mimeType]) {
    throw new Error('Formato não suportado. Envie imagens JPG, PNG, WebP ou AVIF válidas.');
  }
  if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
    throw new Error('A imagem deve ter no máximo 15 MB.');
  }

  // Large files (> 4 MB) use a server-authorized short-lived client token so they never hit
  // Vercel's 4.5 MB serverless request payload ceiling while keeping BLOB_READ_WRITE_TOKEN private.
  if (file.size > DIRECT_BACKEND_UPLOAD_LIMIT_BYTES) {
    const headers: Record<string, string> = {
      ...(await getBearerHeader()),
      'Content-Type': 'application/json',
    };

    const tokenRes = await fetch('/api/admin/blob/client-token', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        contentType: mimeType,
        sizeBytes: file.size,
      }),
      credentials: 'include',
    });

    const tokenData = (await tokenRes.json().catch(() => ({}))) as {
      clientToken?: string;
      pathname?: string;
      fileName?: string;
      contentType?: string;
      code?: string;
      error?: string;
    };

    if (tokenRes.ok && tokenData.clientToken && tokenData.pathname && tokenData.fileName) {
      const blob = await vercelBlobClientPut(tokenData.pathname, file, {
        access: 'public',
        token: tokenData.clientToken,
        contentType: tokenData.contentType || mimeType,
        multipart: file.size > 5 * 1024 * 1024,
      });

      return {
        imageUrl: blob.url,
        fileName: tokenData.fileName,
        mimeType: tokenData.contentType || mimeType,
        sizeBytes: file.size,
      };
    }

    // Outside Vercel (local dev / Cloud Run without BLOB_READ_WRITE_TOKEN), allow local fallback
    if (tokenRes.status === 503 && tokenData.code === 'BLOB_NOT_CONFIGURED') {
      return uploadViaBackendMultipart(file, mimeType);
    }

    throw new Error(tokenData.error || `Falha ao autorizar envio da imagem (HTTP ${tokenRes.status}).`);
  }

  // Standard path (<= 4 MB): direct multipart POST to protected backend -> Vercel Blob
  return uploadViaBackendMultipart(file, mimeType);
}

/**
 * Origin-aware deletion: removes ONLY files hosted on Vercel Blob (`/uploads/...`) or
 * legacy `/api/uploads/<uuid>.<ext>`. Safely ignores Pinterest or other external URLs.
 */
export async function adminDeleteUploadedImage(imageUrl: string): Promise<void> {
  const trimmed = (imageUrl || '').trim();
  if (!trimmed) return;

  if (!isVercelBlobUploadUrl(trimmed) && !isLegacyLocalUploadUrl(trimmed)) {
    return;
  }

  await adminFetchJson(`/api/admin/upload?url=${encodeURIComponent(trimmed)}`, {
    method: 'DELETE',
  }).catch(() => {});
}
