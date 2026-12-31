import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  BLUEPRINT_LIMITS,
  type GalleryItem,
  type GalleryMediaType,
  type GalleryVisibility,
  type SiteProfile,
} from '../types/gallery';
import type { SpotifyPublicPayload } from '../types/spotify';
import { filterPublicFeed, sortUnifiedFeed } from './feedOrder';
import { normalizeSiteProfile, sanitizeProfileForSave } from './profileHelpers';

const PROFILE_COLLECTION = 'site_profile';
const PROFILE_DOC_ID = 'main';
const ITEMS_COLLECTION = 'gallery_items';
const LISTENING_COLLECTION = 'site_listening';
const LISTENING_DOC_ID = 'main';

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  return tags
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim().slice(0, BLUEPRINT_LIMITS.tagMax))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.maxTags);
}

function clampAspectRatio(val: unknown): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : 0.75;
  return Math.min(4.0, Math.max(0.2, Number(num.toFixed(3))));
}

function generateValidDocId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now()}_${randomPart}`;
}

function normalizeGalleryDoc(id: string, raw: Record<string, unknown>): GalleryItem | null {
  const rawType = raw.type;
  if (rawType !== 'photo' && rawType !== 'pinterest_pin') {
    return null;
  }

  return {
    id,
    type: rawType,
    visibility: raw.visibility === 'draft' ? 'draft' : 'published',
    title: typeof raw.title === 'string' ? raw.title : '',
    caption: typeof raw.caption === 'string' ? raw.caption : '',
    imageUrl: typeof raw.imageUrl === 'string' ? raw.imageUrl : '',
    mediaType: raw.mediaType === 'video' ? 'video' : 'image',
    videoUrl: typeof raw.videoUrl === 'string' ? raw.videoUrl : '',
    aspectRatio: clampAspectRatio(raw.aspectRatio),
    location: typeof raw.location === 'string' ? raw.location : '',
    cameraInfo: typeof raw.cameraInfo === 'string' ? raw.cameraInfo : '',
    pinterestPinId: typeof raw.pinterestPinId === 'string' ? raw.pinterestPinId : '',
    pinterestUrl: typeof raw.pinterestUrl === 'string' ? raw.pinterestUrl : '',
    sourceUrl: typeof raw.sourceUrl === 'string' ? raw.sourceUrl : '',
    boardId: typeof raw.boardId === 'string' ? raw.boardId : '',
    boardName: typeof raw.boardName === 'string' ? raw.boardName : '',
    capturedAt: typeof raw.capturedAt === 'string' ? raw.capturedAt.slice(0, 40) : '',
    sortOrder: typeof raw.sortOrder === 'number' && Number.isFinite(raw.sortOrder) ? raw.sortOrder : 0,
    tags: sanitizeTags(raw.tags),
    ownerId: typeof raw.ownerId === 'string' ? raw.ownerId : '',
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export async function fetchSiteProfile(): Promise<SiteProfile> {
  const docPath = `${PROFILE_COLLECTION}/${PROFILE_DOC_ID}`;
  try {
    const snap = await getDoc(doc(db, PROFILE_COLLECTION, PROFILE_DOC_ID));
    if (!snap.exists()) {
      return normalizeSiteProfile(null);
    }
    return normalizeSiteProfile(snap.data() as Partial<SiteProfile>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

export async function saveSiteProfile(profile: SiteProfile): Promise<void> {
  const docPath = `${PROFILE_COLLECTION}/${PROFILE_DOC_ID}`;
  const clean = sanitizeProfileForSave(profile);
  const payload = {
    ...clean,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, PROFILE_COLLECTION, PROFILE_DOC_ID), payload, { merge: false });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

/**
 * Fetches published gallery items for public visitors.
 * Explicitly filters `where('visibility', '==', 'published')` to match Firestore Pillar 8 list rules.
 */
export async function fetchPublicGalleryItems(): Promise<GalleryItem[]> {
  try {
    const q = query(
      collection(db, ITEMS_COLLECTION),
      where('visibility', '==', 'published'),
      limit(380)
    );
    const snapshot = await getDocs(q);
    const items = snapshot.docs
      .map((d) => normalizeGalleryDoc(d.id, d.data() as Record<string, unknown>))
      .filter((item): item is GalleryItem => item !== null);
    return filterPublicFeed(items);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, ITEMS_COLLECTION);
  }
}

/**
 * Fetches all gallery items (published + drafts) for the authenticated owner in /admin.
 */
export async function fetchAllGalleryItemsForAdmin(): Promise<GalleryItem[]> {
  try {
    const q = query(collection(db, ITEMS_COLLECTION), limit(420));
    const snapshot = await getDocs(q);
    const items = snapshot.docs
      .map((d) => normalizeGalleryDoc(d.id, d.data() as Record<string, unknown>))
      .filter((item): item is GalleryItem => item !== null);
    return sortUnifiedFeed(items);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, ITEMS_COLLECTION);
  }
}

export interface CreateGalleryItemInput {
  id?: string;
  type: 'photo' | 'pinterest_pin';
  visibility: GalleryVisibility;
  title?: string;
  caption?: string;
  imageUrl?: string;
  mediaType?: GalleryMediaType;
  videoUrl?: string;
  aspectRatio?: number;
  location?: string;
  cameraInfo?: string;
  pinterestPinId?: string;
  pinterestUrl?: string;
  sourceUrl?: string;
  boardId?: string;
  boardName?: string;
  capturedAt?: string;
  sortOrder?: number;
  tags?: string[];
}

export async function createGalleryItem(input: CreateGalleryItemInput): Promise<GalleryItem> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sessão administrativa necessária para publicar.');
  }

  const rawId =
    input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(input.id)
      ? input.id
      : generateValidDocId(input.type === 'pinterest_pin' ? 'pin' : 'ph');

  const cleanPinId = sanitizeString(input.pinterestPinId, BLUEPRINT_LIMITS.pinterestPinIdMax);
  const safePinId = BLUEPRINT_LIMITS.pinterestPinIdPattern.test(cleanPinId) ? cleanPinId : '';

  // Never fabricate a date for Pinterest Pins when API omits `created_at`
  const capturedAt =
    typeof input.capturedAt === 'string' && input.capturedAt.trim().length >= 10
      ? input.capturedAt.trim().slice(0, 40)
      : input.type === 'photo'
      ? new Date().toISOString()
      : '';

  const sortOrder =
    typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
      ? Math.min(1_000_000, Math.max(0, Math.round(input.sortOrder)))
      : 0;

  const mediaType: GalleryMediaType = input.mediaType === 'video' ? 'video' : 'image';

  const payload = {
    type: input.type,
    visibility: input.visibility,
    title: sanitizeString(input.title, BLUEPRINT_LIMITS.titleMax),
    caption: sanitizeString(input.caption, BLUEPRINT_LIMITS.captionMax),
    imageUrl: sanitizeString(input.imageUrl, BLUEPRINT_LIMITS.imageUrlMax),
    mediaType,
    videoUrl: sanitizeString(input.videoUrl, BLUEPRINT_LIMITS.videoUrlMax),
    aspectRatio: clampAspectRatio(input.aspectRatio),
    location: sanitizeString(input.location, BLUEPRINT_LIMITS.locationMax),
    cameraInfo: sanitizeString(input.cameraInfo, BLUEPRINT_LIMITS.cameraInfoMax),
    pinterestPinId: safePinId,
    pinterestUrl: sanitizeString(input.pinterestUrl, BLUEPRINT_LIMITS.urlMax),
    sourceUrl: sanitizeString(input.sourceUrl, BLUEPRINT_LIMITS.urlMax),
    boardId: sanitizeString(input.boardId, BLUEPRINT_LIMITS.boardIdMax),
    boardName: sanitizeString(input.boardName, BLUEPRINT_LIMITS.boardNameMax),
    capturedAt,
    sortOrder,
    tags: sanitizeTags(input.tags),
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const docPath = `${ITEMS_COLLECTION}/${rawId}`;
  try {
    await setDoc(doc(db, ITEMS_COLLECTION, rawId), payload);
    return { id: rawId, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export interface UpdateGalleryItemInput {
  visibility?: GalleryVisibility;
  title?: string;
  caption?: string;
  imageUrl?: string;
  mediaType?: GalleryMediaType;
  videoUrl?: string;
  aspectRatio?: number;
  location?: string;
  cameraInfo?: string;
  pinterestUrl?: string;
  sourceUrl?: string;
  boardId?: string;
  boardName?: string;
  capturedAt?: string;
  sortOrder?: number;
  tags?: string[];
}

export async function updateGalleryItem(
  itemId: string,
  updates: UpdateGalleryItemInput
): Promise<void> {
  const docPath = `${ITEMS_COLLECTION}/${itemId}`;
  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (updates.visibility !== undefined) patch.visibility = updates.visibility;
  if (updates.title !== undefined) patch.title = sanitizeString(updates.title, BLUEPRINT_LIMITS.titleMax);
  if (updates.caption !== undefined) patch.caption = sanitizeString(updates.caption, BLUEPRINT_LIMITS.captionMax);
  if (updates.imageUrl !== undefined) patch.imageUrl = sanitizeString(updates.imageUrl, BLUEPRINT_LIMITS.imageUrlMax);
  if (updates.mediaType !== undefined) patch.mediaType = updates.mediaType === 'video' ? 'video' : 'image';
  if (updates.videoUrl !== undefined) patch.videoUrl = sanitizeString(updates.videoUrl, BLUEPRINT_LIMITS.videoUrlMax);
  if (updates.aspectRatio !== undefined) patch.aspectRatio = clampAspectRatio(updates.aspectRatio);
  if (updates.location !== undefined) patch.location = sanitizeString(updates.location, BLUEPRINT_LIMITS.locationMax);
  if (updates.cameraInfo !== undefined) patch.cameraInfo = sanitizeString(updates.cameraInfo, BLUEPRINT_LIMITS.cameraInfoMax);
  if (updates.pinterestUrl !== undefined) patch.pinterestUrl = sanitizeString(updates.pinterestUrl, BLUEPRINT_LIMITS.urlMax);
  if (updates.sourceUrl !== undefined) patch.sourceUrl = sanitizeString(updates.sourceUrl, BLUEPRINT_LIMITS.urlMax);
  if (updates.boardId !== undefined) patch.boardId = sanitizeString(updates.boardId, BLUEPRINT_LIMITS.boardIdMax);
  if (updates.boardName !== undefined) patch.boardName = sanitizeString(updates.boardName, BLUEPRINT_LIMITS.boardNameMax);
  if (updates.capturedAt !== undefined) {
    patch.capturedAt = sanitizeString(updates.capturedAt, 40);
  }
  if (updates.sortOrder !== undefined && Number.isFinite(updates.sortOrder)) {
    patch.sortOrder = Math.min(1_000_000, Math.max(0, Math.round(updates.sortOrder)));
  }
  if (updates.tags !== undefined) patch.tags = sanitizeTags(updates.tags);

  try {
    await updateDoc(doc(db, ITEMS_COLLECTION, itemId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteGalleryItem(itemId: string): Promise<void> {
  const docPath = `${ITEMS_COLLECTION}/${itemId}`;
  try {
    await deleteDoc(doc(db, ITEMS_COLLECTION, itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function deleteGalleryItemsByIds(itemIds: string[]): Promise<number> {
  const uniqueIds = Array.from(
    new Set(itemIds.filter((id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)))
  );
  if (uniqueIds.length === 0) return 0;

  const CHUNK_SIZE = 400;
  try {
    for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.delete(doc(db, ITEMS_COLLECTION, id));
      }
      await batch.commit();
    }
    return uniqueIds.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, ITEMS_COLLECTION);
  }
}

export async function savePublicSpotifyListeningToFirestore(
  payload: SpotifyPublicPayload
): Promise<void> {
  const docPath = `${LISTENING_COLLECTION}/${LISTENING_DOC_ID}`;
  const serialized = JSON.stringify(payload);
  if (serialized.length < 2 || serialized.length > 250000) {
    return;
  }
  try {
    await setDoc(
      doc(db, LISTENING_COLLECTION, LISTENING_DOC_ID),
      {
        payloadJson: serialized,
        updatedAt: serverTimestamp(),
      },
      { merge: false }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function fetchPublicSpotifyListeningFromFirestore(): Promise<SpotifyPublicPayload | null> {
  const docPath = `${LISTENING_COLLECTION}/${LISTENING_DOC_ID}`;
  try {
    const snap = await getDoc(doc(db, LISTENING_COLLECTION, LISTENING_DOC_ID));
    if (!snap.exists()) return null;
    const raw = snap.data()?.payloadJson;
    if (typeof raw !== 'string' || !raw) return null;
    const parsed = JSON.parse(raw) as Partial<SpotifyPublicPayload>;
    if (!parsed || !parsed.taste || !Array.isArray(parsed.playlists)) return null;
    return {
      hasData: Boolean(parsed.hasData),
      profileUrl: typeof parsed.profileUrl === 'string' ? parsed.profileUrl : '',
      taste: parsed.taste,
      playlists: parsed.playlists,
      lastTasteSyncAt: typeof parsed.lastTasteSyncAt === 'string' ? parsed.lastTasteSyncAt : '',
      lastPlaylistsSyncAt:
        typeof parsed.lastPlaylistsSyncAt === 'string' ? parsed.lastPlaylistsSyncAt : '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}
