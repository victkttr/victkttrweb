import test from 'node:test';
import assert from 'node:assert/strict';
import type { GalleryItem } from '../types/gallery';
import {
  sortUnifiedFeed,
  orderGalleryFeed,
  filterPublicFeed,
  groupFeedByYear,
  isSafeMediaOrLinkUrl,
  cosineSimilarity,
  rankBySimilarity,
} from './feedOrder';

function makeItem(overrides: Partial<GalleryItem>): GalleryItem {
  return {
    id: 'item_1',
    type: 'photo',
    visibility: 'published',
    title: '',
    caption: '',
    imageUrl: '/api/uploads/sample.jpg',
    mediaType: 'image',
    videoUrl: '',
    aspectRatio: 0.75,
    location: '',
    cameraInfo: '',
    pinterestPinId: '',
    pinterestUrl: '',
    sourceUrl: '',
    boardId: '',
    boardName: '',
    capturedAt: '2026-12-01T10:00:00.000Z',
    sortOrder: 0,
    tags: [],
    ownerId: 'owner_1',
    ...overrides,
  };
}

test('sortUnifiedFeed orders pinned items first, then chronological newest to oldest across mixed types', () => {
  const items = [
    makeItem({ id: 'old_photo', type: 'photo', capturedAt: '2025-05-10T10:00:00.000Z', sortOrder: 0 }),
    makeItem({ id: 'new_pin', type: 'pinterest_pin', capturedAt: '2026-12-29T18:00:00.000Z', sortOrder: 0 }),
    makeItem({ id: 'pinned_second', type: 'photo', capturedAt: '2024-01-01T00:00:00.000Z', sortOrder: 2 }),
    makeItem({ id: 'pinned_first', type: 'pinterest_pin', capturedAt: '2024-02-01T00:00:00.000Z', sortOrder: 1 }),
  ];

  const sorted = sortUnifiedFeed(items);
  assert.deepEqual(
    sorted.map((i) => i.id),
    ['pinned_first', 'pinned_second', 'new_pin', 'old_photo']
  );
});

test('filterPublicFeed excludes draft items', () => {
  const items = [
    makeItem({ id: 'pub_1', visibility: 'published' }),
    makeItem({ id: 'draft_1', visibility: 'draft' }),
  ];
  const pub = filterPublicFeed(items);
  assert.equal(pub.length, 1);
  assert.equal(pub[0].id, 'pub_1');
});

test('groupFeedByYear groups chronologically descending by year', () => {
  const items = [
    makeItem({ id: 'a', capturedAt: '2025-08-01T00:00:00.000Z' }),
    makeItem({ id: 'b', capturedAt: '2026-11-15T00:00:00.000Z' }),
    makeItem({ id: 'c', capturedAt: '2026-03-10T00:00:00.000Z' }),
  ];
  const groups = groupFeedByYear(items);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].year, '2026');
  assert.equal(groups[0].count, 2);
  assert.equal(groups[1].year, '2025');
  assert.equal(groups[1].count, 1);
});

test('isSafeMediaOrLinkUrl blocks javascript and data URLs while allowing uploads and https', () => {
  assert.equal(isSafeMediaOrLinkUrl('/api/uploads/abc-123.jpg'), true);
  assert.equal(isSafeMediaOrLinkUrl('https://www.instagram.com/victkttr/'), true);
  assert.equal(isSafeMediaOrLinkUrl('javascript:alert(1)'), false);
  assert.equal(isSafeMediaOrLinkUrl('data:text/html,<script>alert(1)</script>'), false);
});

test('cosineSimilarity and rankBySimilarity rank vectors accurately', () => {
  assert.ok(Math.abs(cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-6);
  assert.ok(Math.abs(cosineSimilarity([1, 0], [0, 1]) - 0) < 1e-6);

  const ranked = rankBySimilarity(
    [1, 0, 0],
    [
      { id: 'far', vector: [0, 1, 0] },
      { id: 'exact', vector: [0.99, 0.05, 0] },
      { id: 'mid', vector: [0.6, 0.8, 0] },
    ],
    5,
    0.2
  );
  assert.deepEqual(
    ranked.map((r) => r.id),
    ['exact', 'mid']
  );
});

test('orderGalleryFeed randomizes Pins deterministically by seed, preserves pinned items, and mixes photos', () => {
  const pins = Array.from({ length: 12 }, (_, idx) =>
    makeItem({
      id: `pin_${String(idx + 1).padStart(2, '0')}`,
      type: 'pinterest_pin',
      capturedAt: `2026-${String((idx % 12) + 1).padStart(2, '0')}-15T12:00:00.000Z`,
      sortOrder: 0,
    })
  );
  const pinnedItem = makeItem({
    id: 'pinned_hero',
    type: 'photo',
    sortOrder: 1,
    capturedAt: '2024-01-01T00:00:00.000Z',
  });
  const photoA = makeItem({
    id: 'photo_newer',
    type: 'photo',
    sortOrder: 0,
    capturedAt: '2026-12-20T00:00:00.000Z',
  });
  const photoB = makeItem({
    id: 'photo_older',
    type: 'photo',
    sortOrder: 0,
    capturedAt: '2025-06-01T00:00:00.000Z',
  });

  const allItems = [photoB, ...pins, pinnedItem, photoA];

  const chrono = orderGalleryFeed(allItems, { pinOrderMode: 'chronological', pinShuffleSeed: 42 });
  const randA = orderGalleryFeed(allItems, { pinOrderMode: 'random', pinShuffleSeed: 42 });
  const randA2 = orderGalleryFeed(allItems, { pinOrderMode: 'random', pinShuffleSeed: 42 });
  const randB = orderGalleryFeed(allItems, { pinOrderMode: 'random', pinShuffleSeed: 99991 });

  // Pinned item always stays first
  assert.equal(randA[0].id, 'pinned_hero');
  // Deterministic for same seed
  assert.deepEqual(
    randA.map((i) => i.id),
    randA2.map((i) => i.id)
  );
  // Random order differs from chronological and from a different seed
  assert.notDeepEqual(
    randA.map((i) => i.id),
    chrono.map((i) => i.id)
  );
  assert.notDeepEqual(
    randA.map((i) => i.id),
    randB.map((i) => i.id)
  );
  // Personal photos keep their relative chronological order among themselves
  const photoIdsInRand = randA.filter((i) => i.type === 'photo' && i.sortOrder === 0).map((i) => i.id);
  assert.deepEqual(photoIdsInRand, ['photo_newer', 'photo_older']);
  // All items preserved without loss or duplication
  assert.equal(randA.length, allItems.length);
});
