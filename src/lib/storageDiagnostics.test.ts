import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyFirebaseStorageError,
  normalizeStorageBucketName,
} from './storageDiagnostics';

test('normalizeStorageBucketName strips gs:// prefix, whitespace, and trailing slashes', () => {
  assert.equal(
    normalizeStorageBucketName('  gs://ethereal-instrument-nvk22.firebasestorage.app/  '),
    'ethereal-instrument-nvk22.firebasestorage.app'
  );
  assert.equal(normalizeStorageBucketName(''), '');
  assert.equal(normalizeStorageBucketName(undefined), '');
});

test('classifyFirebaseStorageError detects 404 unprovisioned bucket from serverResponse', () => {
  const err = {
    code: 'storage/unknown',
    message: 'Firebase Storage: An unknown error occurred.',
    customData: {
      serverResponse: JSON.stringify({ error: { code: 404, message: 'Not Found.' } }),
    },
  };
  const result = classifyFirebaseStorageError(err, 'ethereal-instrument-nvk22.firebasestorage.app');
  assert.equal(result.httpStatus, 404);
  assert.match(result.userMessage, /HTTP 404/);
  assert.match(result.userMessage, /ethereal-instrument-nvk22\.firebasestorage\.app/);
});

test('classifyFirebaseStorageError distinguishes 403 unauthorized and 401 unauthenticated', () => {
  const forbidden = classifyFirebaseStorageError(
    { code: 'storage/unauthorized' },
    'ethereal-instrument-nvk22.firebasestorage.app'
  );
  assert.equal(forbidden.httpStatus, 403);
  assert.match(forbidden.userMessage, /storage\.rules/);

  const unauth = classifyFirebaseStorageError(
    { code: 'storage/unauthenticated' },
    'ethereal-instrument-nvk22.firebasestorage.app'
  );
  assert.equal(unauth.httpStatus, 401);
  assert.match(unauth.userMessage, /HTTP 401/);
});

test('classifyFirebaseStorageError reads Firebase SDK status_ 404 when serverResponse is empty', () => {
  const result = classifyFirebaseStorageError(
    {
      code: 'storage/unknown',
      status_: 404,
      message: 'Firebase Storage: An unknown error occurred.',
    },
    'ethereal-instrument-nvk22.firebasestorage.app'
  );
  assert.equal(result.httpStatus, 404);
  assert.match(result.userMessage, /HTTP 404/);
});

