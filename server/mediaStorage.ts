import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Response } from 'express';
import firebaseAppletConfig from '../firebase-applet-config.json' with { type: 'json' };
import { getWritableDataDir, isVercelRuntime } from './serverStore.js';

export const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/avif': '.avif',
};

const MAX_AI_IMAGE_BYTES = 10 * 1024 * 1024;
const UPLOAD_FILENAME_PATTERN = /^[a-f0-9-]{36}\.(jpg|png|webp|avif)$/i;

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
 * Strictly validates that an external image URL belongs to this project's Firebase Storage
 * bucket, preventing SSRF to arbitrary hosts or internal/private networks.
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
  if (!isAllowedFirebaseStorageUrl(url)) return null;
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
 * 1. Legacy `/api/uploads/<uuid>.<ext>` (local disk or this project's Firebase Storage bucket)
 * 2. Allowlisted Firebase Storage HTTPS URLs for this project's bucket
 */
export async function readUploadedImageForAi(
  imageUrl: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const trimmed = (imageUrl || '').trim();
  if (!trimmed) return null;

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
 * Persists an uploaded image on local dev disk (outside Vercel).
 * On Vercel, client uploads go directly to Firebase Storage so large photos never hit
 * read-only serverless disk or the 4.5 MB function payload limit.
 */
export function saveLocalDevUpload(
  buffer: Buffer
): { imageUrl: string; fileName: string; mimeType: string; sizeBytes: number } {
  if (isVercelRuntime()) {
    throw new Error(
      'STORAGE_REQUIRED: Na Vercel, os uploads devem ser enviados diretamente para o Firebase Storage.'
    );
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
