// Vercel Node.js ESM Serverless Function bundle (tracked in git; regenerate via `npm run build:api`).

// server/app.ts
import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import multer from "multer";

// server/auth.ts
import { createRemoteJWKSet, jwtVerify } from "jose";

// firebase-applet-config.json
var firebase_applet_config_default = {
  projectId: "ethereal-instrument-nvk22",
  appId: "1:432379901449:web:437a7aaf9f6f44ec156ad8",
  apiKey: "AIzaSyAp-M4nIZ9YnFHDOqGpm3tSluYVfAsrsJU",
  authDomain: "ethereal-instrument-nvk22.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-86d8dc39-d4e4-4b61-ab85-0c4b4e8d865a",
  storageBucket: "ethereal-instrument-nvk22.firebasestorage.app",
  messagingSenderId: "432379901449",
  measurementId: "",
  oAuthClientId: "432379901449-vr0m9v6l5vcnau8a1debrmabuh5btd1p.apps.googleusercontent.com",
  recaptchaSiteKey: ""
};

// server/auth.ts
var FIREBASE_JWKS_URL = new URL(
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
);
var JWKS = createRemoteJWKSet(FIREBASE_JWKS_URL);
function loadFirebaseProjectId() {
  const envProjectId = (process.env["FIREBASE_PROJECT_ID"] || "").trim();
  if (envProjectId) return envProjectId;
  return typeof firebase_applet_config_default.projectId === "string" ? firebase_applet_config_default.projectId.trim() : "";
}
var FIREBASE_PROJECT_ID = loadFirebaseProjectId();
var PRIMARY_OWNER_EMAIL = "victorhugo.jesusbraga01@gmail.com";
var configuredAdminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
var ALLOWED_ADMIN_EMAILS = new Set(
  [PRIMARY_OWNER_EMAIL, configuredAdminEmail].filter(Boolean)
);
async function verifyAdminIdToken(idToken) {
  if (!idToken || !FIREBASE_PROJECT_ID) return null;
  try {
    const { payload } = await jwtVerify(idToken, JWKS, {
      issuer: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
      audience: FIREBASE_PROJECT_ID,
      algorithms: ["RS256"]
    });
    const uid = typeof payload.sub === "string" ? payload.sub : "";
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    const emailVerified = payload.email_verified === true;
    if (!uid || !email || !emailVerified) return null;
    if (!ALLOWED_ADMIN_EMAILS.has(email)) return null;
    return { uid, email, emailVerified };
  } catch {
    return null;
  }
}
async function requireAdminAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Autentica\xE7\xE3o administrativa obrigat\xF3ria." });
    return;
  }
  const token = authHeader.slice("Bearer ".length).trim();
  const verified = await verifyAdminIdToken(token);
  if (!verified) {
    res.status(403).json({ error: "Acesso negado. Conta sem permiss\xE3o administrativa." });
    return;
  }
  req.adminUser = verified;
  next();
}

// server/pinterest.ts
import crypto from "node:crypto";

// src/types/gallery.ts
var BLUEPRINT_LIMITS = {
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
  imageUrlMax: 1e3,
  videoUrlMax: 1e3,
  socialHandleMax: 40,
  socialHandlePattern: /^[a-zA-Z0-9._]*$/,
  pinterestHandlePattern: /^[a-zA-Z0-9._-]*$/,
  titleMax: 160,
  captionMax: 1e3,
  locationMax: 120,
  cameraInfoMax: 120,
  pinterestPinIdMax: 64,
  pinterestPinIdPattern: /^[a-zA-Z0-9_-]*$/,
  boardIdMax: 64,
  boardNameMax: 120,
  maxTags: 10,
  tagMax: 40,
  maxPinterestPins: 300
};

// src/lib/pinterestMapper.ts
var MAX_PINTEREST_PINS = BLUEPRINT_LIMITS.maxPinterestPins;
var PINTEREST_PIN_BASE_URL = "https://www.pinterest.com/pin";
function isSafeExternalUrl(raw, httpsOnly = false) {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (httpsOnly) return parsed.protocol === "https:";
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
function sanitizePinId(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  const cleaned = String(raw).trim();
  if (!cleaned || cleaned.length > BLUEPRINT_LIMITS.pinterestPinIdMax) return "";
  return BLUEPRINT_LIMITS.pinterestPinIdPattern.test(cleaned) ? cleaned : "";
}
function computeSafeAspectRatio(width, height, fallback = 0.75) {
  if (typeof width === "number" && typeof height === "number" && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    const raw = width / height;
    return Math.min(4, Math.max(0.2, Number(raw.toFixed(3))));
  }
  return fallback;
}
var PREFERRED_IMAGE_KEYS = ["1200x", "originals", "736x", "600x", "564x", "400x300", "150x150"];
function selectBestVariantFromMap(images) {
  if (!images || typeof images !== "object") return null;
  for (const key of PREFERRED_IMAGE_KEYS) {
    const variant = images[key];
    if (variant && isSafeExternalUrl(variant.url, true)) {
      return {
        url: variant.url.trim(),
        width: variant.width,
        height: variant.height
      };
    }
  }
  let best = null;
  for (const variant of Object.values(images)) {
    if (!variant || !isSafeExternalUrl(variant.url, true)) continue;
    if (!best || (variant.width ?? 0) > (best.width ?? 0)) {
      best = {
        url: variant.url.trim(),
        width: variant.width,
        height: variant.height
      };
    }
  }
  return best;
}
function pickBestPinImage(media) {
  if (!media) return { imageUrl: "" };
  const direct = selectBestVariantFromMap(media.images);
  if (direct) {
    return {
      imageUrl: direct.url.slice(0, BLUEPRINT_LIMITS.imageUrlMax),
      width: direct.width,
      height: direct.height
    };
  }
  if (isSafeExternalUrl(media.cover_image_url, true)) {
    return {
      imageUrl: media.cover_image_url.trim().slice(0, BLUEPRINT_LIMITS.imageUrlMax)
    };
  }
  if (Array.isArray(media.items)) {
    for (const item of media.items) {
      const carouselImg = selectBestVariantFromMap(item?.images);
      if (carouselImg) {
        return {
          imageUrl: carouselImg.url.slice(0, BLUEPRINT_LIMITS.imageUrlMax),
          width: carouselImg.width,
          height: carouselImg.height
        };
      }
    }
  }
  return { imageUrl: "" };
}
var PREFERRED_VIDEO_KEYS = ["V_720P", "V_EXP7", "V_EXP6", "V_EXP5", "V_EXP4", "V_EXP3"];
function isDirectMp4Url(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.pathname.toLowerCase().endsWith(".mp4");
  } catch {
    return false;
  }
}
function pickBestPinVideo(media) {
  if (!media?.video_list || typeof media.video_list !== "object") {
    return { videoUrl: "" };
  }
  for (const key of PREFERRED_VIDEO_KEYS) {
    const variant = media.video_list[key];
    if (variant && isSafeExternalUrl(variant.url, true) && isDirectMp4Url(variant.url)) {
      return {
        videoUrl: variant.url.trim().slice(0, BLUEPRINT_LIMITS.videoUrlMax),
        width: variant.width,
        height: variant.height
      };
    }
  }
  let best = null;
  for (const variant of Object.values(media.video_list)) {
    if (!variant || !isSafeExternalUrl(variant.url, true) || !isDirectMp4Url(variant.url)) {
      continue;
    }
    if (!best || (variant.width ?? 0) > (best.width ?? 0)) {
      best = {
        url: variant.url.trim(),
        width: variant.width,
        height: variant.height
      };
    }
  }
  if (best) {
    return {
      videoUrl: best.url.slice(0, BLUEPRINT_LIMITS.videoUrlMax),
      width: best.width,
      height: best.height
    };
  }
  return { videoUrl: "" };
}
function mapPinterestApiBoard(raw) {
  const id = sanitizePinId(raw.id);
  if (!id) return null;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 120) : "Board sem t\xEDtulo";
  const description = typeof raw.description === "string" ? raw.description.trim().slice(0, 300) : "";
  const pinCount = typeof raw.pin_count === "number" && Number.isFinite(raw.pin_count) ? Math.max(0, raw.pin_count) : 0;
  const privacy = typeof raw.privacy === "string" ? raw.privacy.toUpperCase() : "PUBLIC";
  let coverImageUrl = "";
  if (isSafeExternalUrl(raw.media?.image_cover_url, true)) {
    coverImageUrl = raw.media.image_cover_url.trim();
  } else if (Array.isArray(raw.media?.pin_thumbnail_urls)) {
    const firstValid = raw.media.pin_thumbnail_urls.find((u) => isSafeExternalUrl(u, true));
    if (firstValid) coverImageUrl = firstValid.trim();
  }
  const ownerUsername = typeof raw.owner?.username === "string" ? raw.owner.username.trim().slice(0, 40) : "";
  return {
    id,
    name,
    description,
    pinCount,
    privacy,
    coverImageUrl,
    ownerUsername: ownerUsername || void 0
  };
}
function normalizePinTimestamp(rawDate) {
  if (typeof rawDate !== "string") return "";
  const trimmed = rawDate.trim();
  if (trimmed.length < 10) return "";
  const isoNoZone = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed);
  const candidate = isoNoZone ? `${trimmed}Z` : trimmed;
  const parsed = Date.parse(candidate);
  if (!Number.isFinite(parsed)) return "";
  return new Date(parsed).toISOString();
}
function mapPinterestApiPin(raw, boardNameById = /* @__PURE__ */ new Map()) {
  const pinId = sanitizePinId(raw.id);
  if (!pinId) return null;
  const rawMediaType = typeof raw.media?.media_type === "string" ? raw.media.media_type.toLowerCase() : "";
  const isVideo = rawMediaType.includes("video");
  const mediaType = isVideo ? "video" : "image";
  const bestImage = pickBestPinImage(raw.media);
  const bestVideo = isVideo ? pickBestPinVideo(raw.media) : { videoUrl: "" };
  if (!bestImage.imageUrl && !bestVideo.videoUrl) {
    return null;
  }
  const width = bestImage.width ?? bestVideo.width;
  const height = bestImage.height ?? bestVideo.height;
  const aspectRatio = computeSafeAspectRatio(width, height, isVideo ? 0.5625 : 0.75);
  const boardId = sanitizePinId(raw.board_id);
  const boardName = (boardNameById.get(boardId) ?? "").trim().slice(0, BLUEPRINT_LIMITS.boardNameMax);
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, BLUEPRINT_LIMITS.titleMax) : "";
  const rawDesc = typeof raw.description === "string" && raw.description.trim() || typeof raw.alt_text === "string" && raw.alt_text.trim() || "";
  const description = rawDesc.slice(0, BLUEPRINT_LIMITS.captionMax);
  const sourceUrl = isSafeExternalUrl(raw.link, false) ? raw.link.trim().slice(0, BLUEPRINT_LIMITS.urlMax) : "";
  return {
    pinterestPinId: pinId,
    pinterestUrl: `${PINTEREST_PIN_BASE_URL}/${encodeURIComponent(pinId)}/`,
    sourceUrl,
    boardId,
    boardName,
    title,
    description,
    mediaType,
    imageUrl: bestImage.imageUrl,
    videoUrl: bestVideo.videoUrl,
    aspectRatio,
    capturedAt: normalizePinTimestamp(raw.created_at)
  };
}
function dedupeAndSortPins(pins, limit = MAX_PINTEREST_PINS) {
  const byId = /* @__PURE__ */ new Map();
  for (const pin of pins) {
    if (!pin.pinterestPinId) continue;
    if (!byId.has(pin.pinterestPinId)) {
      byId.set(pin.pinterestPinId, pin);
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const timeA = Date.parse(a.capturedAt) || 0;
    const timeB = Date.parse(b.capturedAt) || 0;
    if (timeB !== timeA) return timeB - timeA;
    return a.pinterestPinId.localeCompare(b.pinterestPinId);
  }).slice(0, Math.max(0, limit));
}

// server/serverStore.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var KV_PREFIX = "victkttr:";
function isVercelRuntime() {
  return process.env["VERCEL"] === "1" || Boolean(process.env["VERCEL_ENV"]);
}
function getWritableDataDir() {
  const override = process.env["VICTKTTR_DATA_DIR"]?.trim();
  if (override) {
    return path.resolve(override);
  }
  if (isVercelRuntime()) {
    return path.join(os.tmpdir(), "victkttr-data");
  }
  return path.resolve(process.cwd(), "data");
}
function getBundledReadOnlyDataDir() {
  return path.resolve(process.cwd(), "data");
}
function getKvConfig() {
  const url = (process.env["KV_REST_API_URL"] || process.env["UPSTASH_REDIS_REST_URL"] || "").trim().replace(/\/+$/, "");
  const token = (process.env["KV_REST_API_TOKEN"] || process.env["UPSTASH_REDIS_REST_TOKEN"] || "").trim();
  if (!url || !token) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
  } catch {
    return null;
  }
  return { url, token };
}
async function kvCommand(args) {
  const kv = getKvConfig();
  if (!kv) return null;
  const res = await fetch(kv.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${kv.token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8e3)
  });
  if (!res.ok) {
    throw new Error(`KV store HTTP ${res.status}`);
  }
  const data = await res.json().catch(() => ({}));
  return data.result ?? null;
}
function resolveSafeFilePath(dir, fileName) {
  if (!/^[a-zA-Z0-9._-]{1,120}$/.test(fileName) || fileName.includes("..")) {
    return null;
  }
  const resolved = path.resolve(dir, fileName);
  if (!resolved.startsWith(dir + path.sep)) {
    return null;
  }
  return resolved;
}
function ensureDirSafe(dir) {
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return true;
  } catch {
    return false;
  }
}
async function readStoreText(fileName) {
  const kv = getKvConfig();
  if (kv) {
    try {
      const result = await kvCommand(["GET", `${KV_PREFIX}${fileName}`]);
      if (typeof result === "string" && result.length > 0) {
        return result;
      }
    } catch {
    }
  }
  const writableDir = getWritableDataDir();
  const writablePath = resolveSafeFilePath(writableDir, fileName);
  if (writablePath && fs.existsSync(writablePath)) {
    try {
      return fs.readFileSync(writablePath, "utf8");
    } catch {
    }
  }
  if (isVercelRuntime() && !process.env["VICTKTTR_DATA_DIR"]) {
    const bundledDir = getBundledReadOnlyDataDir();
    const bundledPath = resolveSafeFilePath(bundledDir, fileName);
    if (bundledPath && fs.existsSync(bundledPath)) {
      try {
        return fs.readFileSync(bundledPath, "utf8");
      } catch {
      }
    }
  }
  return null;
}
async function writeStoreText(fileName, content) {
  const kv = getKvConfig();
  if (kv) {
    try {
      await kvCommand(["SET", `${KV_PREFIX}${fileName}`, content]);
    } catch (err) {
      console.error(`KV write failed for ${fileName}:`, err);
    }
  }
  const writableDir = getWritableDataDir();
  const writablePath = resolveSafeFilePath(writableDir, fileName);
  if (!writablePath) return;
  if (ensureDirSafe(writableDir)) {
    try {
      fs.writeFileSync(writablePath, content, { encoding: "utf8", mode: 384 });
    } catch (err) {
      if (!kv) {
        console.error(`Disk write failed for ${fileName}:`, err);
      }
    }
  }
}
async function deleteStoreText(fileName) {
  const kv = getKvConfig();
  if (kv) {
    try {
      await kvCommand(["DEL", `${KV_PREFIX}${fileName}`]);
    } catch {
    }
  }
  const writableDir = getWritableDataDir();
  const writablePath = resolveSafeFilePath(writableDir, fileName);
  if (writablePath && fs.existsSync(writablePath)) {
    try {
      fs.unlinkSync(writablePath);
    } catch {
    }
  }
}
async function readPublicFirestoreJsonField(collectionId, documentId, fieldName) {
  const projectId = process.env["FIREBASE_PROJECT_ID"]?.trim() || firebase_applet_config_default.projectId || "";
  const databaseId = process.env["FIREBASE_DATABASE_ID"]?.trim() || firebase_applet_config_default.firestoreDatabaseId || "(default)";
  if (!projectId) return null;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(collectionId) || !/^[a-zA-Z0-9_-]{1,64}$/.test(documentId)) {
    return null;
  }
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(
    collectionId
  )}/${encodeURIComponent(documentId)}`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(6e3)
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const value = data?.fields?.[fieldName]?.stringValue;
    return typeof value === "string" && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

// server/pinterest.ts
var CONNECTION_STORE_KEY = "pinterest-connection.enc";
var PINTEREST_AUTHORIZE_URL = "https://www.pinterest.com/oauth/";
var PINTEREST_ALLOWED_API_BASES = /* @__PURE__ */ new Set([
  "https://api.pinterest.com/v5",
  "https://api-sandbox.pinterest.com/v5"
]);
var PINTEREST_READ_ONLY_SCOPES = ["boards:read", "pins:read"];
var STATE_COOKIE_NAME = "oauth_state_nonce";
var PINTEREST_CONN_COOKIE_NAME = "victkttr_pt_conn";
var STATE_TTL_MS = 10 * 60 * 1e3;
var MAX_USED_STATES = 500;
var REFRESH_BUFFER_MS = 5 * 60 * 1e3;
var globalStore = globalThis;
var usedStateJtis = globalStore.__pinterestUsedStateJtis ??= /* @__PURE__ */ new Map();
function normalizeOriginUrl(raw) {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}
function getAppUrl() {
  const explicit = normalizeOriginUrl(process.env["APP_URL"] || "");
  if (explicit) return explicit;
  const vercelProd = normalizeOriginUrl(process.env["VERCEL_PROJECT_PRODUCTION_URL"] || "");
  if (vercelProd) return vercelProd;
  const vercelUrl = normalizeOriginUrl(process.env["VERCEL_URL"] || "");
  if (vercelUrl) return vercelUrl;
  return "http://localhost:3000";
}
function getRedirectUri(callbackPath = "/auth/callback") {
  return `${getAppUrl()}${callbackPath}`;
}
function getPinterestApiBase() {
  const raw = (process.env["PINTEREST_API_BASE"] || "").trim().replace(/\/+$/, "");
  if (!raw) return "https://api.pinterest.com/v5";
  if (raw === "https://api.pinterest.com") return "https://api.pinterest.com/v5";
  if (raw === "https://api-sandbox.pinterest.com") return "https://api-sandbox.pinterest.com/v5";
  if (PINTEREST_ALLOWED_API_BASES.has(raw)) {
    return raw;
  }
  return "https://api.pinterest.com/v5";
}
function getPinterestEnvStatus() {
  const hasClientId = Boolean(process.env["PINTEREST_CLIENT_ID"]?.trim());
  const hasClientSecret = Boolean(process.env["PINTEREST_CLIENT_SECRET"]?.trim());
  const hasApiBaseEnv = Boolean(process.env["PINTEREST_API_BASE"]?.trim());
  return {
    hasClientId,
    hasClientSecret,
    hasApiBaseEnv,
    configured: hasClientId && hasClientSecret
  };
}
function getEncryptionKey() {
  const secret = process.env["PINTEREST_CLIENT_SECRET"]?.trim();
  if (secret) {
    return crypto.createHash("sha256").update(`${secret}:victkttr-pinterest-v5`).digest();
  }
  if (!globalStore.__pinterestEphemeralKey) {
    globalStore.__pinterestEphemeralKey = crypto.randomBytes(32);
  }
  return globalStore.__pinterestEphemeralKey;
}
function encryptPayload(plaintext) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString("base64"),
    tag: authTag.toString("base64"),
    data: encrypted.toString("base64")
  });
}
function decryptPayload(encoded) {
  try {
    const parsed = JSON.parse(encoded);
    if (parsed.v !== 1 || !parsed.iv || !parsed.tag || !parsed.data) return null;
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(parsed.iv, "base64")
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, "base64"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, "base64")),
      decipher.final()
    ]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}
function parseScopesList(rawScope) {
  if (!rawScope) return [];
  return Array.from(
    new Set(
      rawScope.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
    )
  );
}
function parseStoredConnection(rawEncrypted) {
  if (!rawEncrypted) return null;
  try {
    const decrypted = decryptPayload(rawEncrypted);
    if (!decrypted) return null;
    const parsed = JSON.parse(decrypted);
    if (!parsed.accessToken) return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken || "",
      tokenType: parsed.tokenType || "bearer",
      scope: parsed.scope || "",
      expiresAt: typeof parsed.expiresAt === "number" ? parsed.expiresAt : 0,
      refreshTokenExpiresAt: typeof parsed.refreshTokenExpiresAt === "number" ? parsed.refreshTokenExpiresAt : 0,
      username: parsed.username || "",
      profileImage: parsed.profileImage || "",
      accountType: parsed.accountType || "",
      selectedBoardIds: Array.isArray(parsed.selectedBoardIds) ? parsed.selectedBoardIds.filter((id) => typeof id === "string") : [],
      connectedAt: parsed.connectedAt || "",
      lastSyncAt: parsed.lastSyncAt || ""
    };
  } catch {
    return null;
  }
}
async function loadConnection(cookieBackup) {
  const fromStore = parseStoredConnection(await readStoreText(CONNECTION_STORE_KEY));
  if (fromStore) return fromStore;
  return parseStoredConnection(cookieBackup);
}
async function saveConnection(conn) {
  const encrypted = encryptPayload(JSON.stringify(conn));
  await writeStoreText(CONNECTION_STORE_KEY, encrypted);
  return encrypted;
}
async function disconnectPinterestAccount() {
  await deleteStoreText(CONNECTION_STORE_KEY);
}
async function saveSelectedBoardIds(boardIds, cookieBackup) {
  const conn = await loadConnection(cookieBackup);
  if (!conn) {
    throw new Error("Conecte sua conta Pinterest antes de salvar os boards selecionados.");
  }
  const cleanIds = Array.from(
    new Set(
      boardIds.map((id) => String(id).trim()).filter((id) => /^[a-zA-Z0-9_-]{1,64}$/.test(id))
    )
  ).slice(0, 100);
  conn.selectedBoardIds = cleanIds;
  const encryptedConnection = await saveConnection(conn);
  return { selectedBoardIds: cleanIds, encryptedConnection };
}
function sha256Hex(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}
function signStatePayload(encodedPayload) {
  return crypto.createHmac("sha256", getEncryptionKey()).update(`pt-oauth-state:${encodedPayload}`, "utf8").digest("base64url");
}
function pruneUsedStates(now) {
  for (const [key, exp] of usedStateJtis.entries()) {
    if (exp <= now) usedStateJtis.delete(key);
  }
  while (usedStateJtis.size >= MAX_USED_STATES) {
    const oldest = usedStateJtis.keys().next().value;
    if (!oldest) break;
    usedStateJtis.delete(oldest);
  }
}
function createPinterestOAuthState(adminUid) {
  const now = Date.now();
  pruneUsedStates(now);
  const nonce = crypto.randomBytes(32).toString("hex");
  const payload = {
    v: 1,
    uid: adminUid.slice(0, 128),
    nh: sha256Hex(nonce),
    exp: now + STATE_TTL_MS,
    jti: crypto.randomBytes(12).toString("hex")
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = signStatePayload(encodedPayload);
  return {
    state: `v1.${encodedPayload}.${signature}`,
    nonce
  };
}
function consumePinterestOAuthState(incomingState, cookieNonce) {
  if (!incomingState || !cookieNonce) return { valid: false };
  const parts = incomingState.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return { valid: false };
  const [, encodedPayload, incomingSig] = parts;
  if (!encodedPayload || !incomingSig) return { valid: false };
  const expectedSig = signStatePayload(encodedPayload);
  const sigA = Buffer.from(expectedSig, "utf8");
  const sigB = Buffer.from(incomingSig, "utf8");
  if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) {
    return { valid: false };
  }
  let payload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    );
  } catch {
    return { valid: false };
  }
  const now = Date.now();
  pruneUsedStates(now);
  if (payload.v !== 1 || typeof payload.exp !== "number" || payload.exp <= now || typeof payload.nh !== "string" || typeof payload.jti !== "string" || typeof payload.uid !== "string") {
    return { valid: false };
  }
  if (usedStateJtis.has(payload.jti)) {
    return { valid: false };
  }
  usedStateJtis.set(payload.jti, payload.exp);
  const expectedBuf = Buffer.from(payload.nh, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  const matched = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
  if (!matched) return { valid: false };
  return { valid: true, adminUid: payload.uid };
}
function buildPinterestAuthorizeUrl(adminUid) {
  const clientId = process.env["PINTEREST_CLIENT_ID"]?.trim();
  if (!clientId) {
    throw new Error("PINTEREST_CLIENT_ID n\xE3o configurado no servidor.");
  }
  const clientSecret = process.env["PINTEREST_CLIENT_SECRET"]?.trim();
  if (!clientSecret) {
    throw new Error("PINTEREST_CLIENT_SECRET n\xE3o configurado no servidor.");
  }
  const { state, nonce } = createPinterestOAuthState(adminUid);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri("/auth/callback"),
    response_type: "code",
    scope: PINTEREST_READ_ONLY_SCOPES.join(","),
    state
  });
  return {
    url: `${PINTEREST_AUTHORIZE_URL}?${params.toString()}`,
    nonce
  };
}
function getBasicAuthHeader() {
  const clientId = process.env["PINTEREST_CLIENT_ID"]?.trim() || "";
  const clientSecret = process.env["PINTEREST_CLIENT_SECRET"]?.trim() || "";
  if (!clientId || !clientSecret) {
    throw new Error(
      "Credenciais PINTEREST_CLIENT_ID e PINTEREST_CLIENT_SECRET n\xE3o configuradas no servidor."
    );
  }
  const encoded = Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64");
  return `Basic ${encoded}`;
}
async function exchangePinterestCodeForTokens(code, cookieBackup) {
  const apiBase = getPinterestApiBase();
  const tokenResp = await fetch(`${apiBase}/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: getBasicAuthHeader(),
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: getRedirectUri("/auth/callback"),
      continuous_refresh: "true"
    }),
    signal: AbortSignal.timeout(15e3)
  });
  const tokenData = await tokenResp.json().catch(() => ({}));
  if (!tokenResp.ok || !tokenData.access_token) {
    const detail = tokenData.message || tokenData.error_description || tokenData.error || `HTTP ${tokenResp.status}`;
    throw new Error(`Falha ao trocar c\xF3digo OAuth no Pinterest: ${detail}`);
  }
  const now = Date.now();
  const expiresInSec = typeof tokenData.expires_in === "number" ? tokenData.expires_in : 2592e3;
  const refreshExpiresInSec = typeof tokenData.refresh_token_expires_in === "number" ? tokenData.refresh_token_expires_in : 5184e3;
  const existing = await loadConnection(cookieBackup);
  const connection = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token || existing?.refreshToken || "",
    tokenType: tokenData.token_type || "bearer",
    scope: tokenData.scope || PINTEREST_READ_ONLY_SCOPES.join(","),
    expiresAt: now + expiresInSec * 1e3,
    refreshTokenExpiresAt: tokenData.refresh_token ? now + refreshExpiresInSec * 1e3 : existing?.refreshTokenExpiresAt || 0,
    username: existing?.username || "",
    profileImage: existing?.profileImage || "",
    accountType: existing?.accountType || "",
    selectedBoardIds: existing?.selectedBoardIds || [],
    connectedAt: new Date(now).toISOString(),
    lastSyncAt: existing?.lastSyncAt || ""
  };
  const encryptedConnection = await saveConnection(connection);
  return { connection, encryptedConnection };
}
async function refreshPinterestAccessToken(conn) {
  if (!conn.refreshToken) {
    throw new Error(
      "O token de acesso do Pinterest expirou e n\xE3o h\xE1 refresh token salvo. Reconecte sua conta Pinterest."
    );
  }
  if (conn.refreshTokenExpiresAt && conn.refreshTokenExpiresAt <= Date.now()) {
    throw new Error(
      "O refresh token do Pinterest expirou. Clique em Conectar Pinterest para autorizar novamente."
    );
  }
  const apiBase = getPinterestApiBase();
  const resp = await fetch(`${apiBase}/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: getBasicAuthHeader(),
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: conn.refreshToken,
      scope: PINTEREST_READ_ONLY_SCOPES.join(",")
    }),
    signal: AbortSignal.timeout(15e3)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) {
    const detail = data.message || data.error_description || data.error || `HTTP ${resp.status}`;
    throw new Error(`Falha ao renovar token do Pinterest (${detail}). Reconecte sua conta.`);
  }
  const now = Date.now();
  const expiresInSec = typeof data.expires_in === "number" ? data.expires_in : 2592e3;
  const refreshExpiresInSec = typeof data.refresh_token_expires_in === "number" ? data.refresh_token_expires_in : 5184e3;
  const updated = {
    ...conn,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || conn.refreshToken,
    scope: data.scope || conn.scope,
    expiresAt: now + expiresInSec * 1e3,
    refreshTokenExpiresAt: data.refresh_token ? now + refreshExpiresInSec * 1e3 : conn.refreshTokenExpiresAt
  };
  const encryptedConnection = await saveConnection(updated);
  return { connection: updated, encryptedConnection };
}
async function getValidAccessToken(cookieBackup) {
  const conn = await loadConnection(cookieBackup);
  if (!conn) {
    throw new Error("Conta Pinterest n\xE3o conectada. Clique em Conectar Pinterest primeiro.");
  }
  if (conn.expiresAt > 0 && conn.expiresAt - Date.now() <= REFRESH_BUFFER_MS) {
    const refreshed = await refreshPinterestAccessToken(conn);
    return {
      token: refreshed.connection.accessToken,
      connection: refreshed.connection,
      encryptedConnection: refreshed.encryptedConnection
    };
  }
  return { token: conn.accessToken, connection: conn };
}
function formatPinterestApiError(status, body) {
  const detail = body?.message ? ` (${body.message})` : "";
  if (status === 401) {
    return `Token do Pinterest recusado ou expirado${detail}. Reconecte sua conta Pinterest.`;
  }
  if (status === 403) {
    return `Permiss\xE3o negada pela Pinterest API v5${detail}. Verifique se os escopos boards:read e pins:read foram concedidos e se o aplicativo est\xE1 liberado para o endpoint ${getPinterestApiBase()}.`;
  }
  if (status === 404) {
    return `Recurso n\xE3o encontrado na Pinterest API v5${detail}. Verifique se o board ainda existe ou se est\xE1 acess\xEDvel.`;
  }
  if (status === 429) {
    return `Limite de requisi\xE7\xF5es da Pinterest API v5 atingido${detail}. Aguarde alguns minutos antes de sincronizar novamente.`;
  }
  return `Erro da Pinterest API v5 (HTTP ${status})${detail}.`;
}
async function pinterestApiGet(endpointPath, accessToken, retried = false, cookieBackup) {
  const apiBase = getPinterestApiBase();
  const res = await fetch(`${apiBase}${endpointPath}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(15e3)
  });
  if (res.status === 401 && !retried) {
    const conn = await loadConnection(cookieBackup);
    if (conn?.refreshToken) {
      const refreshed = await refreshPinterestAccessToken(conn);
      const retry = await pinterestApiGet(
        endpointPath,
        refreshed.connection.accessToken,
        true,
        refreshed.encryptedConnection
      );
      return {
        data: retry.data,
        refreshedEncrypted: retry.refreshedEncrypted || refreshed.encryptedConnection
      };
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(formatPinterestApiError(res.status, data));
  }
  return { data };
}
async function getPinterestConnectionStatus(cookieBackup) {
  const apiBase = getPinterestApiBase();
  const envStatus = getPinterestEnvStatus();
  const conn = await loadConnection(cookieBackup);
  return {
    configured: envStatus.configured,
    hasClientId: envStatus.hasClientId,
    hasClientSecret: envStatus.hasClientSecret,
    hasApiBaseEnv: envStatus.hasApiBaseEnv,
    connected: Boolean(conn),
    apiBase,
    isSandbox: apiBase.includes("api-sandbox.pinterest.com"),
    redirectUri: getRedirectUri("/auth/callback"),
    requestedScopes: [...PINTEREST_READ_ONLY_SCOPES],
    grantedScopes: conn ? parseScopesList(conn.scope) : [],
    username: conn?.username || "",
    profileImage: conn?.profileImage || "",
    accountType: conn?.accountType || "",
    selectedBoardIds: conn?.selectedBoardIds || [],
    connectedAt: conn?.connectedAt || "",
    lastSyncAt: conn?.lastSyncAt || "",
    tokenExpiresAt: conn?.expiresAt ? new Date(conn.expiresAt).toISOString() : "",
    hasRefreshToken: Boolean(conn?.refreshToken)
  };
}
async function fetchPinterestBoards(cookieBackup) {
  const { token, connection, encryptedConnection: initialEncrypted } = await getValidAccessToken(cookieBackup);
  let latestEncrypted = initialEncrypted;
  const boards = [];
  let bookmark;
  for (let page = 0; page < 10; page += 1) {
    const params = new URLSearchParams({ page_size: "100" });
    if (bookmark) params.set("bookmark", bookmark);
    const { data: payload, refreshedEncrypted } = await pinterestApiGet(`/boards?${params.toString()}`, token, false, latestEncrypted || cookieBackup);
    if (refreshedEncrypted) latestEncrypted = refreshedEncrypted;
    for (const rawBoard of payload.items ?? []) {
      const mapped = mapPinterestApiBoard(rawBoard);
      if (mapped) boards.push(mapped);
    }
    if (!payload.bookmark) break;
    bookmark = payload.bookmark;
  }
  const detectedUsername = boards.find((b) => b.ownerUsername)?.ownerUsername || "";
  if (detectedUsername && detectedUsername !== connection.username) {
    latestEncrypted = await saveConnection({
      ...connection,
      username: detectedUsername
    });
  }
  return { boards, encryptedConnection: latestEncrypted };
}
async function fetchPinterestPinsForBoards(params) {
  const { token, connection, encryptedConnection: initialEncrypted } = await getValidAccessToken(params.cookieBackup);
  let latestEncrypted = initialEncrypted;
  const validBoardIds = Array.from(
    new Set(
      params.boardIds.map((id) => String(id).trim()).filter((id) => /^[a-zA-Z0-9_-]{1,64}$/.test(id))
    )
  );
  if (validBoardIds.length === 0) {
    throw new Error("Selecione ao menos um board do Pinterest para importar Pins.");
  }
  const targetCap = Math.min(
    MAX_PINTEREST_PINS,
    Math.max(1, Math.round(params.maxPins ?? MAX_PINTEREST_PINS))
  );
  const mode = params.mode === "sync" ? "sync" : "initial";
  const existingSet = new Set(
    (params.existingPinIds ?? []).map((id) => String(id).trim()).filter(Boolean)
  );
  const { boards: allBoards, encryptedConnection: boardsEncrypted } = await fetchPinterestBoards(latestEncrypted || params.cookieBackup);
  if (boardsEncrypted) latestEncrypted = boardsEncrypted;
  const boardNameMap = new Map(allBoards.map((b) => [b.id, b.name]));
  const collected = [];
  const seenPinIds = /* @__PURE__ */ new Set();
  const boardErrors = [];
  let pagesFetched = 0;
  let boardsScanned = 0;
  const perBoardFetchCeiling = Math.min(MAX_PINTEREST_PINS, Math.max(100, targetCap));
  for (const boardId of validBoardIds) {
    const boardName = boardNameMap.get(boardId) || boardId;
    let bookmark;
    let fetchedForBoard = 0;
    try {
      for (let page = 0; page < 20; page += 1) {
        const remainingForBoard = perBoardFetchCeiling - fetchedForBoard;
        if (remainingForBoard <= 0) break;
        const pageSize = Math.min(100, remainingForBoard);
        const query = new URLSearchParams({ page_size: String(pageSize) });
        if (bookmark) query.set("bookmark", bookmark);
        const { data: payload, refreshedEncrypted } = await pinterestApiGet(
          `/boards/${encodeURIComponent(boardId)}/pins?${query.toString()}`,
          token,
          false,
          latestEncrypted || params.cookieBackup
        );
        if (refreshedEncrypted) latestEncrypted = refreshedEncrypted;
        pagesFetched += 1;
        const pageItems = payload.items ?? [];
        let pageNewCount = 0;
        for (const rawPin of pageItems) {
          const mapped = mapPinterestApiPin(
            { ...rawPin, board_id: rawPin.board_id || boardId },
            boardNameMap
          );
          if (mapped && !seenPinIds.has(mapped.pinterestPinId)) {
            seenPinIds.add(mapped.pinterestPinId);
            collected.push(mapped);
            fetchedForBoard += 1;
            if (!existingSet.has(mapped.pinterestPinId)) {
              pageNewCount += 1;
            }
          }
        }
        if (mode === "sync" && pageItems.length > 0 && pageNewCount === 0) {
          break;
        }
        if (!payload.bookmark || fetchedForBoard >= perBoardFetchCeiling) break;
        bookmark = payload.bookmark;
      }
      boardsScanned += 1;
    } catch (err) {
      boardErrors.push({
        boardId,
        boardName,
        error: err instanceof Error ? err.message : "Erro desconhecido ao ler Pins deste board."
      });
    }
  }
  if (boardsScanned === 0 && boardErrors.length > 0) {
    throw new Error(boardErrors[0].error);
  }
  const syncedAt = (/* @__PURE__ */ new Date()).toISOString();
  const latestConn = await loadConnection(latestEncrypted || params.cookieBackup) ?? connection;
  latestEncrypted = await saveConnection({
    ...latestConn,
    selectedBoardIds: validBoardIds,
    lastSyncAt: syncedAt
  });
  return {
    result: {
      pins: dedupeAndSortPins(collected, targetCap),
      boardsScanned,
      pagesFetched,
      syncedAt,
      boardErrors
    },
    encryptedConnection: latestEncrypted
  };
}
function renderOAuthCallbackHtml(success, errorMessage) {
  const payload = success ? { type: "OAUTH_AUTH_SUCCESS" } : {
    type: "OAUTH_AUTH_ERROR",
    error: errorMessage || "Falha na autentica\xE7\xE3o com o Pinterest."
  };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success ? "Conta Pinterest conectada com sucesso. Esta janela ser\xE1 fechada automaticamente." : "N\xE3o foi poss\xEDvel concluir a conex\xE3o com o Pinterest. Voc\xEA pode fechar esta janela e tentar novamente.";
  return `<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8" /><title>Pinterest OAuth \u2014 victkttr</title></head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 32px; color: #111;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/admin/pinterest';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

// server/spotify.ts
import crypto2 from "node:crypto";

// src/types/spotify.ts
function createEmptySpotifyTaste() {
  return {
    short_term: { artists: [], tracks: [] },
    medium_term: { artists: [], tracks: [] },
    long_term: { artists: [], tracks: [] }
  };
}
function createEmptySpotifySnapshot() {
  return {
    taste: createEmptySpotifyTaste(),
    playlists: [],
    visiblePlaylistIds: [],
    lastTasteSyncAt: "",
    lastPlaylistsSyncAt: ""
  };
}

// src/lib/spotifyMapper.ts
var SPOTIFY_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
function isValidSpotifyId(value) {
  return typeof value === "string" && SPOTIFY_ID_PATTERN.test(value.trim());
}
function isSafeSpotifyHttpUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}
function isSafeSpotifyOpenUrl(rawUrl) {
  if (!isSafeSpotifyHttpUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname === "open.spotify.com" || parsed.hostname.endsWith(".spotify.com");
  } catch {
    return false;
  }
}
function sanitizeSpotifyDescription(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/<[^>]*>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim().slice(0, 260);
}
function selectSpotifyImageUrl(images) {
  if (!Array.isArray(images) || images.length === 0) return "";
  const safeImages = images.filter((img) => isSafeSpotifyHttpUrl(img?.url));
  if (safeImages.length === 0) return "";
  const medium = safeImages.find(
    (img) => typeof img.width === "number" && img.width >= 240 && img.width <= 640
  );
  return (medium?.url || safeImages[0]?.url || "").trim();
}
function mapSpotifyArtist(raw) {
  if (!isValidSpotifyId(raw.id)) return null;
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 120) : "";
  if (!name) return null;
  const spotifyUrl = isSafeSpotifyOpenUrl(raw.external_urls?.spotify) ? raw.external_urls.spotify.trim() : `https://open.spotify.com/artist/${encodeURIComponent(raw.id.trim())}`;
  const genres = Array.isArray(raw.genres) ? raw.genres.filter((g) => typeof g === "string" && Boolean(g.trim())).map((g) => g.trim().slice(0, 40)).slice(0, 3) : [];
  return {
    id: raw.id.trim(),
    name,
    genres,
    imageUrl: selectSpotifyImageUrl(raw.images),
    spotifyUrl
  };
}
function mapSpotifyTrack(raw) {
  if (!isValidSpotifyId(raw.id)) return null;
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 160) : "";
  if (!name) return null;
  const artists = Array.isArray(raw.artists) ? raw.artists.map((a) => typeof a?.name === "string" ? a.name.trim().slice(0, 80) : "").filter(Boolean).slice(0, 5) : [];
  const albumName = typeof raw.album?.name === "string" ? raw.album.name.trim().slice(0, 140) : "";
  const spotifyUrl = isSafeSpotifyOpenUrl(raw.external_urls?.spotify) ? raw.external_urls.spotify.trim() : `https://open.spotify.com/track/${encodeURIComponent(raw.id.trim())}`;
  const durationMs = typeof raw.duration_ms === "number" && Number.isFinite(raw.duration_ms) && raw.duration_ms > 0 ? Math.round(raw.duration_ms) : 0;
  return {
    id: raw.id.trim(),
    name,
    artists,
    albumName,
    imageUrl: selectSpotifyImageUrl(raw.album?.images),
    spotifyUrl,
    durationMs
  };
}
function mapSpotifyPlaylist(raw) {
  if (!raw || !isValidSpotifyId(raw.id)) return null;
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 140) : "";
  if (!name) return null;
  const spotifyUrl = isSafeSpotifyOpenUrl(raw.external_urls?.spotify) ? raw.external_urls.spotify.trim() : `https://open.spotify.com/playlist/${encodeURIComponent(raw.id.trim())}`;
  const rawTotal = typeof raw.tracks?.total === "number" ? raw.tracks.total : typeof raw.items?.total === "number" ? raw.items.total : 0;
  const ownerName = typeof raw.owner?.display_name === "string" && raw.owner.display_name.trim() ? raw.owner.display_name.trim().slice(0, 80) : "";
  return {
    id: raw.id.trim(),
    name,
    description: sanitizeSpotifyDescription(raw.description),
    imageUrl: selectSpotifyImageUrl(raw.images),
    spotifyUrl,
    trackCount: Math.max(0, Math.round(rawTotal)),
    ownerName,
    isPublicOnSpotify: raw.public !== false,
    collaborative: Boolean(raw.collaborative)
  };
}
function reconcileVisiblePlaylistIds(playlists, previousVisibleIds, hadPriorPlaylistSync) {
  const validSet = new Set(playlists.map((p) => p.id));
  if (!hadPriorPlaylistSync && previousVisibleIds.length === 0) {
    return playlists.filter((p) => p.isPublicOnSpotify).map((p) => p.id);
  }
  return Array.from(new Set(previousVisibleIds.filter((id) => validSet.has(id))));
}
function buildPublicSpotifyPayload(snapshot, profileUrl) {
  const visibleSet = new Set(snapshot.visiblePlaylistIds);
  const publicPlaylists = snapshot.playlists.filter((p) => visibleSet.has(p.id));
  const taste = snapshot.taste || createEmptySpotifyTaste();
  const hasTaste = taste.short_term.artists.length > 0 || taste.short_term.tracks.length > 0 || taste.medium_term.artists.length > 0 || taste.medium_term.tracks.length > 0 || taste.long_term.artists.length > 0 || taste.long_term.tracks.length > 0;
  return {
    hasData: hasTaste || publicPlaylists.length > 0,
    profileUrl: isSafeSpotifyOpenUrl(profileUrl) ? profileUrl : "",
    lastTasteSyncAt: snapshot.lastTasteSyncAt || "",
    lastPlaylistsSyncAt: snapshot.lastPlaylistsSyncAt || "",
    taste,
    playlists: publicPlaylists
  };
}

// server/spotify.ts
var CONNECTION_STORE_KEY2 = "spotify-connection.enc";
var SNAPSHOT_STORE_KEY = "spotify-snapshot.json";
var SPOTIFY_AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
var SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
var SPOTIFY_API_BASE = "https://api.spotify.com/v1";
var SPOTIFY_CALLBACK_PATH = "/auth/spotify/callback";
var SPOTIFY_STATE_COOKIE_NAME = "spotify_oauth_state_nonce";
var SPOTIFY_CONN_COOKIE_NAME = "victkttr_sp_conn";
var SPOTIFY_MINIMAL_SCOPES = [
  "user-top-read",
  "playlist-read-private",
  "playlist-read-collaborative"
];
var STATE_TTL_MS2 = 10 * 60 * 1e3;
var MAX_USED_STATES2 = 500;
var REFRESH_BUFFER_MS2 = 5 * 60 * 1e3;
var TOP_ITEMS_LIMIT = 10;
var MAX_PLAYLISTS_FETCH = 100;
var globalStore2 = globalThis;
var usedStateJtis2 = globalStore2.__spotifyUsedStateJtis ??= /* @__PURE__ */ new Map();
function getSpotifyRedirectUri() {
  return getRedirectUri(SPOTIFY_CALLBACK_PATH);
}
function getSpotifyEnvStatus() {
  const hasClientId = Boolean(process.env["SPOTIFY_CLIENT_ID"]?.trim());
  const hasClientSecret = Boolean(process.env["SPOTIFY_CLIENT_SECRET"]?.trim());
  return {
    hasClientId,
    hasClientSecret,
    configured: hasClientId && hasClientSecret
  };
}
function getEncryptionKey2() {
  const secret = process.env["SPOTIFY_CLIENT_SECRET"]?.trim();
  if (secret) {
    return crypto2.createHash("sha256").update(`${secret}:victkttr-spotify-v1`).digest();
  }
  if (!globalStore2.__spotifyEphemeralKey) {
    globalStore2.__spotifyEphemeralKey = crypto2.randomBytes(32);
  }
  return globalStore2.__spotifyEphemeralKey;
}
function encryptSpotifyPayload(plaintext) {
  const key = getEncryptionKey2();
  const iv = crypto2.randomBytes(12);
  const cipher = crypto2.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString("base64"),
    tag: authTag.toString("base64"),
    data: encrypted.toString("base64")
  });
}
function decryptSpotifyPayload(encoded) {
  try {
    const parsed = JSON.parse(encoded);
    if (parsed.v !== 1 || !parsed.iv || !parsed.tag || !parsed.data) return null;
    const key = getEncryptionKey2();
    const decipher = crypto2.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(parsed.iv, "base64")
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, "base64"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, "base64")),
      decipher.final()
    ]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}
function parseScopes(rawScope) {
  if (!rawScope) return [];
  return Array.from(
    new Set(
      rawScope.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
    )
  );
}
function parseStoredConnection2(rawEncrypted) {
  if (!rawEncrypted) return null;
  try {
    const decrypted = decryptSpotifyPayload(rawEncrypted);
    if (!decrypted) return null;
    const parsed = JSON.parse(decrypted);
    if (!parsed.accessToken) return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken || "",
      tokenType: parsed.tokenType || "Bearer",
      scope: parsed.scope || "",
      expiresAt: typeof parsed.expiresAt === "number" ? parsed.expiresAt : 0,
      displayName: parsed.displayName || "",
      profileUrl: parsed.profileUrl || "",
      connectedAt: parsed.connectedAt || ""
    };
  } catch {
    return null;
  }
}
async function loadConnection2(cookieBackup) {
  const fromStore = parseStoredConnection2(await readStoreText(CONNECTION_STORE_KEY2));
  if (fromStore) return fromStore;
  return parseStoredConnection2(cookieBackup);
}
async function saveConnection2(conn) {
  const encrypted = encryptSpotifyPayload(JSON.stringify(conn));
  await writeStoreText(CONNECTION_STORE_KEY2, encrypted);
  return encrypted;
}
async function disconnectSpotifyAccount() {
  await deleteStoreText(CONNECTION_STORE_KEY2);
}
async function loadSpotifySnapshot() {
  try {
    const raw = await readStoreText(SNAPSHOT_STORE_KEY);
    if (!raw) return createEmptySpotifySnapshot();
    const parsed = JSON.parse(raw);
    const emptyTaste = createEmptySpotifyTaste();
    return {
      taste: {
        short_term: {
          artists: Array.isArray(parsed.taste?.short_term?.artists) ? parsed.taste.short_term.artists : emptyTaste.short_term.artists,
          tracks: Array.isArray(parsed.taste?.short_term?.tracks) ? parsed.taste.short_term.tracks : emptyTaste.short_term.tracks
        },
        medium_term: {
          artists: Array.isArray(parsed.taste?.medium_term?.artists) ? parsed.taste.medium_term.artists : emptyTaste.medium_term.artists,
          tracks: Array.isArray(parsed.taste?.medium_term?.tracks) ? parsed.taste.medium_term.tracks : emptyTaste.medium_term.tracks
        },
        long_term: {
          artists: Array.isArray(parsed.taste?.long_term?.artists) ? parsed.taste.long_term.artists : emptyTaste.long_term.artists,
          tracks: Array.isArray(parsed.taste?.long_term?.tracks) ? parsed.taste.long_term.tracks : emptyTaste.long_term.tracks
        }
      },
      playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
      visiblePlaylistIds: Array.isArray(parsed.visiblePlaylistIds) ? parsed.visiblePlaylistIds.filter((id) => isValidSpotifyId(id)) : [],
      lastTasteSyncAt: typeof parsed.lastTasteSyncAt === "string" ? parsed.lastTasteSyncAt : "",
      lastPlaylistsSyncAt: typeof parsed.lastPlaylistsSyncAt === "string" ? parsed.lastPlaylistsSyncAt : ""
    };
  } catch {
    return createEmptySpotifySnapshot();
  }
}
async function saveSpotifySnapshot(snapshot) {
  await writeStoreText(SNAPSHOT_STORE_KEY, JSON.stringify(snapshot, null, 2));
}
async function clearSpotifySnapshot() {
  const empty = createEmptySpotifySnapshot();
  await deleteStoreText(SNAPSHOT_STORE_KEY);
  return empty;
}
async function saveSpotifyVisiblePlaylistIds(playlistIds) {
  const snapshot = await loadSpotifySnapshot();
  const existingIds = new Set(snapshot.playlists.map((p) => p.id));
  const cleanIds = Array.from(
    new Set(
      playlistIds.map((id) => String(id).trim()).filter((id) => isValidSpotifyId(id) && existingIds.has(id))
    )
  ).slice(0, MAX_PLAYLISTS_FETCH);
  const updated = {
    ...snapshot,
    visiblePlaylistIds: cleanIds
  };
  await saveSpotifySnapshot(updated);
  return updated;
}
async function getPublicSpotifyListeningData() {
  const snapshot = await loadSpotifySnapshot();
  const conn = await loadConnection2();
  const localPayload = buildPublicSpotifyPayload(snapshot, conn?.profileUrl || "");
  if (localPayload.hasData) {
    return localPayload;
  }
  const firestoreJson = await readPublicFirestoreJsonField("site_listening", "main", "payloadJson");
  if (firestoreJson) {
    try {
      const parsed = JSON.parse(firestoreJson);
      if (parsed && parsed.taste && Array.isArray(parsed.playlists)) {
        return {
          hasData: Boolean(parsed.hasData),
          profileUrl: typeof parsed.profileUrl === "string" ? parsed.profileUrl : "",
          taste: parsed.taste,
          playlists: parsed.playlists,
          lastTasteSyncAt: typeof parsed.lastTasteSyncAt === "string" ? parsed.lastTasteSyncAt : "",
          lastPlaylistsSyncAt: typeof parsed.lastPlaylistsSyncAt === "string" ? parsed.lastPlaylistsSyncAt : ""
        };
      }
    } catch {
    }
  }
  return localPayload;
}
async function getSpotifyConnectionStatus(cookieBackup) {
  const envStatus = getSpotifyEnvStatus();
  const conn = await loadConnection2(cookieBackup);
  const snapshot = await loadSpotifySnapshot();
  return {
    configured: envStatus.configured,
    hasClientId: envStatus.hasClientId,
    hasClientSecret: envStatus.hasClientSecret,
    connected: Boolean(conn),
    redirectUri: getSpotifyRedirectUri(),
    requestedScopes: [...SPOTIFY_MINIMAL_SCOPES],
    grantedScopes: conn ? parseScopes(conn.scope) : [],
    displayName: conn?.displayName || "",
    profileUrl: conn?.profileUrl || "",
    connectedAt: conn?.connectedAt || "",
    tokenExpiresAt: conn?.expiresAt ? new Date(conn.expiresAt).toISOString() : "",
    hasRefreshToken: Boolean(conn?.refreshToken),
    snapshot
  };
}
function sha256Hex2(value) {
  return crypto2.createHash("sha256").update(value, "utf8").digest("hex");
}
function signSpotifyStatePayload(encodedPayload) {
  return crypto2.createHmac("sha256", getEncryptionKey2()).update(`sp-oauth-state:${encodedPayload}`, "utf8").digest("base64url");
}
function pruneUsedStates2(now) {
  for (const [key, exp] of usedStateJtis2.entries()) {
    if (exp <= now) usedStateJtis2.delete(key);
  }
  while (usedStateJtis2.size >= MAX_USED_STATES2) {
    const oldest = usedStateJtis2.keys().next().value;
    if (!oldest) break;
    usedStateJtis2.delete(oldest);
  }
}
function createSpotifyOAuthState(adminUid) {
  const now = Date.now();
  pruneUsedStates2(now);
  const nonce = crypto2.randomBytes(32).toString("hex");
  const payload = {
    v: 1,
    uid: adminUid.slice(0, 128),
    nh: sha256Hex2(nonce),
    exp: now + STATE_TTL_MS2,
    jti: crypto2.randomBytes(12).toString("hex")
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = signSpotifyStatePayload(encodedPayload);
  return {
    state: `v1.${encodedPayload}.${signature}`,
    nonce
  };
}
function consumeSpotifyOAuthState(incomingState, cookieNonce) {
  if (!incomingState || !cookieNonce) return { valid: false };
  const parts = incomingState.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return { valid: false };
  const [, encodedPayload, incomingSig] = parts;
  if (!encodedPayload || !incomingSig) return { valid: false };
  const expectedSig = signSpotifyStatePayload(encodedPayload);
  const sigA = Buffer.from(expectedSig, "utf8");
  const sigB = Buffer.from(incomingSig, "utf8");
  if (sigA.length !== sigB.length || !crypto2.timingSafeEqual(sigA, sigB)) {
    return { valid: false };
  }
  let payload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    );
  } catch {
    return { valid: false };
  }
  const now = Date.now();
  pruneUsedStates2(now);
  if (payload.v !== 1 || typeof payload.exp !== "number" || payload.exp <= now || typeof payload.nh !== "string" || typeof payload.jti !== "string" || typeof payload.uid !== "string") {
    return { valid: false };
  }
  if (usedStateJtis2.has(payload.jti)) {
    return { valid: false };
  }
  usedStateJtis2.set(payload.jti, payload.exp);
  const expectedBuf = Buffer.from(payload.nh, "utf8");
  const actualBuf = Buffer.from(sha256Hex2(cookieNonce), "utf8");
  const matched = expectedBuf.length === actualBuf.length && crypto2.timingSafeEqual(expectedBuf, actualBuf);
  if (!matched) return { valid: false };
  return { valid: true, adminUid: payload.uid };
}
function buildSpotifyAuthorizeUrl(adminUid) {
  const clientId = process.env["SPOTIFY_CLIENT_ID"]?.trim();
  if (!clientId) {
    throw new Error("SPOTIFY_CLIENT_ID n\xE3o configurado no servidor.");
  }
  const clientSecret = process.env["SPOTIFY_CLIENT_SECRET"]?.trim();
  if (!clientSecret) {
    throw new Error("SPOTIFY_CLIENT_SECRET n\xE3o configurado no servidor.");
  }
  const { state, nonce } = createSpotifyOAuthState(adminUid);
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: getSpotifyRedirectUri(),
    scope: SPOTIFY_MINIMAL_SCOPES.join(" "),
    state
  });
  return {
    url: `${SPOTIFY_AUTHORIZE_URL}?${params.toString()}`,
    nonce
  };
}
function getSpotifyBasicAuthHeader() {
  const clientId = process.env["SPOTIFY_CLIENT_ID"]?.trim() || "";
  const clientSecret = process.env["SPOTIFY_CLIENT_SECRET"]?.trim() || "";
  if (!clientId || !clientSecret) {
    throw new Error(
      "Credenciais SPOTIFY_CLIENT_ID e SPOTIFY_CLIENT_SECRET n\xE3o configuradas no servidor."
    );
  }
  const encoded = Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64");
  return `Basic ${encoded}`;
}
function formatSpotifyApiError(status, body) {
  const rawMessage = typeof body?.error === "object" && body.error?.message ? body.error.message : typeof body?.error_description === "string" ? body.error_description : typeof body?.error === "string" ? body.error : "";
  const detail = rawMessage ? ` (${rawMessage})` : "";
  if (status === 401) {
    return `Token do Spotify expirado ou revogado${detail}. Reconecte sua conta Spotify.`;
  }
  if (status === 403) {
    return `Permiss\xE3o negada pela Spotify Web API${detail}. Se o aplicativo estiver em Development Mode no Spotify Developer Dashboard, confirme que seu usu\xE1rio est\xE1 listado em User Management e que os escopos solicitados foram aprovados.`;
  }
  if (status === 429) {
    return `Limite de requisi\xE7\xF5es da Spotify Web API atingido${detail}. Aguarde alguns instantes antes de sincronizar novamente.`;
  }
  return `Erro da Spotify Web API (HTTP ${status})${detail}.`;
}
async function exchangeSpotifyCodeForTokens(code, fetchImpl = fetch, cookieBackup) {
  const tokenResp = await fetchImpl(SPOTIFY_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: getSpotifyBasicAuthHeader(),
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: getSpotifyRedirectUri()
    }),
    signal: AbortSignal.timeout(15e3)
  });
  const tokenData = await tokenResp.json().catch(() => ({}));
  if (!tokenResp.ok || !tokenData.access_token) {
    const detail = tokenData.error_description || tokenData.error || `HTTP ${tokenResp.status}`;
    throw new Error(`Falha ao trocar c\xF3digo OAuth no Spotify: ${detail}`);
  }
  const now = Date.now();
  const expiresInSec = typeof tokenData.expires_in === "number" ? tokenData.expires_in : 3600;
  const existing = await loadConnection2(cookieBackup);
  let displayName = existing?.displayName || "";
  let profileUrl = existing?.profileUrl || "";
  try {
    const meResp = await fetchImpl(`${SPOTIFY_API_BASE}/me`, {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(1e4)
    });
    if (meResp.ok) {
      const meData = await meResp.json().catch(() => ({}));
      if (typeof meData.display_name === "string" && meData.display_name.trim()) {
        displayName = meData.display_name.trim().slice(0, 80);
      }
      if (typeof meData.external_urls?.spotify === "string") {
        profileUrl = meData.external_urls.spotify.trim().slice(0, 240);
      }
    }
  } catch {
  }
  const connection = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token || existing?.refreshToken || "",
    tokenType: tokenData.token_type || "Bearer",
    scope: tokenData.scope || SPOTIFY_MINIMAL_SCOPES.join(" "),
    expiresAt: now + expiresInSec * 1e3,
    displayName,
    profileUrl,
    connectedAt: new Date(now).toISOString()
  };
  const encryptedConnection = await saveConnection2(connection);
  return { connection, encryptedConnection };
}
async function refreshSpotifyAccessToken(conn, fetchImpl = fetch) {
  if (!conn.refreshToken) {
    throw new Error(
      "O token do Spotify expirou e n\xE3o h\xE1 refresh token salvo. Reconecte sua conta Spotify."
    );
  }
  const resp = await fetchImpl(SPOTIFY_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: getSpotifyBasicAuthHeader(),
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: conn.refreshToken
    }),
    signal: AbortSignal.timeout(15e3)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) {
    const detail = data.error_description || data.error || `HTTP ${resp.status}`;
    throw new Error(`Falha ao renovar token do Spotify (${detail}). Reconecte sua conta.`);
  }
  const now = Date.now();
  const expiresInSec = typeof data.expires_in === "number" ? data.expires_in : 3600;
  const updated = {
    ...conn,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || conn.refreshToken,
    scope: data.scope || conn.scope,
    expiresAt: now + expiresInSec * 1e3
  };
  const encryptedConnection = await saveConnection2(updated);
  return { connection: updated, encryptedConnection };
}
async function getValidSpotifyAccessToken(fetchImpl = fetch, cookieBackup) {
  const conn = await loadConnection2(cookieBackup);
  if (!conn) {
    throw new Error("Conta Spotify n\xE3o conectada. Clique em Conectar Spotify primeiro.");
  }
  if (conn.expiresAt > 0 && conn.expiresAt - Date.now() <= REFRESH_BUFFER_MS2) {
    const refreshed = await refreshSpotifyAccessToken(conn, fetchImpl);
    return {
      token: refreshed.connection.accessToken,
      connection: refreshed.connection,
      encryptedConnection: refreshed.encryptedConnection
    };
  }
  return { token: conn.accessToken, connection: conn };
}
async function spotifyApiGet(endpointPath, accessToken, retried = false, fetchImpl = fetch, cookieBackup) {
  const res = await fetchImpl(`${SPOTIFY_API_BASE}${endpointPath}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(15e3)
  });
  if (res.status === 401 && !retried) {
    const conn = await loadConnection2(cookieBackup);
    if (conn?.refreshToken) {
      const refreshed = await refreshSpotifyAccessToken(conn, fetchImpl);
      const retry = await spotifyApiGet(
        endpointPath,
        refreshed.connection.accessToken,
        true,
        fetchImpl,
        refreshed.encryptedConnection
      );
      return {
        data: retry.data,
        refreshedEncrypted: retry.refreshedEncrypted || refreshed.encryptedConnection
      };
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(formatSpotifyApiError(res.status, data));
  }
  return { data };
}
async function syncSpotifyMusicTaste(fetchImpl = fetch, cookieBackup) {
  const { token, encryptedConnection: initialEncrypted } = await getValidSpotifyAccessToken(
    fetchImpl,
    cookieBackup
  );
  let latestEncrypted = initialEncrypted;
  const ranges = ["short_term", "medium_term", "long_term"];
  const taste = createEmptySpotifyTaste();
  for (const range of ranges) {
    const [artistsRes, tracksRes] = await Promise.all([
      spotifyApiGet(
        `/me/top/artists?time_range=${range}&limit=${TOP_ITEMS_LIMIT}`,
        token,
        false,
        fetchImpl,
        latestEncrypted || cookieBackup
      ),
      spotifyApiGet(
        `/me/top/tracks?time_range=${range}&limit=${TOP_ITEMS_LIMIT}`,
        token,
        false,
        fetchImpl,
        latestEncrypted || cookieBackup
      )
    ]);
    if (artistsRes.refreshedEncrypted) latestEncrypted = artistsRes.refreshedEncrypted;
    if (tracksRes.refreshedEncrypted) latestEncrypted = tracksRes.refreshedEncrypted;
    taste[range] = {
      artists: (artistsRes.data.items ?? []).map(mapSpotifyArtist).filter((a) => Boolean(a)),
      tracks: (tracksRes.data.items ?? []).map(mapSpotifyTrack).filter((t) => Boolean(t))
    };
  }
  const existing = await loadSpotifySnapshot();
  const updated = {
    ...existing,
    taste,
    lastTasteSyncAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  await saveSpotifySnapshot(updated);
  return { snapshot: updated, encryptedConnection: latestEncrypted };
}
async function syncSpotifyPlaylists(fetchImpl = fetch, cookieBackup) {
  const { token, encryptedConnection: initialEncrypted } = await getValidSpotifyAccessToken(
    fetchImpl,
    cookieBackup
  );
  let latestEncrypted = initialEncrypted;
  const collected = [];
  const seenIds = /* @__PURE__ */ new Set();
  for (let offset = 0; offset < MAX_PLAYLISTS_FETCH; offset += 50) {
    const { data: payload, refreshedEncrypted } = await spotifyApiGet(
      `/me/playlists?limit=50&offset=${offset}`,
      token,
      false,
      fetchImpl,
      latestEncrypted || cookieBackup
    );
    if (refreshedEncrypted) latestEncrypted = refreshedEncrypted;
    const items = payload.items ?? [];
    for (const raw of items) {
      if (!raw) continue;
      const mapped = mapSpotifyPlaylist(raw);
      if (mapped && !seenIds.has(mapped.id)) {
        seenIds.add(mapped.id);
        collected.push(mapped);
      }
    }
    if (!payload.next || items.length < 50) break;
  }
  const existing = await loadSpotifySnapshot();
  const hadPriorSync = Boolean(existing.lastPlaylistsSyncAt);
  const visiblePlaylistIds = reconcileVisiblePlaylistIds(
    collected,
    existing.visiblePlaylistIds,
    hadPriorSync
  );
  const updated = {
    ...existing,
    playlists: collected,
    visiblePlaylistIds,
    lastPlaylistsSyncAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  await saveSpotifySnapshot(updated);
  return { snapshot: updated, encryptedConnection: latestEncrypted };
}
function renderSpotifyOAuthCallbackHtml(success, errorMessage) {
  const payload = success ? { type: "SPOTIFY_OAUTH_SUCCESS" } : {
    type: "SPOTIFY_OAUTH_ERROR",
    error: errorMessage || "Falha na autentica\xE7\xE3o com o Spotify."
  };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success ? "Conta Spotify conectada com sucesso. Esta janela ser\xE1 fechada automaticamente." : "N\xE3o foi poss\xEDvel concluir a conex\xE3o com o Spotify. Voc\xEA pode fechar esta janela e tentar novamente.";
  const fallbackHref = `${getAppUrl()}/admin/spotify`;
  return `<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8" /><title>Spotify OAuth \u2014 victkttr</title></head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 32px; color: #111;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = ${JSON.stringify(fallbackHref).replace(/</g, "\\u003c")};
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

// server/gemini.ts
import fs2 from "node:fs";
import { GoogleGenAI } from "@google/genai";

// src/lib/feedOrder.ts
function cosineSimilarity(a, b) {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}
function rankBySimilarity(queryVector, candidates, limit = 12, minScore = 0.2) {
  return candidates.map((candidate) => ({
    id: candidate.id,
    score: cosineSimilarity(queryVector, candidate.vector)
  })).filter((entry) => entry.score >= minScore).sort((a, b) => b.score - a.score).slice(0, limit);
}

// server/gemini.ts
var EMBEDDINGS_STORE_KEY = "embeddings.json";
function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY n\xE3o configurada no servidor.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
async function loadEmbeddingsIndex() {
  try {
    const raw = await readStoreText(EMBEDDINGS_STORE_KEY);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}
async function saveEmbeddingsIndex(index) {
  await writeStoreText(EMBEDDINGS_STORE_KEY, JSON.stringify(index));
}
async function removeEmbeddingRecord(itemId) {
  const index = await loadEmbeddingsIndex();
  if (index[itemId]) {
    delete index[itemId];
    await saveEmbeddingsIndex(index);
  }
}
async function removeEmbeddingRecords(itemIds) {
  const index = await loadEmbeddingsIndex();
  let removed = 0;
  for (const id of itemIds) {
    if (index[id]) {
      delete index[id];
      removed += 1;
    }
  }
  if (removed > 0) {
    await saveEmbeddingsIndex(index);
  }
  return removed;
}
async function indexGalleryItemEmbedding(params) {
  const ai = getAiClient();
  const contents = [
    params.textSummary.slice(0, 2e3)
  ];
  let imageBytes = params.imageBuffer;
  if (!imageBytes && params.localImagePath && fs2.existsSync(params.localImagePath)) {
    imageBytes = fs2.readFileSync(params.localImagePath);
  }
  if (imageBytes && params.imageMimeType && imageBytes.byteLength <= 4 * 1024 * 1024) {
    contents.push({
      inlineData: {
        data: imageBytes.toString("base64"),
        mimeType: params.imageMimeType
      }
    });
  }
  const result = await ai.models.embedContent({
    model: "gemini-embedding-2",
    contents
  });
  const vector = result.embeddings?.[0]?.values;
  if (!vector || vector.length === 0) {
    throw new Error("N\xE3o foi poss\xEDvel gerar o vetor sem\xE2ntico para este item.");
  }
  const index = await loadEmbeddingsIndex();
  index[params.id] = {
    id: params.id,
    visibility: params.visibility,
    vector,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  await saveEmbeddingsIndex(index);
  return { indexed: true, dimensions: vector.length };
}
async function semanticSearchPublishedItems(queryText, limit = 18) {
  const ai = getAiClient();
  const result = await ai.models.embedContent({
    model: "gemini-embedding-2",
    contents: [queryText.trim().slice(0, 400)]
  });
  const queryVector = result.embeddings?.[0]?.values;
  if (!queryVector || queryVector.length === 0) {
    return [];
  }
  const index = await loadEmbeddingsIndex();
  const publishedCandidates = Object.values(index).filter((entry) => entry.visibility === "published").map((entry) => ({ id: entry.id, vector: entry.vector }));
  return rankBySimilarity(queryVector, publishedCandidates, limit, 0.28);
}
async function findSimilarPublishedItems(itemId, limit = 6) {
  const index = await loadEmbeddingsIndex();
  const target = index[itemId];
  if (!target || target.visibility !== "published") return [];
  const others = Object.values(index).filter((entry) => entry.id !== itemId && entry.visibility === "published").map((entry) => ({ id: entry.id, vector: entry.vector }));
  return rankBySimilarity(target.vector, others, limit, 0.35);
}
async function suggestPhotoEditorialMetadata(params) {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    system_instruction: "Voc\xEA \xE9 curador de uma galeria fotogr\xE1fica pessoal minimalista estilo VSCO e editorial Old Money em portugu\xEAs do Brasil. Sugira t\xEDtulo curto, legenda discreta e contemplativa (m\xE1ximo 1 frase, sem clich\xEAs, sem hashtags, sem emojis) e de 2 a 5 tags est\xE9ticas minimalistas.",
    input: [
      {
        type: "image",
        mime_type: params.mimeType,
        data: params.imageBase64
      },
      {
        type: "text",
        text: params.existingNotes ? `Analise esta fotografia considerando estas notas do autor: ${params.existingNotes}` : "Analise esta fotografia e proponha metadados editoriais discretos."
      }
    ],
    store: false,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          title: { type: "string", description: "T\xEDtulo editorial curto (at\xE9 5 palavras)." },
          caption: { type: "string", description: "Legenda contemplativa e minimalista." },
          tags: {
            type: "array",
            items: { type: "string" },
            description: "Lista de 2 a 5 tags est\xE9ticas."
          }
        },
        required: ["title", "caption", "tags"]
      }
    }
  });
  const raw = interaction.output_text?.trim() || "{}";
  return JSON.parse(raw);
}
async function runHighThinkingCurationReview(params) {
  const ai = getAiClient();
  const prompt = [
    "Acervo atual da galeria pessoal victkttr (ordem cronol\xF3gica):",
    JSON.stringify(params.summaryItems.slice(0, 80), null, 2),
    "",
    `Solicita\xE7\xE3o do curador: ${params.question}`
  ].join("\n");
  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    system_instruction: "Voc\xEA \xE9 um diretor de arte editorial especializado em fotografia minimalista, est\xE9tica Old Money e curadoria de galerias estilo VSCO. Responda em portugu\xEAs do Brasil com clareza, sofistica\xE7\xE3o e recomenda\xE7\xF5es pr\xE1ticas sobre ritmo visual, equil\xEDbrio entre fotografias pessoais e Pins curados do Pinterest, e coes\xE3o est\xE9tica.",
    input: prompt,
    generation_config: {
      thinking_level: "high"
    },
    store: false
  });
  let thoughtSummary = "";
  for (const step of interaction.steps ?? []) {
    if (step.type === "thought" && Array.isArray(step.summary)) {
      const part = step.summary.filter((c) => c.type === "text" && typeof c.text === "string").map((c) => c.text).join("\n");
      if (part) thoughtSummary += `${part}
`;
    }
  }
  return {
    analysis: interaction.output_text?.trim() || "",
    thoughtSummary: thoughtSummary.trim()
  };
}
async function runGroundedReferenceSearch(query) {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    system_instruction: "Voc\xEA \xE9 um assistente de pesquisa editorial para a galeria pessoal victkttr. Responda em portugu\xEAs do Brasil com fatos atualizados, concisos e verific\xE1veis.",
    input: query.trim().slice(0, 600),
    tools: [{ type: "google_search" }],
    store: false
  });
  const sourcesByUrl = /* @__PURE__ */ new Map();
  for (const step of interaction.steps ?? []) {
    if (step.type === "model_output") {
      for (const block of step.content ?? []) {
        if (block.type === "text") {
          for (const ann of block.annotations ?? []) {
            if (ann.type === "url_citation" && ann.url && !sourcesByUrl.has(ann.url)) {
              sourcesByUrl.set(ann.url, {
                url: ann.url,
                title: ann.title
              });
            }
          }
        }
      }
    }
  }
  return {
    answer: interaction.output_text?.trim() || "",
    sources: Array.from(sourcesByUrl.values())
  };
}
async function startDeepResearchTask(prompt) {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    agent: "deep-research-preview-04-2026",
    input: prompt.trim().slice(0, 1200),
    agent_config: {
      type: "deep-research",
      thinking_summaries: "auto"
    },
    background: true
  });
  return {
    interactionId: interaction.id,
    status: interaction.status ?? "in_progress"
  };
}
async function getDeepResearchStatus(interactionId) {
  const ai = getAiClient();
  const result = await ai.interactions.get(interactionId);
  let fullOutput = "";
  const thoughts = [];
  const sourcesByUrl = /* @__PURE__ */ new Map();
  for (const step of result.steps ?? []) {
    if (step.type === "thought" && Array.isArray(step.summary)) {
      const text = step.summary.filter((c) => c.type === "text" && typeof c.text === "string").map((c) => c.text).join("");
      if (text) thoughts.push(text);
    } else if (step.type === "model_output") {
      for (const block of step.content ?? []) {
        if (block.type === "text" && block.text) {
          fullOutput += block.text;
          for (const ann of block.annotations ?? []) {
            if (ann.type === "url_citation" && ann.url && !sourcesByUrl.has(ann.url)) {
              sourcesByUrl.set(ann.url, { url: ann.url, title: ann.title });
            }
          }
        }
      }
    }
  }
  return {
    interactionId: result.id,
    status: result.status ?? "in_progress",
    thoughts,
    report: fullOutput.trim(),
    sources: Array.from(sourcesByUrl.values()),
    error: result.error ?? null
  };
}

// server/mediaStorage.ts
import crypto3 from "node:crypto";
import fs3 from "node:fs";
import path2 from "node:path";
var ALLOWED_IMAGE_MIME_TO_EXT = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/avif": ".avif"
};
var MAX_AI_IMAGE_BYTES = 10 * 1024 * 1024;
var UPLOAD_FILENAME_PATTERN = /^[a-f0-9-]{36}\.(jpg|png|webp|avif)$/i;
function getFirebaseStorageBucket() {
  return process.env["FIREBASE_STORAGE_BUCKET"]?.trim() || firebase_applet_config_default.storageBucket || "";
}
function getLegacyUploadsDir() {
  return path2.resolve(process.cwd(), "data", "uploads");
}
function getWritableUploadsDir() {
  return path2.resolve(getWritableDataDir(), "uploads");
}
function isValidUploadFileName(rawName) {
  return UPLOAD_FILENAME_PATTERN.test(rawName);
}
function detectImageSignature(buffer) {
  if (buffer.length < 12) return null;
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return "image/jpeg";
  if (buffer[0] === 137 && buffer[1] === 80 && buffer[2] === 78 && buffer[3] === 71) {
    return "image/png";
  }
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp" && buffer.subarray(8, 12).toString("ascii").startsWith("avi")) {
    return "image/avif";
  }
  return null;
}
function isAllowedFirebaseStorageUrl(rawUrl) {
  const bucket = getFirebaseStorageBucket();
  if (!bucket || !rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    if (parsed.hostname === "firebasestorage.googleapis.com") {
      const encodedBucket = encodeURIComponent(bucket);
      return parsed.pathname.startsWith(`/v0/b/${bucket}/o/`) || parsed.pathname.startsWith(`/v0/b/${encodedBucket}/o/`);
    }
    if (parsed.hostname === "storage.googleapis.com") {
      return parsed.pathname.startsWith(`/${bucket}/`);
    }
    return false;
  } catch {
    return false;
  }
}
function buildFirebaseStoragePublicUrl(fileName) {
  const bucket = getFirebaseStorageBucket();
  if (!bucket || !isValidUploadFileName(fileName)) return null;
  const objectPath = encodeURIComponent(`uploads/${fileName}`);
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
    bucket
  )}/o/${objectPath}?alt=media`;
}
function findLocalUploadPath(fileName) {
  if (!isValidUploadFileName(fileName)) return null;
  const candidateDirs = Array.from(/* @__PURE__ */ new Set([getWritableUploadsDir(), getLegacyUploadsDir()]));
  for (const dir of candidateDirs) {
    const resolved = path2.resolve(dir, fileName);
    if (resolved.startsWith(dir + path2.sep) && fs3.existsSync(resolved)) {
      return resolved;
    }
  }
  return null;
}
async function fetchAllowlistedStorageImage(url) {
  if (!isAllowedFirebaseStorageUrl(url)) return null;
  try {
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(12e3)
    });
    if (!res.ok) return null;
    const contentLength = Number(res.headers.get("content-length") || "0");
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
async function readUploadedImageForAi(imageUrl) {
  const trimmed = (imageUrl || "").trim();
  if (!trimmed) return null;
  const legacyMatch = trimmed.match(/^\/api\/uploads\/([a-f0-9-]{36}\.(jpg|png|webp|avif))$/i);
  if (legacyMatch) {
    const fileName = legacyMatch[1];
    const localPath = findLocalUploadPath(fileName);
    if (localPath) {
      const buffer = fs3.readFileSync(localPath);
      const mimeType = detectImageSignature(buffer) || "image/jpeg";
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
async function serveUploadedPhoto(fileName, res) {
  if (!isValidUploadFileName(fileName)) {
    res.status(400).json({ error: "Arquivo inv\xE1lido." });
    return;
  }
  const localPath = findLocalUploadPath(fileName);
  if (localPath) {
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.sendFile(localPath);
    return;
  }
  const storageUrl = buildFirebaseStoragePublicUrl(fileName);
  if (storageUrl) {
    const fetched = await fetchAllowlistedStorageImage(storageUrl);
    if (fetched) {
      res.setHeader("Content-Type", fetched.mimeType);
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.status(200).send(fetched.buffer);
      return;
    }
  }
  res.status(404).json({ error: "Imagem n\xE3o encontrada." });
}
function saveLocalDevUpload(buffer) {
  if (isVercelRuntime()) {
    throw new Error(
      "STORAGE_REQUIRED: Na Vercel, os uploads devem ser enviados diretamente para o Firebase Storage."
    );
  }
  const detectedMime = detectImageSignature(buffer);
  if (!detectedMime || !ALLOWED_IMAGE_MIME_TO_EXT[detectedMime]) {
    throw new Error("Formato n\xE3o suportado. Envie imagens JPG, PNG, WebP ou AVIF v\xE1lidas.");
  }
  const uploadsDir = getWritableUploadsDir();
  fs3.mkdirSync(uploadsDir, { recursive: true });
  const ext = ALLOWED_IMAGE_MIME_TO_EXT[detectedMime];
  const fileName = `${crypto3.randomUUID()}${ext}`;
  const destination = path2.resolve(uploadsDir, fileName);
  if (!destination.startsWith(uploadsDir + path2.sep)) {
    throw new Error("Caminho de arquivo inv\xE1lido.");
  }
  fs3.writeFileSync(destination, buffer);
  return {
    imageUrl: `/api/uploads/${fileName}`,
    fileName,
    mimeType: detectedMime,
    sizeBytes: buffer.byteLength
  };
}
function deleteLocalDevUpload(fileName) {
  if (!isValidUploadFileName(fileName) || isVercelRuntime()) {
    return false;
  }
  const uploadsDir = getWritableUploadsDir();
  const target = path2.resolve(uploadsDir, fileName);
  if (!target.startsWith(uploadsDir + path2.sep)) {
    return false;
  }
  if (fs3.existsSync(target)) {
    fs3.unlinkSync(target);
    return true;
  }
  return false;
}

// server/app.ts
var upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});
var STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/auth/callback"
};
var SPOTIFY_STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: SPOTIFY_CALLBACK_PATH
};
var PINTEREST_CONN_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/api/admin/pinterest"
};
var SPOTIFY_CONN_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/api/admin/spotify"
};
var CONN_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1e3;
function formatApiError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429")) {
    return {
      status: 429,
      message: "Cota ou plano da API Gemini atingido para este recurso. Verifique a chave configurada no servidor."
    };
  }
  if (msg.includes("PERMISSION_DENIED") || msg.includes("API_KEY_INVALID") || msg.includes("403")) {
    return {
      status: 403,
      message: "Chave da API Gemini sem permiss\xE3o ou inv\xE1lida. Verifique as vari\xE1veis de ambiente."
    };
  }
  return { status: 500, message: msg || "Erro interno ao processar requisi\xE7\xE3o." };
}
function readCookieString(req, name) {
  const val = req.cookies?.[name];
  return typeof val === "string" && val.length > 0 ? val : void 0;
}
function createApiApp(options = {}) {
  const { mountApiNotFound = true } = options;
  const app2 = express();
  app2.set("trust proxy", 1);
  app2.use(express.json({ limit: "10mb" }));
  app2.use(cookieParser());
  app2.get(["/auth/callback", "/auth/callback/"], async (req, res) => {
    const error = typeof req.query["error"] === "string" ? req.query["error"] : void 0;
    const errorDesc = typeof req.query["error_description"] === "string" ? req.query["error_description"] : void 0;
    const code = typeof req.query["code"] === "string" ? req.query["code"] : void 0;
    const state = typeof req.query["state"] === "string" ? req.query["state"] : void 0;
    const stateNonce = readCookieString(req, STATE_COOKIE_NAME);
    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);
    if (error) {
      res.status(400).type("html").send(renderOAuthCallbackHtml(false, errorDesc || `Autoriza\xE7\xE3o recusada (${error}).`));
      return;
    }
    const stateResult = consumePinterestOAuthState(state, stateNonce);
    if (!code || !stateResult.valid) {
      res.status(400).type("html").send(
        renderOAuthCallbackHtml(
          false,
          "Estado OAuth inv\xE1lido ou expirado. Verifique se cookies de terceiros est\xE3o habilitados no navegador e tente novamente."
        )
      );
      return;
    }
    try {
      const { encryptedConnection } = await exchangePinterestCodeForTokens(
        code,
        readCookieString(req, PINTEREST_CONN_COOKIE_NAME)
      );
      if (encryptedConnection.length <= 3600) {
        res.cookie(PINTEREST_CONN_COOKIE_NAME, encryptedConnection, {
          ...PINTEREST_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS
        });
      }
      res.status(200).type("html").send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error("Pinterest OAuth callback error:", err);
      const message = err instanceof Error ? err.message : "Falha ao trocar o c\xF3digo OAuth no Pinterest.";
      res.status(500).type("html").send(renderOAuthCallbackHtml(false, message));
    }
  });
  app2.get([SPOTIFY_CALLBACK_PATH, `${SPOTIFY_CALLBACK_PATH}/`], async (req, res) => {
    const error = typeof req.query["error"] === "string" ? req.query["error"] : void 0;
    const code = typeof req.query["code"] === "string" ? req.query["code"] : void 0;
    const state = typeof req.query["state"] === "string" ? req.query["state"] : void 0;
    const stateNonce = readCookieString(req, SPOTIFY_STATE_COOKIE_NAME);
    res.clearCookie(SPOTIFY_STATE_COOKIE_NAME, SPOTIFY_STATE_COOKIE_BASE);
    if (error) {
      res.status(400).type("html").send(renderSpotifyOAuthCallbackHtml(false, `Autoriza\xE7\xE3o Spotify recusada (${error}).`));
      return;
    }
    const stateResult = consumeSpotifyOAuthState(state, stateNonce);
    if (!code || !stateResult.valid) {
      res.status(400).type("html").send(
        renderSpotifyOAuthCallbackHtml(
          false,
          "Estado OAuth inv\xE1lido ou expirado. Verifique se cookies de terceiros est\xE3o habilitados no navegador e tente novamente."
        )
      );
      return;
    }
    try {
      const { encryptedConnection } = await exchangeSpotifyCodeForTokens(
        code,
        fetch,
        readCookieString(req, SPOTIFY_CONN_COOKIE_NAME)
      );
      if (encryptedConnection.length <= 3600) {
        res.cookie(SPOTIFY_CONN_COOKIE_NAME, encryptedConnection, {
          ...SPOTIFY_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS
        });
      }
      res.status(200).type("html").send(renderSpotifyOAuthCallbackHtml(true));
    } catch (err) {
      console.error("Spotify OAuth callback error:", err);
      const message = err instanceof Error ? err.message : "Falha ao trocar o c\xF3digo OAuth no Spotify.";
      res.status(500).type("html").send(renderSpotifyOAuthCallbackHtml(false, message));
    }
  });
  app2.get("/api/spotify/public", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const data = await getPublicSpotifyListeningData();
    res.json(data);
  });
  app2.get("/api/uploads/:filename", async (req, res) => {
    const rawName = String(req.params.filename || "");
    await serveUploadedPhoto(rawName, res);
  });
  app2.post("/api/search/semantic", async (req, res) => {
    const query = typeof req.body?.query === "string" ? req.body.query.trim() : "";
    if (!query) {
      res.json({ hits: [] });
      return;
    }
    try {
      const hits = await semanticSearchPublishedItems(query, 24);
      res.json({ hits });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message, hits: [] });
    }
  });
  app2.get("/api/search/similar/:itemId", async (req, res) => {
    const itemId = String(req.params.itemId || "");
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(itemId)) {
      res.status(400).json({ error: "ID inv\xE1lido.", hits: [] });
      return;
    }
    const hits = await findSimilarPublishedItems(itemId, 6);
    res.json({ hits });
  });
  app2.get("/api/admin/session", requireAdminAuth, async (req, res) => {
    const index = await loadEmbeddingsIndex();
    res.json({
      authenticated: true,
      admin: req.adminUser,
      indexedEmbeddingsCount: Object.keys(index).length
    });
  });
  app2.get("/api/admin/pinterest/status", requireAdminAuth, async (req, res) => {
    const status = await getPinterestConnectionStatus(
      readCookieString(req, PINTEREST_CONN_COOKIE_NAME)
    );
    res.json(status);
  });
  app2.get("/api/admin/pinterest/auth-url", requireAdminAuth, (req, res) => {
    try {
      const adminUid = req.adminUser?.uid || "owner";
      const { url, nonce } = buildPinterestAuthorizeUrl(adminUid);
      res.cookie(STATE_COOKIE_NAME, nonce, {
        ...STATE_COOKIE_BASE,
        maxAge: 10 * 60 * 1e3
      });
      res.json({ url });
    } catch (err) {
      const message = err instanceof Error ? err.message : "N\xE3o foi poss\xEDvel iniciar a conex\xE3o OAuth com o Pinterest.";
      res.status(400).json({ error: message });
    }
  });
  app2.post("/api/admin/pinterest/disconnect", requireAdminAuth, async (_req, res) => {
    await disconnectPinterestAccount();
    res.clearCookie(PINTEREST_CONN_COOKIE_NAME, PINTEREST_CONN_COOKIE_BASE);
    res.json({ disconnected: true });
  });
  app2.get("/api/admin/pinterest/boards", requireAdminAuth, async (req, res) => {
    try {
      const { boards, encryptedConnection } = await fetchPinterestBoards(
        readCookieString(req, PINTEREST_CONN_COOKIE_NAME)
      );
      if (encryptedConnection && encryptedConnection.length <= 3600) {
        res.cookie(PINTEREST_CONN_COOKIE_NAME, encryptedConnection, {
          ...PINTEREST_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS
        });
      }
      res.json({ boards });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao listar boards da conta Pinterest.";
      res.status(400).json({ error: message });
    }
  });
  app2.post("/api/admin/pinterest/selected-boards", requireAdminAuth, async (req, res) => {
    const boardIds = Array.isArray(req.body?.boardIds) ? req.body.boardIds.filter((id) => typeof id === "string") : [];
    try {
      const { selectedBoardIds, encryptedConnection } = await saveSelectedBoardIds(
        boardIds,
        readCookieString(req, PINTEREST_CONN_COOKIE_NAME)
      );
      if (encryptedConnection && encryptedConnection.length <= 3600) {
        res.cookie(PINTEREST_CONN_COOKIE_NAME, encryptedConnection, {
          ...PINTEREST_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS
        });
      }
      res.json({ selectedBoardIds });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao salvar boards selecionados.";
      res.status(400).json({ error: message });
    }
  });
  app2.post("/api/admin/pinterest/import", requireAdminAuth, async (req, res) => {
    const boardIds = Array.isArray(req.body?.boardIds) ? req.body.boardIds.filter((id) => typeof id === "string") : [];
    const existingPinIds = Array.isArray(req.body?.existingPinIds) ? req.body.existingPinIds.filter((id) => typeof id === "string") : [];
    const mode = req.body?.mode === "sync" ? "sync" : "initial";
    const requestedMax = typeof req.body?.maxPins === "number" && Number.isFinite(req.body.maxPins) ? Math.min(MAX_PINTEREST_PINS, Math.max(1, Math.round(req.body.maxPins))) : MAX_PINTEREST_PINS;
    if (boardIds.length === 0) {
      res.status(400).json({
        error: "Selecione ao menos um board do Pinterest antes de importar ou sincronizar."
      });
      return;
    }
    try {
      const { result, encryptedConnection } = await fetchPinterestPinsForBoards({
        boardIds,
        maxPins: requestedMax,
        mode,
        existingPinIds,
        cookieBackup: readCookieString(req, PINTEREST_CONN_COOKIE_NAME)
      });
      if (encryptedConnection && encryptedConnection.length <= 3600) {
        res.cookie(PINTEREST_CONN_COOKIE_NAME, encryptedConnection, {
          ...PINTEREST_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS
        });
      }
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao importar Pins da Pinterest API v5.";
      res.status(400).json({ error: message });
    }
  });
  app2.get("/api/admin/spotify/status", requireAdminAuth, async (req, res) => {
    const status = await getSpotifyConnectionStatus(
      readCookieString(req, SPOTIFY_CONN_COOKIE_NAME)
    );
    res.json(status);
  });
  app2.get("/api/admin/spotify/auth-url", requireAdminAuth, (req, res) => {
    try {
      const adminUid = req.adminUser?.uid || "owner";
      const { url, nonce } = buildSpotifyAuthorizeUrl(adminUid);
      res.cookie(SPOTIFY_STATE_COOKIE_NAME, nonce, {
        ...SPOTIFY_STATE_COOKIE_BASE,
        maxAge: 10 * 60 * 1e3
      });
      res.json({ url });
    } catch (err) {
      const message = err instanceof Error ? err.message : "N\xE3o foi poss\xEDvel iniciar a conex\xE3o OAuth com o Spotify.";
      res.status(400).json({ error: message });
    }
  });
  app2.post("/api/admin/spotify/disconnect", requireAdminAuth, async (_req, res) => {
    await disconnectSpotifyAccount();
    res.clearCookie(SPOTIFY_CONN_COOKIE_NAME, SPOTIFY_CONN_COOKIE_BASE);
    res.json({ disconnected: true });
  });
  app2.post("/api/admin/spotify/sync/taste", requireAdminAuth, async (req, res) => {
    try {
      const { snapshot, encryptedConnection } = await syncSpotifyMusicTaste(
        fetch,
        readCookieString(req, SPOTIFY_CONN_COOKIE_NAME)
      );
      if (encryptedConnection && encryptedConnection.length <= 3600) {
        res.cookie(SPOTIFY_CONN_COOKIE_NAME, encryptedConnection, {
          ...SPOTIFY_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS
        });
      }
      res.json({ snapshot });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao sincronizar artistas e m\xFAsicas mais ouvidos no Spotify.";
      res.status(400).json({ error: message });
    }
  });
  app2.post("/api/admin/spotify/sync/playlists", requireAdminAuth, async (req, res) => {
    try {
      const { snapshot, encryptedConnection } = await syncSpotifyPlaylists(
        fetch,
        readCookieString(req, SPOTIFY_CONN_COOKIE_NAME)
      );
      if (encryptedConnection && encryptedConnection.length <= 3600) {
        res.cookie(SPOTIFY_CONN_COOKIE_NAME, encryptedConnection, {
          ...SPOTIFY_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS
        });
      }
      res.json({ snapshot });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao atualizar playlists da conta Spotify.";
      res.status(400).json({ error: message });
    }
  });
  app2.post("/api/admin/spotify/playlists/visibility", requireAdminAuth, async (req, res) => {
    const visiblePlaylistIds = Array.isArray(req.body?.visiblePlaylistIds) ? req.body.visiblePlaylistIds.filter((id) => typeof id === "string") : [];
    const snapshot = await saveSpotifyVisiblePlaylistIds(visiblePlaylistIds);
    res.json({ snapshot });
  });
  app2.delete("/api/admin/spotify/snapshot", requireAdminAuth, async (_req, res) => {
    const snapshot = await clearSpotifySnapshot();
    res.json({ snapshot });
  });
  app2.post(
    "/api/admin/upload",
    requireAdminAuth,
    upload.single("photo"),
    (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: "Nenhum arquivo enviado." });
        return;
      }
      try {
        const uploaded = saveLocalDevUpload(req.file.buffer);
        res.json(uploaded);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Falha ao salvar imagem.";
        if (message.startsWith("STORAGE_REQUIRED:")) {
          res.status(503).json({ error: message.replace(/^STORAGE_REQUIRED:\s*/, "") });
          return;
        }
        res.status(400).json({ error: message });
      }
    }
  );
  app2.delete("/api/admin/upload/:filename", requireAdminAuth, (req, res) => {
    const rawName = String(req.params.filename || "");
    if (!isValidUploadFileName(rawName)) {
      res.status(400).json({ error: "Nome de arquivo inv\xE1lido." });
      return;
    }
    deleteLocalDevUpload(rawName);
    res.json({ deleted: true });
  });
  app2.post("/api/admin/ai/caption", requireAdminAuth, async (req, res) => {
    const imageUrl = typeof req.body?.imageUrl === "string" ? req.body.imageUrl : "";
    const existingNotes = typeof req.body?.existingNotes === "string" ? req.body.existingNotes : "";
    const loaded = await readUploadedImageForAi(imageUrl);
    if (!loaded) {
      res.status(400).json({
        error: "Envie uma fotografia salva no Firebase Storage ou na galeria para an\xE1lise visual."
      });
      return;
    }
    try {
      const suggestion = await suggestPhotoEditorialMetadata({
        imageBase64: loaded.buffer.toString("base64"),
        mimeType: loaded.mimeType,
        existingNotes
      });
      res.json(suggestion);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app2.post("/api/admin/ai/index-item", requireAdminAuth, async (req, res) => {
    const id = typeof req.body?.id === "string" ? req.body.id : "";
    const visibility = req.body?.visibility === "draft" ? "draft" : "published";
    const textSummary = typeof req.body?.textSummary === "string" ? req.body.textSummary : "";
    const imageUrl = typeof req.body?.imageUrl === "string" ? req.body.imageUrl : "";
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || !textSummary.trim()) {
      res.status(400).json({ error: "Dados insuficientes para indexa\xE7\xE3o sem\xE2ntica." });
      return;
    }
    const loaded = imageUrl ? await readUploadedImageForAi(imageUrl) : null;
    try {
      const result = await indexGalleryItemEmbedding({
        id,
        visibility,
        textSummary,
        imageBuffer: loaded?.buffer,
        imageMimeType: loaded?.mimeType
      });
      res.json(result);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app2.delete("/api/admin/ai/index-item/:itemId", requireAdminAuth, async (req, res) => {
    const itemId = String(req.params.itemId || "");
    if (/^[a-zA-Z0-9_-]{1,128}$/.test(itemId)) {
      await removeEmbeddingRecord(itemId);
    }
    res.json({ removed: true });
  });
  app2.post("/api/admin/ai/remove-items", requireAdminAuth, async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter(
      (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id)
    ) : [];
    const removed = await removeEmbeddingRecords(ids.slice(0, 500));
    res.json({ removed });
  });
  app2.post("/api/admin/ai/curate", requireAdminAuth, async (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const question = typeof req.body?.question === "string" && req.body.question.trim() ? req.body.question.trim() : "Avalie o ritmo visual, a coer\xEAncia est\xE9tica e o equil\xEDbrio entre fotografias pessoais e Pins do Pinterest.";
    try {
      const result = await runHighThinkingCurationReview({
        summaryItems: items,
        question
      });
      res.json(result);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app2.post("/api/admin/ai/search-grounding", requireAdminAuth, async (req, res) => {
    const query = typeof req.body?.query === "string" ? req.body.query.trim() : "";
    if (!query) {
      res.status(400).json({ error: "Informe uma consulta para pesquisa." });
      return;
    }
    try {
      const result = await runGroundedReferenceSearch(query);
      res.json(result);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app2.post("/api/admin/ai/deep-research", requireAdminAuth, async (req, res) => {
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    if (!prompt) {
      res.status(400).json({ error: "Informe o tema da pesquisa aprofundada." });
      return;
    }
    try {
      const started = await startDeepResearchTask(prompt);
      res.json(started);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app2.get("/api/admin/ai/deep-research/:interactionId", requireAdminAuth, async (req, res) => {
    const interactionId = String(req.params.interactionId || "").trim();
    if (!interactionId || interactionId.length > 200) {
      res.status(400).json({ error: "ID de pesquisa inv\xE1lido." });
      return;
    }
    try {
      const status = await getDeepResearchStatus(interactionId);
      res.json(status);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  if (mountApiNotFound) {
    app2.all("/api/*", (_req, res) => {
      res.status(404).json({ error: "Endpoint da API n\xE3o encontrado." });
    });
  }
  return app2;
}
var app = createApiApp();
var app_default = app;

// server/vercelEntry.ts
var vercelEntry_default = app_default;
export default vercelEntry_default;
