import test from 'node:test';
import assert from 'node:assert/strict';
import type { GalleryItem } from '../types/gallery';
import {
  computeBootProgress,
  preloadCriticalImages,
  selectCriticalImageUrls,
} from './bootLoader';

function makeItem(id: string, imageUrl: string): GalleryItem {
  return {
    id,
    type: 'pinterest_pin',
    visibility: 'published',
    title: id,
    caption: '',
    imageUrl,
    mediaType: 'image',
    videoUrl: '',
    aspectRatio: 0.75,
    location: '',
    cameraInfo: '',
    pinterestPinId: id,
    pinterestUrl: '',
    sourceUrl: '',
    boardId: '',
    boardName: '',
    capturedAt: '2026-01-01T00:00:00.000Z',
    sortOrder: 0,
    tags: [],
    ownerId: 'owner-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

test('selectCriticalImageUrls prioritizes valid avatar, deduplicates URLs, and caps count', () => {
  const items: GalleryItem[] = [
    makeItem('1', 'https://i.pinimg.com/originals/a.jpg'),
    makeItem('2', 'javascript:alert(1)'),
    makeItem('3', 'https://i.pinimg.com/originals/a.jpg'),
    makeItem('4', 'https://i.pinimg.com/originals/b.jpg'),
    makeItem('5', 'https://i.pinimg.com/originals/c.jpg'),
    makeItem('6', 'https://i.pinimg.com/originals/d.jpg'),
  ];

  const urls = selectCriticalImageUrls(
    'https://firebasestorage.googleapis.com/v0/b/test/o/avatar.jpg?alt=media',
    items,
    3
  );

  assert.deepEqual(urls, [
    'https://firebasestorage.googleapis.com/v0/b/test/o/avatar.jpg?alt=media',
    'https://i.pinimg.com/originals/a.jpg',
    'https://i.pinimg.com/originals/b.jpg',
    'https://i.pinimg.com/originals/c.jpg',
  ]);
});

test('selectCriticalImageUrls skips invalid or empty avatar gracefully', () => {
  const items = [makeItem('1', 'https://i.pinimg.com/originals/x.jpg')];
  assert.deepEqual(selectCriticalImageUrls('', items, 4), [
    'https://i.pinimg.com/originals/x.jpg',
  ]);
  assert.deepEqual(selectCriticalImageUrls('javascript:void(0)', items, 4), [
    'https://i.pinimg.com/originals/x.jpg',
  ]);
});

test('computeBootProgress advances monotonically across real loading milestones', () => {
  const p0 = computeBootProgress({
    dataReady: false,
    settledImages: 0,
    totalImages: 0,
    fontsReady: false,
    ready: false,
  });
  const p1 = computeBootProgress({
    dataReady: false,
    settledImages: 0,
    totalImages: 0,
    fontsReady: true,
    ready: false,
  });
  const p2 = computeBootProgress({
    dataReady: true,
    settledImages: 0,
    totalImages: 8,
    fontsReady: true,
    ready: false,
  });
  const p3 = computeBootProgress({
    dataReady: true,
    settledImages: 4,
    totalImages: 8,
    fontsReady: true,
    ready: false,
  });
  const p4 = computeBootProgress({
    dataReady: true,
    settledImages: 8,
    totalImages: 8,
    fontsReady: true,
    ready: false,
  });
  const p5 = computeBootProgress({
    dataReady: true,
    settledImages: 8,
    totalImages: 8,
    fontsReady: true,
    ready: true,
  });

  assert.ok(p0 > 0 && p0 < p1);
  assert.ok(p1 < p2);
  assert.ok(p2 < p3);
  assert.ok(p3 < p4);
  assert.ok(p4 < 100);
  assert.equal(p5, 100);
});

test('preloadCriticalImages resolves immediately when list is empty or Image is unavailable', async () => {
  let reportedSettled = -1;
  let reportedTotal = -1;
  const result = await preloadCriticalImages([], {
    onProgress: (settled, total) => {
      reportedSettled = settled;
      reportedTotal = total;
    },
  });
  assert.deepEqual(result, { settled: 0, total: 0, timedOut: false });
  assert.equal(reportedSettled, 0);
  assert.equal(reportedTotal, 0);
});
