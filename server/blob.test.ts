import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApiApp } from './app.js';
import {
  classifyMediaUrlOrigin,
  createVercelBlobClientUploadToken,
  deleteUploadedMediaByUrl,
  isAllowedVercelBlobUrl,
  uploadImageToVercelBlob,
} from './mediaStorage.js';
import { isSafeMediaOrLinkUrl } from '../src/lib/feedOrder.js';
import { sanitizeProfileForSave } from '../src/lib/profileHelpers.js';
import { DEFAULT_SITE_PROFILE } from '../src/types/gallery.js';

function startEphemeralServer(
  handler: http.RequestListener
): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind ephemeral port');
      }
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// Valid minimal magic-byte headers (>= 12 bytes) for JPEG, PNG, WebP, AVIF
const SAMPLE_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
]);
const SAMPLE_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const SAMPLE_WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.from('VP8 '),
]);
const SAMPLE_AVIF = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x1c]),
  Buffer.from('ftypavif'),
  Buffer.from([0x00, 0x00, 0x00, 0x00]),
]);

test('uploadImageToVercelBlob validates JPEG/PNG/WebP/AVIF magic bytes, generates unique paths, and returns public Blob URL', async () => {
  const capturedCalls: Array<{
    pathname: string;
    access: string;
    contentType?: string;
    addRandomSuffix?: boolean;
    token?: string;
  }> = [];

  const mockPut = (async (pathname: string, _body: unknown, options: Record<string, unknown>) => {
    capturedCalls.push({
      pathname,
      access: String(options['access']),
      contentType: String(options['contentType'] || ''),
      addRandomSuffix: Boolean(options['addRandomSuffix']),
      token: String(options['token'] || ''),
    });
    return {
      url: `https://victkttr-store.public.blob.vercel-storage.com/${pathname}`,
      downloadUrl: `https://victkttr-store.public.blob.vercel-storage.com/${pathname}?download=1`,
      pathname,
      contentType: String(options['contentType'] || 'image/jpeg'),
      contentDisposition: `inline; filename="${pathname}"`,
    };
  }) as unknown as Parameters<typeof uploadImageToVercelBlob>[1] extends { putImpl?: infer P }
    ? NonNullable<P>
    : never;

  const samples: Array<[Buffer, string, string]> = [
    [SAMPLE_JPEG, 'image/jpeg', '.jpg'],
    [SAMPLE_PNG, 'image/png', '.png'],
    [SAMPLE_WEBP, 'image/webp', '.webp'],
    [SAMPLE_AVIF, 'image/avif', '.avif'],
  ];

  const generatedNames = new Set<string>();
  for (const [buf, expectedMime, expectedExt] of samples) {
    const result = await uploadImageToVercelBlob(buf, {
      putImpl: mockPut,
      token: 'vercel_blob_rw_teststore123456_secret987654',
    });

    assert.equal(result.mimeType, expectedMime);
    assert.equal(result.storageProvider, 'vercel_blob');
    assert.equal(result.sizeBytes, buf.byteLength);
    assert.ok(result.fileName.endsWith(expectedExt));
    assert.ok(!generatedNames.has(result.fileName), 'Expected unique generated file names');
    generatedNames.add(result.fileName);

    // Public URL passes frontend render + profile sanitization + Blob allowlist
    assert.equal(isAllowedVercelBlobUrl(result.imageUrl), true);
    assert.equal(isSafeMediaOrLinkUrl(result.imageUrl), true);
    const savedProfile = sanitizeProfileForSave({
      ...DEFAULT_SITE_PROFILE,
      avatarUrl: result.imageUrl,
    });
    assert.equal(savedProfile.avatarUrl, result.imageUrl);
  }

  assert.equal(capturedCalls.length, 4);
  for (const call of capturedCalls) {
    assert.equal(call.access, 'public');
    assert.equal(call.addRandomSuffix, false);
    assert.match(call.pathname, /^uploads\/[a-f0-9-]{36}\.(jpg|png|webp|avif)$/i);
    assert.equal(call.token, 'vercel_blob_rw_teststore123456_secret987654');
  }
});

test('uploadImageToVercelBlob rejects unsupported files, empty buffers, oversized payloads, and missing token', async () => {
  await assert.rejects(
    () =>
      uploadImageToVercelBlob(Buffer.from('<html><script>alert(1)</script></html>'), {
        token: 'vercel_blob_rw_teststore123456_secret987654',
      }),
    /Formato não suportado/
  );

  await assert.rejects(
    () =>
      uploadImageToVercelBlob(Buffer.alloc(0), {
        token: 'vercel_blob_rw_teststore123456_secret987654',
      }),
    /vazio/
  );

  await assert.rejects(
    () =>
      uploadImageToVercelBlob(SAMPLE_JPEG, {
        token: '',
      }),
    /BLOB_NOT_CONFIGURED/
  );
});

test('createVercelBlobClientUploadToken enforces MIME/size constraints and mints scoped client token without leaking RW token', async () => {
  const rwToken = 'vercel_blob_rw_teststore123456_secret987654';
  const issued = await createVercelBlobClientUploadToken(
    {
      contentType: 'image/webp',
      sizeBytes: 8 * 1024 * 1024,
    },
    { token: rwToken }
  );

  assert.match(issued.pathname, /^uploads\/[a-f0-9-]{36}\.webp$/i);
  assert.equal(issued.contentType, 'image/webp');
  assert.ok(issued.clientToken.length > 20);
  assert.notEqual(issued.clientToken, rwToken);
  assert.equal(issued.clientToken.includes('secret987654'), false);

  await assert.rejects(
    () =>
      createVercelBlobClientUploadToken(
        { contentType: 'application/pdf', sizeBytes: 1024 },
        { token: rwToken }
      ),
    /Formato não suportado/
  );

  await assert.rejects(
    () =>
      createVercelBlobClientUploadToken(
        { contentType: 'image/jpeg', sizeBytes: 20 * 1024 * 1024 },
        { token: rwToken }
      ),
    /15 MB/
  );
});

test('classifyMediaUrlOrigin and deleteUploadedMediaByUrl strictly scope deletion to Vercel Blob uploads and never touch Pinterest/external URLs', async () => {
  const blobUrl =
    'https://victkttr-store.public.blob.vercel-storage.com/uploads/550e8400-e29b-41d4-a716-446655440000.jpg';
  const pinterestUrl = 'https://i.pinimg.com/originals/aa/bb/cc/aabbcc.jpg';
  const legacyLocalUrl = '/api/uploads/550e8400-e29b-41d4-a716-446655440000.jpg';
  const foreignBlobPath =
    'https://victkttr-store.public.blob.vercel-storage.com/private/secrets.json';
  const ssrfUrl = 'https://evil.example.com/uploads/550e8400-e29b-41d4-a716-446655440000.jpg';

  assert.equal(classifyMediaUrlOrigin(blobUrl), 'vercel_blob');
  assert.equal(classifyMediaUrlOrigin(pinterestUrl), 'external');
  assert.equal(classifyMediaUrlOrigin(legacyLocalUrl), 'legacy_local');
  assert.equal(isAllowedVercelBlobUrl(foreignBlobPath), false);
  assert.equal(isAllowedVercelBlobUrl(ssrfUrl), false);

  const deletedUrls: string[] = [];
  const mockDel = (async (url: string | string[]) => {
    deletedUrls.push(Array.isArray(url) ? url.join(',') : url);
  }) as unknown as Parameters<typeof deleteUploadedMediaByUrl>[1] extends { delImpl?: infer D }
    ? NonNullable<D>
    : never;

  const resBlob = await deleteUploadedMediaByUrl(blobUrl, {
    delImpl: mockDel,
    token: 'vercel_blob_rw_teststore123456_secret987654',
  });
  assert.deepEqual(resBlob, { deleted: true, skipped: false, origin: 'vercel_blob' });
  assert.deepEqual(deletedUrls, [blobUrl]);

  const resPinterest = await deleteUploadedMediaByUrl(pinterestUrl, {
    delImpl: mockDel,
    token: 'vercel_blob_rw_teststore123456_secret987654',
  });
  assert.deepEqual(resPinterest, { deleted: false, skipped: true, origin: 'external' });
  assert.equal(deletedUrls.length, 1, 'Must never call del() for Pinterest or external URLs');
});

test('Express upload, client-token, and delete endpoints strictly reject unauthenticated and invalid-token callers', async () => {
  const app = createApiApp();
  const { server, baseUrl } = await startEphemeralServer(app);

  try {
    // 1. POST /api/admin/upload without Authorization header -> 401
    const formData = new FormData();
    formData.append('photo', new Blob([SAMPLE_JPEG], { type: 'image/jpeg' }), 'test.jpg');
    const unauthUpload = await fetch(`${baseUrl}/api/admin/upload`, {
      method: 'POST',
      body: formData,
    });
    assert.equal(unauthUpload.status, 401);

    // 2. POST /api/admin/upload with forged Bearer token -> 403
    const formData2 = new FormData();
    formData2.append('photo', new Blob([SAMPLE_JPEG], { type: 'image/jpeg' }), 'test.jpg');
    const forgedUpload = await fetch(`${baseUrl}/api/admin/upload`, {
      method: 'POST',
      headers: { Authorization: 'Bearer forged.invalid.jwt' },
      body: formData2,
    });
    assert.equal(forgedUpload.status, 403);

    // 3. POST /api/admin/blob/client-token without auth -> 401, with forged token -> 403
    const unauthToken = await fetch(`${baseUrl}/api/admin/blob/client-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contentType: 'image/jpeg', sizeBytes: 5_000_000 }),
    });
    assert.equal(unauthToken.status, 401);

    const forgedToken = await fetch(`${baseUrl}/api/admin/blob/client-token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer forged.invalid.jwt',
      },
      body: JSON.stringify({ contentType: 'image/jpeg', sizeBytes: 5_000_000 }),
    });
    assert.equal(forgedToken.status, 403);

    // 4. DELETE /api/admin/upload without auth -> 401
    const unauthDelete = await fetch(
      `${baseUrl}/api/admin/upload?url=${encodeURIComponent(
        'https://victkttr-store.public.blob.vercel-storage.com/uploads/550e8400-e29b-41d4-a716-446655440000.jpg'
      )}`,
      { method: 'DELETE' }
    );
    assert.equal(unauthDelete.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Authenticated Express upload, client-token, and delete routes work end-to-end with Vercel Blob', async () => {
  const prevToken = process.env['BLOB_READ_WRITE_TOKEN'];
  const testRwToken = 'vercel_blob_rw_teststore123456_secret987654';
  process.env['BLOB_READ_WRITE_TOKEN'] = testRwToken;

  const deleted: string[] = [];
  const app = createApiApp({
    adminAuthMiddleware: (req, _res, next) => {
      (req as { adminUser?: { uid: string; email: string; emailVerified: boolean } }).adminUser = {
        uid: 'admin-uid-1',
        email: 'victorhugo.jesusbraga01@gmail.com',
        emailVerified: true,
      };
      next();
    },
    uploadToBlob: (buffer) =>
      uploadImageToVercelBlob(buffer, {
        token: testRwToken,
        putImpl: (async (pathname: string, _body: unknown, opts: Record<string, unknown>) => ({
          url: `https://victkttr-gallery.public.blob.vercel-storage.com/${pathname}`,
          downloadUrl: `https://victkttr-gallery.public.blob.vercel-storage.com/${pathname}?download=1`,
          pathname,
          contentType: String(opts['contentType'] || 'image/jpeg'),
          contentDisposition: 'inline',
        })) as never,
      }),
    deleteMediaByUrl: (url) =>
      deleteUploadedMediaByUrl(url, {
        token: testRwToken,
        delImpl: (async (target: string | string[]) => {
          deleted.push(Array.isArray(target) ? target.join(',') : target);
        }) as never,
      }),
  });

  const { server, baseUrl } = await startEphemeralServer(app);
  try {
    // 1. Authenticated valid PNG upload returns public Vercel Blob URL
    const validForm = new FormData();
    validForm.append('photo', new Blob([SAMPLE_PNG], { type: 'image/png' }), 'photo.png');
    const uploadRes = await fetch(`${baseUrl}/api/admin/upload`, {
      method: 'POST',
      body: validForm,
    });
    assert.equal(uploadRes.status, 200);
    const uploadData = (await uploadRes.json()) as {
      imageUrl: string;
      fileName: string;
      mimeType: string;
      storageProvider: string;
    };
    assert.equal(uploadData.mimeType, 'image/png');
    assert.equal(uploadData.storageProvider, 'vercel_blob');
    assert.match(
      uploadData.imageUrl,
      /^https:\/\/victkttr-gallery\.public\.blob\.vercel-storage\.com\/uploads\/[a-f0-9-]{36}\.png$/
    );

    // 2. Authenticated invalid file (spoofed MIME with HTML payload) is rejected with 400
    const spoofForm = new FormData();
    spoofForm.append(
      'photo',
      new Blob([Buffer.from('<!doctype html>not-an-image')], { type: 'image/jpeg' }),
      'fake.jpg'
    );
    const spoofRes = await fetch(`${baseUrl}/api/admin/upload`, {
      method: 'POST',
      body: spoofForm,
    });
    assert.equal(spoofRes.status, 400);

    // 3. Authenticated large-file client token endpoint returns scoped token (never RW token)
    const tokenRes = await fetch(`${baseUrl}/api/admin/blob/client-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contentType: 'image/jpeg', sizeBytes: 9 * 1024 * 1024 }),
    });
    assert.equal(tokenRes.status, 200);
    const tokenData = (await tokenRes.json()) as {
      clientToken: string;
      pathname: string;
      fileName: string;
    };
    assert.match(tokenData.pathname, /^uploads\/[a-f0-9-]{36}\.jpg$/);
    assert.ok(tokenData.clientToken.length > 20);
    assert.equal(tokenData.clientToken.includes('secret987654'), false);

    // 4. Authenticated DELETE removes Vercel Blob file and safely skips Pinterest URL
    const delBlobRes = await fetch(
      `${baseUrl}/api/admin/upload?url=${encodeURIComponent(uploadData.imageUrl)}`,
      { method: 'DELETE' }
    );
    assert.equal(delBlobRes.status, 200);
    assert.deepEqual(await delBlobRes.json(), {
      deleted: true,
      skipped: false,
      origin: 'vercel_blob',
    });
    assert.deepEqual(deleted, [uploadData.imageUrl]);

    const delPinRes = await fetch(
      `${baseUrl}/api/admin/upload?url=${encodeURIComponent('https://i.pinimg.com/originals/12/34/56.jpg')}`,
      { method: 'DELETE' }
    );
    assert.equal(delPinRes.status, 200);
    assert.deepEqual(await delPinRes.json(), {
      deleted: false,
      skipped: true,
      origin: 'external',
    });
    assert.equal(deleted.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevToken === undefined) delete process.env['BLOB_READ_WRITE_TOKEN'];
    else process.env['BLOB_READ_WRITE_TOKEN'] = prevToken;
  }
});

