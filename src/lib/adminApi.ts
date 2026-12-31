import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, FIREBASE_STORAGE_BUCKET, storage } from './firebase';

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/avif': '.avif',
};

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Autenticação administrativa necessária.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

function generateUploadUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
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

export function extractFirebaseStorageObjectPath(imageUrl: string): string | null {
  if (!FIREBASE_STORAGE_BUCKET || !imageUrl) return null;
  try {
    const parsed = new URL(imageUrl);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname === 'firebasestorage.googleapis.com') {
      const prefixRaw = `/v0/b/${FIREBASE_STORAGE_BUCKET}/o/`;
      const prefixEncoded = `/v0/b/${encodeURIComponent(FIREBASE_STORAGE_BUCKET)}/o/`;
      let encodedPath = '';
      if (parsed.pathname.startsWith(prefixRaw)) {
        encodedPath = parsed.pathname.slice(prefixRaw.length);
      } else if (parsed.pathname.startsWith(prefixEncoded)) {
        encodedPath = parsed.pathname.slice(prefixEncoded.length);
      } else {
        return null;
      }
      const decoded = decodeURIComponent(encodedPath);
      return /^uploads\/[a-f0-9-]{36}\.(jpg|png|webp|avif)$/i.test(decoded) ? decoded : null;
    }
    return null;
  } catch {
    return null;
  }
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

/**
 * Uploads an image directly to Firebase Storage (`uploads/<uuid>.<ext>`) for durable
 * serverless hosting on Vercel (supports up to 15 MB). Automatically falls back to
 * `/api/admin/upload` only in local development if Firebase Storage has not been
 * activated in the Firebase Console yet.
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

  const ext = ALLOWED_MIME_TO_EXT[mimeType];
  const fileName = `${generateUploadUuid()}${ext}`;

  // Primary persistent path: Firebase Storage
  if (FIREBASE_STORAGE_BUCKET) {
    try {
      const storageRef = ref(storage, `uploads/${fileName}`);
      await uploadBytes(storageRef, file, {
        contentType: mimeType,
        cacheControl: 'public, max-age=31536000, immutable',
      });
      const downloadUrl = await getDownloadURL(storageRef);
      return {
        imageUrl: downloadUrl,
        fileName,
        mimeType,
        sizeBytes: file.size,
      };
    } catch (storageErr) {
      // Fallback to local server upload in non-Vercel dev environments if Storage is not yet enabled
      const headers = await getBearerHeader();
      const formData = new FormData();
      formData.append('photo', file);

      const res = await fetch('/api/admin/upload', {
        method: 'POST',
        headers,
        body: formData,
        credentials: 'include',
      }).catch(() => null);

      if (res && res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          imageUrl?: string;
          fileName?: string;
          mimeType?: string;
          sizeBytes?: number;
        };
        if (data.imageUrl && data.fileName) {
          return {
            imageUrl: data.imageUrl,
            fileName: data.fileName,
            mimeType: data.mimeType || mimeType,
            sizeBytes: data.sizeBytes || file.size,
          };
        }
      }

      const rawCode =
        typeof storageErr === 'object' && storageErr !== null && 'code' in storageErr
          ? String((storageErr as { code?: unknown }).code || '')
          : '';
      if (rawCode === 'storage/unauthorized') {
        throw new Error(
          'Permissão negada no Firebase Storage. Publique o arquivo storage.rules no Firebase Console.'
        );
      }
      throw new Error(
        'Não foi possível enviar a imagem para o Firebase Storage. Verifique se o Firebase Storage está ativado e com as regras publicadas no Firebase Console.'
      );
    }
  }

  // Fallback when no storageBucket is configured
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

  if (!res.ok || !data.imageUrl || !data.fileName) {
    throw new Error(data.error || 'Falha ao enviar imagem.');
  }

  return {
    imageUrl: data.imageUrl,
    fileName: data.fileName,
    mimeType: data.mimeType || mimeType,
    sizeBytes: data.sizeBytes || file.size,
  };
}

/**
 * Deletes an uploaded image from Firebase Storage and/or legacy `/api/uploads/:filename`.
 */
export async function adminDeleteUploadedImage(imageUrl: string): Promise<void> {
  const storagePath = extractFirebaseStorageObjectPath(imageUrl);
  if (storagePath) {
    await deleteObject(ref(storage, storagePath)).catch(() => {});
    return;
  }

  const fileMatch = imageUrl.match(/^\/api\/uploads\/([a-f0-9-]{36}\.(jpg|png|webp|avif))$/i);
  if (fileMatch) {
    const fileName = fileMatch[1];
    await Promise.all([
      adminFetchJson(`/api/admin/upload/${encodeURIComponent(fileName)}`, {
        method: 'DELETE',
      }).catch(() => {}),
      deleteObject(ref(storage, `uploads/${fileName}`)).catch(() => {}),
    ]);
  }
}
