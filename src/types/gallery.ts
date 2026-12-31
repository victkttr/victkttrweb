export type GalleryItemType = 'photo' | 'pinterest_pin';
export type GalleryVisibility = 'published' | 'draft';
export type GalleryMediaType = 'image' | 'video';

export type FeedColumnPreset = 'compact' | 'balanced' | 'editorial';
export type PinOrderMode = 'chronological' | 'random';

export interface ProfileExternalLink {
  label: string;
  url: string;
}

export interface SiteProfile {
  handle: string;
  displayName: string;
  bio: string;
  headerNote: string;
  aboutDescription: string;
  avatarUrl: string;
  instagramHandle: string;
  pinterestHandle: string;
  externalLinks: ProfileExternalLink[];
  feedColumns: FeedColumnPreset;
  showHoverTitles: boolean;
  showFooterInstagram: boolean;
  pinOrderMode: PinOrderMode;
  pinShuffleSeed: number;
  lastPinterestSyncAt: string;
  updatedAt?: unknown;
}

export interface GalleryItem {
  id: string;
  type: GalleryItemType;
  visibility: GalleryVisibility;
  title: string;
  caption: string;
  imageUrl: string;
  mediaType: GalleryMediaType;
  videoUrl: string;
  aspectRatio: number;
  location: string;
  cameraInfo: string;
  pinterestPinId: string;
  pinterestUrl: string;
  sourceUrl: string;
  boardId: string;
  boardName: string;
  capturedAt: string;
  sortOrder: number;
  tags: string[];
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PinterestBoardSummary {
  id: string;
  name: string;
  description: string;
  pinCount: number;
  privacy: string;
  coverImageUrl: string;
  ownerUsername?: string;
}

export interface PinterestImportedPin {
  pinterestPinId: string;
  pinterestUrl: string;
  sourceUrl: string;
  boardId: string;
  boardName: string;
  title: string;
  description: string;
  mediaType: GalleryMediaType;
  imageUrl: string;
  videoUrl: string;
  aspectRatio: number;
  capturedAt: string;
}

export interface PinterestBoardImportError {
  boardId: string;
  boardName: string;
  error: string;
}

export interface PinterestImportResult {
  pins: PinterestImportedPin[];
  boardsScanned: number;
  pagesFetched: number;
  syncedAt: string;
  boardErrors: PinterestBoardImportError[];
}

export interface PinterestConnectionStatus {
  configured: boolean;
  hasClientId: boolean;
  hasClientSecret: boolean;
  hasApiBaseEnv: boolean;
  connected: boolean;
  apiBase: string;
  isSandbox: boolean;
  redirectUri: string;
  requestedScopes: string[];
  grantedScopes: string[];
  username: string;
  profileImage: string;
  accountType: string;
  selectedBoardIds: string[];
  connectedAt: string;
  lastSyncAt: string;
  tokenExpiresAt: string;
  hasRefreshToken: boolean;
}

export interface SemanticSearchHit {
  id: string;
  score: number;
}

export interface GroundedSource {
  url: string;
  title?: string;
}

export const BLUEPRINT_LIMITS = {
  handleMax: 40,
  handlePattern: /^[a-zA-Z0-9._-]+$/,
  displayNameMax: 80,
  bioMax: 280,
  headerNoteMax: 120,
  aboutDescriptionMax: 500,
  externalLinkLabelMax: 40,
  externalLinkUrlMax: 300,
  maxExternalLinks: 5,
  urlMax: 500,
  imageUrlMax: 1000,
  videoUrlMax: 1000,
  socialHandleMax: 40,
  socialHandlePattern: /^[a-zA-Z0-9._]*$/,
  pinterestHandlePattern: /^[a-zA-Z0-9._-]*$/,
  titleMax: 160,
  captionMax: 1000,
  locationMax: 120,
  cameraInfoMax: 120,
  pinterestPinIdMax: 64,
  pinterestPinIdPattern: /^[a-zA-Z0-9_-]*$/,
  boardIdMax: 64,
  boardNameMax: 120,
  maxTags: 10,
  tagMax: 40,
  maxPinterestPins: 300,
} as const;

export const DEFAULT_SITE_PROFILE: SiteProfile = {
  handle: 'victkttr',
  displayName: 'Victor Braga',
  bio: '11:11 · "Salmos 28:7"',
  headerNote: '',
  aboutDescription:
    'Espaço digital pessoal dedicado à fotografia, referências visuais e curadoria cotidiana.',
  avatarUrl: '',
  instagramHandle: 'victkttr',
  pinterestHandle: '',
  externalLinks: [],
  feedColumns: 'compact',
  showHoverTitles: true,
  showFooterInstagram: true,
  pinOrderMode: 'chronological',
  pinShuffleSeed: 0,
  lastPinterestSyncAt: '',
};
