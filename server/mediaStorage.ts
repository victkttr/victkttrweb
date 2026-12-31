import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Response } from 'express';
import { del as vercelBlobDel, put as vercelBlobPut } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import firebaseAppletConfig from '../firebase-applet-config.json' with { type: 'json' };
import { getWritableDataDir, isVercelRuntime } from './serverStore.js';

export const MAX_UPLOAD_IMAGE_BYTES = 15 * 1024 * 1024;
export const VERCEL_SERVER_UPLOAD_THRESHOLD_BYTES = 4 * 1024 * 1024;

export const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/avif': '.avif',
};

export const ALLOWED_IMAGE_MIME_TYPES = Object.keys(ALLOWED_IMAGE_MIME_TO_EXT);

const MAX_AI_IMAGE_BYTES = 10 * 1024 * 1024;
const UPLOAD_FILENAME_PATTERN = /^[a-f0-9-]{36}\.(jpg|png|webp|avif)$/i;
const VERCEL_BLOB_HOST_PATTERN = /^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/i;
const VERCEL_BLOB_UPLOAD_PATH_PATTERN = /^\/uploads\/[a-z0-9._-]+\.(jpg|jpeg|png|webp|avif)$/i;

export type MediaUrlOrigin =
  | 'vercel_blob'
  | 'legacy_local'
  | 'firebase_storage'
  | 'external';

export interface UploadedImageResult {
  imageUrl: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: 'vercel_blob' | 'local_dev';
}

export interface BlobClientUploadTokenResult {
  clientToken: string;
  pathname: string;
  fileName: string;
  contentType: string;
  maxBytes: number;
}

export function getBlobReadWriteToken(): string {
  return (process.env['BLOB_READ_WRITE_TOKEN'] || '').trim();
}

export function isBlobStorageConfigured(): boolean {
  return getBlobReadWriteToken().length > 0;
}

export function getFirebaseStorageBucket(): string {
  const raw =
    process.env['FIREBASE_STORAGE_BUCKET']?.trim() ||
    firebaseAppletConfig.storageBucket ||
    '';
  return raw.replace(/^gs:\/\//i, '').replace(/\/+$/, '');
}

export function getLegacyUploadsDir(): string {
  return path.resolve(process.cwd(), 'data', 'uploads');
}

export function getWritableUploadsDir(): string {
  return path.resolve(getWritableDataDir(), 'uploads');
}

export function isValidUploadFileName(rawName: string): boolean {
  return UPLOAD_FILENAME_PATTERN.test(rawName);
}

export function detectImageSignature(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  // AVIF: ....ftypavif / ftypavis
  if (
    buffer.subarray(4, 8).toString('ascii') === 'ftyp' &&
    buffer.subarray(8, 12).toString('ascii').startsWith('avi')
  ) {
    return 'image/avif';
  }
  return null;
}

/**
 * Strictly validates that an external image URL belongs to a public Vercel Blob store
 * under the gallery `/uploads/` prefix (prevents SSRF and unrelated blob deletion).
 */
export function isAllowedVercelBlobUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    if (!VERCEL_BLOB_HOST_PATTERN.test(parsed.hostname)) return false;
    return VERCEL_BLOB_UPLOAD_PATH_PATTERN.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Strictly validates that an external image URL belongs to this project's Firebase Storage
 * bucket, preserving legacy compatibility while preventing SSRF to arbitrary hosts.
 */
export function isAllowedFirebaseStorageUrl(rawUrl: string): boolean {
  const bucket = getFirebaseStorageBucket();
  if (!bucket || !rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password || parsed.port) return false;

    if (parsed.hostname === 'firebasestorage.googleapis.com') {
      const encodedBucket = encodeURIComponent(bucket);
      return (
        parsed.pathname.startsWith(`/v0/b/${bucket}/o/`) ||
        parsed.pathname.startsWith(`/v0/b/${encodedBucket}/o/`)
      );
    }

    if (parsed.hostname === 'storage.googleapis.com') {
      return parsed.pathname.startsWith(`/${bucket}/`);
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Classifies an image URL by origin so deletion and AI fetch only act on
 * authorized storage providers and never touch external sources like Pinterest.
 */
export function classifyMediaUrlOrigin(rawUrl: string): MediaUrlOrigin {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return 'external';
  if (isAllowedVercelBlobUrl(trimmed)) return 'vercel_blob';
  if (/^\/api\/uploads\/([a-f0-9-]{36}\.(jpg|png|webp|avif))$/i.test(trimmed)) {
    return 'legacy_local';
  }
  if (isAllowedFirebaseStorageUrl(trimmed)) return 'firebase_storage';
  return 'external';
}

export function buildFirebaseStoragePublicUrl(fileName: string): string | null {
  const bucket = getFirebaseStorageBucket();
  if (!bucket || !isValidUploadFileName(fileName)) return null;
  const objectPath = encodeURIComponent(`uploads/${fileName}`);
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
    bucket
  )}/o/${objectPath}?alt=media`;
}

function findLocalUploadPath(fileName: string): string | null {
  if (!isValidUploadFileName(fileName)) return null;

  const candidateDirs = Array.from(new Set([getWritableUploadsDir(), getLegacyUploadsDir()]));
  for (const dir of candidateDirs) {
    const resolved = path.resolve(dir, fileName);
    if (resolved.startsWith(dir + path.sep) && fs.existsSync(resolved)) {
      return resolved;
    }
  }
  return null;
}

async function fetchAllowlistedStorageImage(
  url: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (!isAllowedVercelBlobUrl(url) && !isAllowedFirebaseStorageUrl(url)) return null;
  try {
    const res = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return null;

    const contentLength = Number(res.headers.get('content-length') || '0');
    if (contentLength > MAX_AI_IMAGE_BYTES) return null;

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_AI_IMAGE_BYTES) return null;

    const buffer = Buffer.from(arrayBuf);
    const mimeType = detectImageSignature(buffer);
    if (!mimeType) return null;
    return { buffer, mimeType };
  } catch {
    return null;
  }
}

/**
 * Safely resolves an uploaded gallery image buffer for Gemini AI visual captioning
 * and multimodal embeddings. Accepts ONLY:
 * 1. Allowlisted Vercel Blob public URLs under `/uploads/`
 * 2. Legacy `/api/uploads/<uuid>.<ext>` (local disk or Firebase Storage fallback)
 * 3. Allowlisted legacy Firebase Storage HTTPS URLs for this project's bucket
 */
export async function readUploadedImageForAi(
  imageUrl: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const trimmed = (imageUrl || '').trim();
  if (!trimmed) return null;

  if (isAllowedVercelBlobUrl(trimmed)) {
    return fetchAllowlistedStorageImage(trimmed);
  }

  const legacyMatch = trimmed.match(/^\/api\/uploads\/([a-f0-9-]{36}\.(jpg|png|webp|avif))$/i);
  if (legacyMatch) {
    const fileName = legacyMatch[1];
    const localPath = findLocalUploadPath(fileName);
    if (localPath) {
      const buffer = fs.readFileSync(localPath);
      const mimeType = detectImageSignature(buffer) || 'image/jpeg';
      return { buffer, mimeType };
    }
    const storageUrl = buildFirebaseStoragePublicUrl(fileName);
    if (storageUrl) {
      return fetchAllowlistedStorageImage(storageUrl);
    }
    return null;
  }

  if (isAllowedFirebaseStorageUrl(trimmed)) {
    return fetchAllowlistedStorageImage(trimmed);
  }

  return null;
}

/**
 * Serves legacy `/api/uploads/:filename` URLs seamlessly from local/bundled `data/uploads`
 * first, falling back to Firebase Storage (`uploads/:filename`) so previously published
 * image URLs continue working across local dev and Vercel deployments.
 */
export async function serveUploadedPhoto(fileName: string, res: Response): Promise<void> {
  if (!isValidUploadFileName(fileName)) {
    res.status(400).json({ error: 'Arquivo inválido.' });
    return;
  }

  const localPath = findLocalUploadPath(fileName);
  if (localPath) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(localPath);
    return;
  }

  const storageUrl = buildFirebaseStoragePublicUrl(fileName);
  if (storageUrl) {
    const fetched = await fetchAllowlistedStorageImage(storageUrl);
    if (fetched) {
      res.setHeader('Content-Type', fetched.mimeType);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.status(200).send(fetched.buffer);
      return;
    }
  }

  res.status(404).json({ error: 'Imagem não encontrada.' });
}

/**
 * Uploads a validated image buffer directly to Vercel Blob (`uploads/<uuid>.<ext>`)
 * using server-side `BLOB_READ_WRITE_TOKEN` (never exposed to the browser).
 */
export async function uploadImageToVercelBlob(
  buffer: Buffer,
  deps: {
    putImpl?: typeof vercelBlobPut;
    token?: string;
  } = {}
): Promise<UploadedImageResult> {
  if (!buffer || buffer.byteLength <= 0) {
    throw new Error('Arquivo de imagem vazio.');
  }
  if (buffer.byteLength > MAX_UPLOAD_IMAGE_BYTES) {
    throw new Error('A imagem excede o limite máximo de 15 MB.');
  }

  const detectedMime = detectImageSignature(buffer);
  if (!detectedMime || !ALLOWED_IMAGE_MIME_TO_EXT[detectedMime]) {
    throw new Error('Formato não suportado. Envie imagens JPG, PNG, WebP ou AVIF válidas.');
  }

  const token = (deps.token ?? getBlobReadWriteToken()).trim();
  if (!token) {
    throw new Error(
      'BLOB_NOT_CONFIGURED: Variável BLOB_READ_WRITE_TOKEN não configurada no servidor.'
    );
  }

  const ext = ALLOWED_IMAGE_MIME_TO_EXT[detectedMime];
  const fileName = `${crypto.randomUUID()}${ext}`;
  const pathname = `uploads/${fileName}`;
  const putFn = deps.putImpl ?? vercelBlobPut;

  const blob = await putFn(pathname, buffer, {
    access: 'public',
    contentType: detectedMime,
    addRandomSuffix: false,
    cacheControlMaxAge: 31536000,
    token,
  });

  return {
    imageUrl: blob.url,
    fileName,
    mimeType: detectedMime,
    sizeBytes: buffer.byteLength,
    storageProvider: 'vercel_blob',
  };
}

/**
 * Mints a short-lived, single-file, size- and MIME-restricted Vercel Blob client upload token
 * exclusively for an authenticated admin when uploading images larger than Vercel's 4.5 MB
 * Serverless Function request payload limit (up to 15 MB).
 * `BLOB_READ_WRITE_TOKEN` never leaves the server.
 */
export async function createVercelBlobClientUploadToken(
  input: {
    contentType: string;
    sizeBytes: number;
  },
  deps: {
    generateTokenImpl?: typeof generateClientTokenFromReadWriteToken;
    token?: string;
  } = {}
): Promise<BlobClientUploadTokenResult> {
  const contentType = (input.contentType || '').trim().toLowerCase();
  const ext = ALLOWED_IMAGE_MIME_TO_EXT[contentType];
  if (!ext) {
    throw new Error('Formato não suportado. Envie imagens JPG, PNG, WebP ou AVIF válidas.');
  }

  if (
    typeof input.sizeBytes !== 'number' ||
    !Number.isFinite(input.sizeBytes) ||
    input.sizeBytes <= 0 ||
    input.sizeBytes > MAX_UPLOAD_IMAGE_BYTES
  ) {
    throw new Error('A imagem deve ter entre 1 byte e 15 MB.');
  }

  const token = (deps.token ?? getBlobReadWriteToken()).trim();
  if (!token) {
    throw new Error(
      'BLOB_NOT_CONFIGURED: Variável BLOB_READ_WRITE_TOKEN não configurada no servidor.'
    );
  }

  const fileName = `${crypto.randomUUID()}${ext}`;
  const pathname = `uploads/${fileName}`;
  const generateTokenFn = deps.generateTokenImpl ?? generateClientTokenFromReadWriteToken;

  const clientToken = await generateTokenFn({
    token,
    pathname,
    allowedContentTypes: [contentType],
    maximumSizeInBytes: MAX_UPLOAD_IMAGE_BYTES,
    validUntil: Date.now() + 5 * 60 * 1000,
    addRandomSuffix: false,
    allowOverwrite: false,
    cacheControlMaxAge: 31536000,
  });

  return {
    clientToken,
    pathname,
    fileName,
    contentType,
    maxBytes: MAX_UPLOAD_IMAGE_BYTES,
  };
}

/**
 * Deletes an uploaded image strictly by origin:
 * - Vercel Blob (`/uploads/...` on `*.public.blob.vercel-storage.com`) -> deletes via `@vercel/blob` `del()`
 * - Legacy local `/api/uploads/<uuid>.<ext>` -> deletes local dev file (outside Vercel)
 * - External URLs (Pinterest, legacy Firebase Storage, etc.) -> safely skipped without error
 */
export async function deleteUploadedMediaByUrl(
  rawUrl: string,
  deps: {
    delImpl?: typeof vercelBlobDel;
    token?: string;
  } = {}
): Promise<{ deleted: boolean; skipped: boolean; origin: MediaUrlOrigin }> {
  const origin = classifyMediaUrlOrigin(rawUrl);
  const trimmed = (rawUrl || '').trim();

  if (origin === 'vercel_blob') {
    const token = (deps.token ?? getBlobReadWriteToken()).trim();
    if (!token) {
      return { deleted: false, skipped: true, origin };
    }
    const delFn = deps.delImpl ?? vercelBlobDel;
    await delFn(trimmed, { token });
    return { deleted: true, skipped: false, origin };
  }

  if (origin === 'legacy_local') {
    const match = trimmed.match(/^\/api\/uploads\/([a-f0-9-]{36}\.(jpg|png|webp|avif))$/i);
    if (match) {
      const removed = deleteLocalDevUpload(match[1]);
      return { deleted: removed, skipped: !removed, origin };
    }
  }

  return { deleted: false, skipped: true, origin };
}

/**
 * Persists an uploaded image on local dev / Cloud Run disk (outside Vercel)
 * when `BLOB_READ_WRITE_TOKEN` is not configured.
 */
export function saveLocalDevUpload(buffer: Buffer): UploadedImageResult {
  if (isVercelRuntime()) {
    throw new Error(
      'BLOB_NOT_CONFIGURED: Variável BLOB_READ_WRITE_TOKEN não detectada na Vercel. Conecte o Vercel Blob Store no ambiente Production e faça Redeploy.'
    );
  }

  if (!buffer || buffer.byteLength <= 0 || buffer.byteLength > MAX_UPLOAD_IMAGE_BYTES) {
    throw new Error('A imagem deve ter no máximo 15 MB.');
  }

  const detectedMime = detectImageSignature(buffer);
  if (!detectedMime || !ALLOWED_IMAGE_MIME_TO_EXT[detectedMime]) {
    throw new Error('Formato não suportado. Envie imagens JPG, PNG, WebP ou AVIF válidas.');
  }

  const uploadsDir = getWritableUploadsDir();
  fs.mkdirSync(uploadsDir, { recursive: true });

  const ext = ALLOWED_IMAGE_MIME_TO_EXT[detectedMime];
  const fileName = `${crypto.randomUUID()}${ext}`;
  const destination = path.resolve(uploadsDir, fileName);

  if (!destination.startsWith(uploadsDir + path.sep)) {
    throw new Error('Caminho de arquivo inválido.');
  }

  fs.writeFileSync(destination, buffer);
  return {
    imageUrl: `/api/uploads/${fileName}`,
    fileName,
    mimeType: detectedMime,
    sizeBytes: buffer.byteLength,
    storageProvider: 'local_dev',
  };
}

export function deleteLocalDevUpload(fileName: string): boolean {
  if (!isValidUploadFileName(fileName) || isVercelRuntime()) {
    return false;
  }
  const uploadsDir = getWritableUploadsDir();
  const target = path.resolve(uploadsDir, fileName);
  if (!target.startsWith(uploadsDir + path.sep)) {
    return false;
  }
  if (fs.existsSync(target)) {
    fs.unlinkSync(target);
    return true;
  }
  return false;
}
