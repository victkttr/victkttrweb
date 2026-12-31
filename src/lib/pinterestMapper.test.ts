import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PINTEREST_PINS,
  computeSafeAspectRatio,
  dedupeAndSortPins,
  filterNewPins,
  isSafeExternalUrl,
  mapPinterestApiBoard,
  mapPinterestApiPin,
  type PinterestApiPin,
} from './pinterestMapper';

test('mapPinterestApiPin selects highest resolution image and computes aspect ratio', () => {
  const boards = new Map([['board_1', 'Editorial Minimal']]);
  const rawPin: PinterestApiPin = {
    id: '987654321012345678',
    created_at: '2026-11-20T14:30:00Z',
    title: 'Brutalist staircase in morning shadow',
    description: 'Concrete geometry and monochrome light.',
    link: 'https://example.com/editorial-piece',
    board_id: 'board_1',
    media: {
      media_type: 'image',
      images: {
        '150x150': { width: 150, height: 150, url: 'https://i.pinimg.com/150x150/a.jpg' },
        '600x': { width: 600, height: 800, url: 'https://i.pinimg.com/600x/a.jpg' },
        '1200x': { width: 1200, height: 1600, url: 'https://i.pinimg.com/1200x/a.jpg' },
      },
    },
  };

  const mapped = mapPinterestApiPin(rawPin, boards);
  assert.ok(mapped);
  assert.equal(mapped.pinterestPinId, '987654321012345678');
  assert.equal(mapped.pinterestUrl, 'https://www.pinterest.com/pin/987654321012345678/');
  assert.equal(mapped.sourceUrl, 'https://example.com/editorial-piece');
  assert.equal(mapped.boardName, 'Editorial Minimal');
  assert.equal(mapped.mediaType, 'image');
  assert.equal(mapped.imageUrl, 'https://i.pinimg.com/1200x/a.jpg');
  assert.equal(mapped.videoUrl, '');
  assert.equal(mapped.aspectRatio, 0.75);
  assert.equal(mapped.capturedAt, '2026-11-20T14:30:00.000Z');
});

test('mapPinterestApiPin extracts MP4 video stream and cover image for video Pins', () => {
  const rawPin: PinterestApiPin = {
    id: '555111222',
    created_at: '2026-12-01T10:00:00Z',
    title: '35mm street reel',
    board_id: 'board_v',
    media: {
      media_type: 'video',
      cover_image_url: 'https://i.pinimg.com/videos/thumbnails/originals/cover.jpg',
      video_list: {
        V_HLSV4: {
          width: 720,
          height: 1280,
          url: 'https://v1.pinimg.com/videos/iht/hls/master.m3u8',
        },
        V_720P: {
          width: 720,
          height: 1280,
          url: 'https://v1.pinimg.com/videos/mc/720p/clip.mp4',
        },
      },
    },
  };

  const mapped = mapPinterestApiPin(rawPin, new Map([['board_v', 'Motion']]));
  assert.ok(mapped);
  assert.equal(mapped.mediaType, 'video');
  assert.equal(mapped.imageUrl, 'https://i.pinimg.com/videos/thumbnails/originals/cover.jpg');
  assert.equal(mapped.videoUrl, 'https://v1.pinimg.com/videos/mc/720p/clip.mp4');
  assert.equal(mapped.aspectRatio, 0.563);
});

test('mapPinterestApiPin extracts carousel cover from multiple_images and strips unsafe URLs', () => {
  const rawPin: PinterestApiPin = {
    id: 'carousel_99',
    link: 'javascript:alert(1)',
    media: {
      media_type: 'multiple_images',
      items: [
        {
          images: {
            '600x': { width: 600, height: 600, url: 'https://i.pinimg.com/600x/slide1.jpg' },
          },
        },
      ],
    },
  };

  const mapped = mapPinterestApiPin(rawPin);
  assert.ok(mapped);
  assert.equal(mapped.imageUrl, 'https://i.pinimg.com/600x/slide1.jpg');
  assert.equal(mapped.sourceUrl, '');
  assert.equal(mapped.aspectRatio, 1);
  assert.equal(mapped.capturedAt, '');
});

test('mapPinterestApiPin parses Pinterest UTC timestamps without trailing Z accurately', () => {
  const rawPin: PinterestApiPin = {
    id: 'utc_pin_1',
    created_at: '2026-06-15T18:45:00',
    media: {
      media_type: 'image',
      images: {
        '600x': { width: 600, height: 900, url: 'https://i.pinimg.com/600x/utc.jpg' },
      },
    },
  };
  const mapped = mapPinterestApiPin(rawPin);
  assert.ok(mapped);
  assert.equal(mapped.capturedAt, '2026-06-15T18:45:00.000Z');
});

test('dedupeAndSortPins deduplicates by Pin ID, sorts newest first, and caps at 300', () => {
  const pins = Array.from({ length: 320 }, (_, i) => ({
    pinterestPinId: i === 5 ? 'pin_0' : `pin_${i}`,
    pinterestUrl: `https://www.pinterest.com/pin/pin_${i}/`,
    sourceUrl: '',
    boardId: 'b1',
    boardName: 'Archive',
    title: `Pin ${i}`,
    description: '',
    mediaType: 'image' as const,
    imageUrl: `https://i.pinimg.com/1200x/${i}.jpg`,
    videoUrl: '',
    aspectRatio: 0.75,
    capturedAt: new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString(),
  }));

  const result = dedupeAndSortPins(pins);
  assert.equal(result.length, MAX_PINTEREST_PINS);
  assert.equal(result[0].pinterestPinId, 'pin_319');
  assert.equal(new Set(result.map((p) => p.pinterestPinId)).size, MAX_PINTEREST_PINS);
});

test('filterNewPins skips existing Pin IDs and respects remaining capacity', () => {
  const incoming = [
    {
      pinterestPinId: 'p3',
      pinterestUrl: 'https://www.pinterest.com/pin/p3/',
      sourceUrl: '',
      boardId: 'b1',
      boardName: 'B1',
      title: 'Three',
      description: '',
      mediaType: 'image' as const,
      imageUrl: 'https://i.pinimg.com/1200x/3.jpg',
      videoUrl: '',
      aspectRatio: 0.8,
      capturedAt: '2026-12-03T00:00:00.000Z',
    },
    {
      pinterestPinId: 'p2',
      pinterestUrl: 'https://www.pinterest.com/pin/p2/',
      sourceUrl: '',
      boardId: 'b1',
      boardName: 'B1',
      title: 'Two',
      description: '',
      mediaType: 'image' as const,
      imageUrl: 'https://i.pinimg.com/1200x/2.jpg',
      videoUrl: '',
      aspectRatio: 0.8,
      capturedAt: '2026-12-02T00:00:00.000Z',
    },
    {
      pinterestPinId: 'p1',
      pinterestUrl: 'https://www.pinterest.com/pin/p1/',
      sourceUrl: '',
      boardId: 'b1',
      boardName: 'B1',
      title: 'One',
      description: '',
      mediaType: 'image' as const,
      imageUrl: 'https://i.pinimg.com/1200x/1.jpg',
      videoUrl: '',
      aspectRatio: 0.8,
      capturedAt: '2026-12-01T00:00:00.000Z',
    },
  ];

  const fresh = filterNewPins(incoming, new Set(['p2']), 1);
  assert.deepEqual(
    fresh.map((p) => p.pinterestPinId),
    ['p3']
  );
});

test('mapPinterestApiBoard and URL/aspect helpers reject unsafe inputs', () => {
  assert.equal(isSafeExternalUrl('https://i.pinimg.com/x.jpg', true), true);
  assert.equal(isSafeExternalUrl('http://insecure.example/x.jpg', true), false);
  assert.equal(isSafeExternalUrl('javascript:alert(1)', false), false);
  assert.equal(computeSafeAspectRatio(10000, 10), 4.0);
  assert.equal(computeSafeAspectRatio(10, 10000), 0.2);

  const board = mapPinterestApiBoard({
    id: 'board_42',
    name: 'Monochrome References',
    pin_count: 88,
    privacy: 'PUBLIC',
    media: { image_cover_url: 'https://i.pinimg.com/600x/board.jpg' },
  });
  assert.ok(board);
  assert.equal(board.id, 'board_42');
  assert.equal(board.pinCount, 88);
  assert.equal(board.coverImageUrl, 'https://i.pinimg.com/600x/board.jpg');
});
