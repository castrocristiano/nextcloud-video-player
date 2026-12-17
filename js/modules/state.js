import { apiGet, apiPut } from "./api.js";
import { computeProgressEntry } from "./formatters.js";

const LEGACY_PREFS_CACHE_KEY = "ncvp:prefs";
const PREFS_CACHE_PREFIX = "ncvp:prefs:";
const PROGRESS_CACHE_PREFIX = "ncvp:progress:";
const VALID_SUBTITLE_BACKGROUNDS = new Set(["dark", "black", "navy", "none"]);

export function getPrefsCacheKey(userId = "") {
  const cleanUser = String(userId || "").trim();
  return cleanUser ? `${PREFS_CACHE_PREFIX}${cleanUser}` : null;
}

export function getDefaultPreferences() {
  return {
    playbackRate: 1.0,
    autoPlayNext: true,
    sortBy: "name_asc",
    volume: 1.0,
    muted: false,
    preferredSubtitle: null,
    lastRootId: null,
    lastFolderPath: null,
    subtitleScale: 1.0,
    subtitleBackground: "dark",
  };
}

export function createAppState(initialUserId = "") {
  const userId = String(initialUserId || "").trim();
  return {
    userId,
    roots: [],
    lastWatched: null,
    capabilities: { ffmpegEnabled: false },
    activeRootId: "",
    currentPath: "/",
    breadcrumbs: [],
    folders: [],
    videos: [],
    searchQuery: "",
    isSearching: false,
    prefs: loadCachedPreferences(userId),
    progressByVideoId: new Map(),
    // Player state
    currentVideoIndex: -1,
    currentVideo: null,
    activeSessionToken: "",
    triedTranscodeFallback: false,
    triedResumeFallback: false,
    isTranscodedStream: false,
    transcodeBaseOffset: 0,
    subtitleSyncOffset: 0,
    totalDuration: 0,
    isDraggingSeek: false,
    // Folder Picker state
    pickerCurrentPath: "/",
    pickerSelectedPaths: new Set(),
  };
}

export function loadCachedPreferences(userId = "") {
  const defaults = getDefaultPreferences();
  try {
    if (localStorage.getItem(LEGACY_PREFS_CACHE_KEY) !== null) {
      localStorage.removeItem(LEGACY_PREFS_CACHE_KEY);
    }
    const cacheKey = getPrefsCacheKey(userId);
    if (!cacheKey) {
      return defaults;
    }
    const raw = localStorage.getItem(cacheKey);
    if (!raw) {
      return defaults;
    }
    const parsed = JSON.parse(raw);
    const parsedScale = Number(parsed.subtitleScale);
    const subtitleScale =
      Number.isFinite(parsedScale) && parsedScale > 0
        ? Math.round(Math.min(2.0, Math.max(0.75, parsedScale)) * 100) / 100
        : 1.0;
    const subtitleBackground = VALID_SUBTITLE_BACKGROUNDS.has(
      parsed.subtitleBackground
    )
      ? parsed.subtitleBackground
      : "dark";

    return {
      playbackRate: Number(parsed.playbackRate) || 1.0,
      autoPlayNext:
        typeof parsed.autoPlayNext === "boolean" ? parsed.autoPlayNext : true,
      sortBy: parsed.sortBy || "name_asc",
      volume:
        typeof parsed.volume === "number"
          ? Math.min(1, Math.max(0, parsed.volume))
          : 1.0,
      muted: Boolean(parsed.muted),
      preferredSubtitle: parsed.preferredSubtitle || null,
      lastRootId: parsed.lastRootId || null,
      lastFolderPath: parsed.lastFolderPath || null,
      subtitleScale,
      subtitleBackground,
    };
  } catch {
    return defaults;
  }
}

export function cachePreferencesLocally(prefs, userId = "") {
  try {
    const cacheKey = getPrefsCacheKey(userId);
    if (!cacheKey) {
      return;
    }
    localStorage.setItem(cacheKey, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export async function syncPreferencesFromServer(state) {
  try {
    const data = await apiGet("/api/v1/preferences");
    if (data?.preferences) {
      state.prefs = {
        ...getDefaultPreferences(),
        ...data.preferences,
      };
      cachePreferencesLocally(state.prefs, state.userId);
    }
  } catch {
    // Keep cached preferences on offline/error
  }
  return state.prefs;
}

export async function savePreferencesToServer(state, partialPrefs = {}) {
  state.prefs = {
    ...state.prefs,
    ...partialPrefs,
  };
  cachePreferencesLocally(state.prefs, state.userId);

  try {
    const data = await apiPut("/api/v1/preferences", state.prefs);
    if (data?.preferences) {
      state.prefs = {
        ...state.prefs,
        ...data.preferences,
      };
      cachePreferencesLocally(state.prefs, state.userId);
    }
  } catch {
    // Keep optimistic update
  }
  return state.prefs;
}

export function getVideoProgress(state, video) {
  if (!video) {
    return null;
  }
  const videoId = video.id || `${video.rootId}:${video.relativePath}`;
  if (video.progress && typeof video.progress === "object") {
    state.progressByVideoId.set(videoId, video.progress);
    return video.progress;
  }
  if (state.progressByVideoId.has(videoId)) {
    return state.progressByVideoId.get(videoId);
  }
  try {
    const raw = localStorage.getItem(
      `${PROGRESS_CACHE_PREFIX}${state.userId || "anon"}:${videoId}`
    );
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function recordLocalVideoProgress(
  state,
  video,
  currentTime,
  duration,
  forceCompleted = false
) {
  if (!video) {
    return null;
  }
  const videoId = video.id || `${video.rootId}:${video.relativePath}`;
  const entry = computeProgressEntry(
    videoId,
    currentTime,
    duration,
    forceCompleted
  );
  if (!entry) {
    return null;
  }
  video.progress = entry;
  state.progressByVideoId.set(videoId, entry);
  try {
    localStorage.setItem(
      `${PROGRESS_CACHE_PREFIX}${state.userId || "anon"}:${videoId}`,
      JSON.stringify(entry)
    );
  } catch {
    // Ignore localStorage quota failures
  }
  return entry;
}
