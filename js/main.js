(function () {
  "use strict";

  // --- js/modules/i18n.js ---
const APP_ID = "folder_video_player";

function interpolate(template, vars = {}) {
  if (!vars || typeof vars !== "object") {
    return template;
  }
  return String(template).replace(/\{(\w+)\}/g, (match, key) => {
    return Object.hasOwn(vars, key) ? String(vars[key]) : match;
  });
}

function tryBrowserTranslate(text, vars) {
  if (typeof window === "undefined") {
    return null;
  }
  if (typeof window.t === "function") {
    const translated = window.t(APP_ID, text, vars);
    if (typeof translated === "string" && translated.length > 0) {
      return interpolate(translated, vars);
    }
  }
  if (window.OC?.L10N && typeof window.OC.L10N.translate === "function") {
    const translated = window.OC.L10N.translate(APP_ID, text, vars);
    if (typeof translated === "string" && translated.length > 0) {
      return interpolate(translated, vars);
    }
  }
  return null;
}

function translate(text, vars = {}) {
  return tryBrowserTranslate(text, vars) ?? interpolate(text, vars);
}

function tryBrowserPlural(singular, plural, safeCount, mergedVars) {
  if (typeof window === "undefined") {
    return null;
  }
  if (typeof window.n === "function") {
    const translated = window.n(APP_ID, singular, plural, safeCount, mergedVars);
    if (typeof translated === "string" && translated.length > 0) {
      return interpolate(translated, mergedVars);
    }
  }
  if (window.OC?.L10N && typeof window.OC.L10N.translatePlural === "function") {
    const translated = window.OC.L10N.translatePlural(
      APP_ID,
      singular,
      plural,
      safeCount,
      mergedVars
    );
    if (typeof translated === "string" && translated.length > 0) {
      return interpolate(translated, mergedVars);
    }
  }
  return null;
}

function translatePlural(singular, plural, count, vars = {}) {
  const safeCount = Number.isFinite(Number(count)) ? Number(count) : 0;
  const mergedVars = { count: safeCount, ...vars };

  const browserResult = tryBrowserPlural(singular, plural, safeCount, mergedVars);
  if (browserResult !== null) {
    return browserResult;
  }

  const chosen = safeCount === 1 ? singular : plural;
  return interpolate(chosen.replaceAll("%n", String(safeCount)), mergedVars);
}

function getLocale() {
  if (typeof window !== "undefined") {
    if (window.OC !== undefined && typeof window.OC.getLocale === "function") {
      const loc = window.OC.getLocale();
      if (loc && typeof loc === "string") {
        return loc.replaceAll("_", "-");
      }
    }
    if (typeof document !== "undefined" && document.documentElement?.lang) {
      return document.documentElement.lang.replaceAll("_", "-");
    }
  }
  return "en";
}

const t = translate;
const n = translatePlural;

  // --- js/modules/api.js ---
function buildAppUrl(path, queryParams = {}) {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  let baseUrl = `/apps/${APP_ID}${cleanPath}`;

  if (
    typeof window !== "undefined" &&
    window.OC &&
    typeof window.OC.generateUrl === "function"
  ) {
    baseUrl = window.OC.generateUrl(`/apps/${APP_ID}${cleanPath}`);
  }

  const entries = Object.entries(queryParams).filter(
    ([, val]) => val !== undefined && val !== null && val !== ""
  );
  if (entries.length === 0) {
    return baseUrl;
  }

  const search = new URLSearchParams();
  for (const [key, val] of entries) {
    search.set(key, String(val));
  }
  const sep = baseUrl.includes("?") ? "&" : "?";
  return `${baseUrl}${sep}${search.toString()}`;
}

function getRequestToken() {
  if (typeof window !== "undefined" && window.OC?.requestToken) {
    return String(window.OC.requestToken);
  }
  if (typeof document !== "undefined" && document.head?.dataset?.requesttoken) {
    return String(document.head.dataset.requesttoken);
  }
  return "";
}

async function requestJson(method, path, { query = {}, body = null, keepalive = false } = {}) {
  const url = buildAppUrl(path, query);
  const headers = {
    Accept: "application/json",
  };

  const token = getRequestToken();
  if (token) {
    headers.requesttoken = token;
  }

  const options = {
    method,
    headers,
    credentials: "same-origin",
    keepalive: Boolean(keepalive),
  };

  if (body !== null && method !== "GET") {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  const response = await fetch(url, options);
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errMessage =
      payload?.error?.message || `HTTP Error ${response.status}`;
    const err = new Error(errMessage);
    err.status = response.status;
    err.payload = payload?.error || payload;
    throw err;
  }

  return payload;
}

function apiGet(path, query = {}) {
  return requestJson("GET", path, { query });
}

function apiPost(path, body = {}, options = {}) {
  return requestJson("POST", path, { body, ...options });
}

function apiPut(path, body = {}, options = {}) {
  return requestJson("PUT", path, { body, ...options });
}

function apiDelete(path, query = {}) {
  return requestJson("DELETE", path, { query });
}

function sendSessionCloseBeacon(sessionToken, payload = {}) {
  if (!sessionToken) {
    return false;
  }
  const token = getRequestToken();
  const url = buildAppUrl(`/api/v1/sessions/${encodeURIComponent(sessionToken)}/close`, {
    requesttoken: token,
  });

  if (typeof fetch === "function") {
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { requesttoken: token } : {}),
      },
      body: JSON.stringify(payload),
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => {});
    return true;
  }
  return false;
}

  // --- js/modules/formatters.js ---
const COMPLETION_THRESHOLD = 0.95;

function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(
    units.length - 1,
    Math.floor(Math.log(num) / Math.log(1024))
  );
  const val = num / Math.pow(1024, idx);
  return `${idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatDate(isoStr, localeOverride = null) {
  if (!isoStr) {
    return "";
  }
  try {
    const date = new Date(isoStr);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    const locale = localeOverride || getLocale() || "en";
    return new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(date);
  } catch {
    return "";
  }
}

function formatDuration(seconds) {
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec < 0) {
    return "00:00";
  }
  const total = Math.floor(sec);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remSeconds = total % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(remSeconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function computeProgressEntry(videoId, currentTime, duration, forceCompleted = false) {
  const dur = Number(duration);
  const cur = Math.max(0, Number(currentTime) || 0);
  if (!videoId || !Number.isFinite(dur) || dur <= 0) {
    return null;
  }
  const ratio = Math.min(1, Math.max(0, cur / dur));
  const completed = Boolean(forceCompleted || ratio >= COMPLETION_THRESHOLD);
  return {
    videoId,
    currentTime: completed ? 0 : cur,
    duration: dur,
    progressRatio: completed ? 1.0 : ratio,
    completed,
    updatedAt: Date.now(),
  };
}

  // --- js/modules/state.js ---
const LEGACY_PREFS_CACHE_KEY = "ncvp:prefs";
const PREFS_CACHE_PREFIX = "ncvp:prefs:";
const PROGRESS_CACHE_PREFIX = "ncvp:progress:";
const VALID_SUBTITLE_BACKGROUNDS = new Set(["dark", "black", "navy", "none"]);

function getPrefsCacheKey(userId = "") {
  const cleanUser = String(userId || "").trim();
  return cleanUser ? `${PREFS_CACHE_PREFIX}${cleanUser}` : null;
}

function getDefaultPreferences() {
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

function createAppState(initialUserId = "") {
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

function loadCachedPreferences(userId = "") {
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

function cachePreferencesLocally(prefs, userId = "") {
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

async function syncPreferencesFromServer(state) {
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

async function savePreferencesToServer(state, partialPrefs = {}) {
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

function getVideoProgress(state, video) {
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

function recordLocalVideoProgress(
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

  // --- js/modules/session.js ---
const HEARTBEAT_INTERVAL_MS = 15000;

class PlaybackSessionManager {
  constructor(state, { onSessionError = null } = {}) {
    this.state = state;
    this.onSessionError = onSessionError;
    this.heartbeatTimer = null;
  }

  async startSession(video, streamMode = "direct") {
    await this.closeCurrentSession();

    const response = await apiPost("/api/v1/sessions", {
      rootId: video.rootId,
      path: video.relativePath,
      streamMode,
    });

    this.state.activeSessionToken = response.sessionToken || "";
    if (response.progress) {
      video.progress = response.progress;
      this.state.progressByVideoId.set(video.id, response.progress);
    }

    return response;
  }

  startHeartbeatLoop(getPlaybackSnapshot) {
    this.stopHeartbeatLoop();
    this.heartbeatTimer = setInterval(() => {
      const snapshot = getPlaybackSnapshot();
      if (snapshot) {
        this.sendHeartbeat(snapshot).catch((err) => {
          if (typeof this.onSessionError === "function") {
            this.onSessionError(err);
          }
        });
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  stopHeartbeatLoop() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  async sendHeartbeat({
    currentTime = 0,
    duration = 0,
    status = "active",
    completed = false,
  } = {}) {
    const token = this.state.activeSessionToken;
    if (!token) {
      return null;
    }

    if (this.state.currentVideo && duration > 0) {
      recordLocalVideoProgress(
        this.state,
        this.state.currentVideo,
        currentTime,
        duration,
        completed
      );
    }

    const res = await apiPut(`/api/v1/sessions/${encodeURIComponent(token)}/heartbeat`, {
      currentTime,
      duration,
      status,
      completed,
    });

    if (res?.progress && this.state.currentVideo) {
      this.state.currentVideo.progress = res.progress;
      this.state.progressByVideoId.set(this.state.currentVideo.id, res.progress);
    }

    return res;
  }

  async closeCurrentSession({
    currentTime = null,
    duration = null,
    completed = false,
    useBeacon = false,
  } = {}) {
    this.stopHeartbeatLoop();
    const token = this.state.activeSessionToken;
    if (!token) {
      return null;
    }
    this.state.activeSessionToken = "";

    const payload = {};
    if (Number.isFinite(currentTime) && Number.isFinite(duration) && duration > 0) {
      payload.currentTime = currentTime;
      payload.duration = duration;
      payload.completed = Boolean(completed);
      if (this.state.currentVideo) {
        recordLocalVideoProgress(
          this.state,
          this.state.currentVideo,
          currentTime,
          duration,
          completed
        );
      }
    }

    if (useBeacon) {
      sendSessionCloseBeacon(token, payload);
      return null;
    }

    try {
      return await apiPost(
        `/api/v1/sessions/${encodeURIComponent(token)}/close`,
        payload
      );
    } catch {
      return null;
    }
  }

  async fetchActiveSessions() {
    return apiGet("/api/v1/sessions");
  }

  async revokeSession(sessionToken) {
    if (sessionToken === this.state.activeSessionToken) {
      this.stopHeartbeatLoop();
      this.state.activeSessionToken = "";
    }
    return apiDelete(`/api/v1/sessions/${encodeURIComponent(sessionToken)}`);
  }
}

  // --- js/modules/catalog.js ---
function renderContinueWatching(dom, state, onResumeLastWatched) {
  if (!dom.continueWatchingBanner) {
    return;
  }
  const lw = state.lastWatched;
  if (!lw?.rootId || !lw.relativePath) {
    dom.continueWatchingBanner.classList.add("hidden");
    return;
  }

  if (dom.continueWatchingTitle) {
    dom.continueWatchingTitle.textContent = lw.name || lw.relativePath;
  }
  if (dom.continueWatchingMeta) {
    const curStr = formatDuration(lw.currentTime || 0);
    const durStr = lw.duration > 0 ? ` / ${formatDuration(lw.duration)}` : "";
    dom.continueWatchingMeta.textContent = `${lw.rootLabel || ""} • ${curStr}${durStr}`;
  }
  if (dom.continueWatchingBtn) {
    dom.continueWatchingBtn.onclick = () => onResumeLastWatched(lw);
  }
  dom.continueWatchingBanner.classList.remove("hidden");
}

function renderRootsTabs(dom, state, onSelectRoot) {
  if (!dom.rootsTabs) {
    return;
  }
  dom.rootsTabs.innerHTML = "";

  if (!state.roots || state.roots.length === 0) {
    dom.rootsBarSection?.classList.add("hidden");
    return;
  }

  dom.rootsBarSection?.classList.remove("hidden");
  for (const root of state.roots) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className =
      "ncvp-root-tab" + (root.id === state.activeRootId ? " active" : "");
    const scopeLabel =
      root.scope === "global" ? ` (${t("Global")})` : "";
    btn.textContent = `${root.label}${scopeLabel}`;
    btn.addEventListener("click", () => onSelectRoot(root.id));
    dom.rootsTabs.appendChild(btn);
  }
}

function renderBreadcrumbs(dom, state, onNavigatePath) {
  if (!dom.breadcrumbsList) {
    return;
  }
  dom.breadcrumbsList.innerHTML = "";

  if (state.isSearching) {
    const li = document.createElement("li");
    li.textContent = t("Search results for \"{query}\"", {
      query: state.searchQuery,
    });
    dom.breadcrumbsList.appendChild(li);
    return;
  }

  const crumbs = state.breadcrumbs || [];
  crumbs.forEach((crumb, idx) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ncvp-breadcrumb-btn";
    btn.textContent = crumb.label;
    btn.addEventListener("click", () => onNavigatePath(crumb.path));
    li.appendChild(btn);

    if (idx < crumbs.length - 1) {
      const sep = document.createElement("span");
      sep.textContent = " / ";
      li.appendChild(sep);
    }
    dom.breadcrumbsList.appendChild(li);
  });
}

function renderFoldersSection(dom, state, folders, onOpenFolder) {
  if (!dom.foldersSection || !dom.foldersGrid || !dom.foldersCount) {
    return;
  }
  dom.foldersGrid.innerHTML = "";
  dom.foldersCount.textContent = String(folders.length);
  if (folders.length === 0 || state.isSearching) {
    dom.foldersSection.classList.add("hidden");
    return;
  }
  dom.foldersSection.classList.remove("hidden");
  for (const folder of folders) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "ncvp-folder-card";
    const title = document.createElement("strong");
    title.textContent = folder.name;
    card.appendChild(title);
    card.addEventListener("click", () => onOpenFolder(folder.relativePath));
    dom.foldersGrid.appendChild(card);
  }
}

function createVideoCard(video, index, state, onPlayVideo) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "ncvp-video-card";

  const thumbWrap = document.createElement("div");
  thumbWrap.className = "ncvp-video-thumb-wrap";

  const img = document.createElement("img");
  img.className = "ncvp-video-thumb";
  img.loading = "lazy";
  img.alt = video.title || video.name;
  img.src = buildAppUrl(`/api/v1/thumb/${encodeURIComponent(video.rootId)}`, {
    path: video.relativePath,
  });
  thumbWrap.appendChild(img);

  const prog = getVideoProgress(state, video);
  if (prog && !prog.completed && prog.progressRatio > 0) {
    const barWrap = document.createElement("div");
    barWrap.className = "ncvp-progress-bar-wrap";
    const fill = document.createElement("div");
    fill.className = "ncvp-progress-bar-fill";
    fill.style.width = `${Math.round(prog.progressRatio * 100)}%`;
    barWrap.appendChild(fill);
    thumbWrap.appendChild(barWrap);
  }

  const body = document.createElement("div");
  body.className = "ncvp-video-body";

  const h3 = document.createElement("h3");
  h3.className = "ncvp-video-title";
  h3.textContent = video.name;
  body.appendChild(h3);

  const meta = document.createElement("div");
  meta.className = "ncvp-video-meta";
  const sizeSpan = document.createElement("span");
  sizeSpan.textContent = formatBytes(video.size);
  meta.appendChild(sizeSpan);

  const dateStr = formatDate(video.modifiedAt);
  if (dateStr) {
    const dateSpan = document.createElement("span");
    dateSpan.textContent = dateStr;
    meta.appendChild(dateSpan);
  }

  if (state.isSearching && video.rootLabel) {
    const locSpan = document.createElement("span");
    locSpan.textContent = `${video.rootLabel}:${video.folderPath || "/"}`;
    meta.appendChild(locSpan);
  }

  body.appendChild(meta);
  card.appendChild(thumbWrap);
  card.appendChild(body);
  card.addEventListener("click", () => onPlayVideo(index));
  return card;
}

function renderCatalogEmptyState(dom, state, folders, videos) {
  if (!dom.emptyState) {
    return;
  }
  const isEmpty =
    (state.isSearching && videos.length === 0) ||
    (!state.isSearching && folders.length === 0 && videos.length === 0);

  if (!isEmpty) {
    dom.emptyState.classList.add("hidden");
    return;
  }

  dom.emptyState.classList.remove("hidden");
  if (state.roots.length === 0) {
    dom.emptyTitle.textContent = t("No library folders configured");
    dom.emptyDescription.textContent = t(
      "Select one or more Nextcloud folders to start browsing and watching your videos."
    );
    dom.emptyResetSearchBtn?.classList.add("hidden");
  } else if (state.isSearching) {
    dom.emptyTitle.textContent = t("No matching videos found");
    dom.emptyDescription.textContent = t(
      "No videos matched your search term across the configured folders."
    );
    dom.emptyResetSearchBtn?.classList.remove("hidden");
  } else {
    dom.emptyTitle.textContent = t("This folder has no videos");
    dom.emptyDescription.textContent = t(
      "Choose another folder or add more folders to your library."
    );
    dom.emptyResetSearchBtn?.classList.add("hidden");
  }
}

function renderCatalog(dom, state, { onOpenFolder, onPlayVideo }) {
  const folders = state.folders || [];
  const videos = state.videos || [];

  renderFoldersSection(dom, state, folders, onOpenFolder);

  if (dom.videosSection && dom.videosGrid && dom.videosCount) {
    dom.videosGrid.innerHTML = "";
    dom.videosCount.textContent = String(videos.length);
    if (videos.length === 0) {
      dom.videosSection.classList.add("hidden");
    } else {
      dom.videosSection.classList.remove("hidden");
      videos.forEach((video, index) => {
        dom.videosGrid.appendChild(createVideoCard(video, index, state, onPlayVideo));
      });
    }
  }

  renderCatalogEmptyState(dom, state, folders, videos);
}

  // --- js/modules/picker.js ---
function renderActiveRootsInModal(dom, state, onRemoveRoot) {
  if (!dom.activeRootsList) {
    return;
  }
  dom.activeRootsList.innerHTML = "";

  if (!state.roots || state.roots.length === 0) {
    const li = document.createElement("li");
    li.className = "ncvp-root-item";
    li.textContent = t("No folders configured yet.");
    dom.activeRootsList.appendChild(li);
    return;
  }

  for (const root of state.roots) {
    const li = document.createElement("li");
    li.className = "ncvp-root-item";

    const info = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = root.label;
    const sub = document.createElement("span");
    sub.textContent = ` (${root.path})`;
    info.appendChild(strong);
    info.appendChild(sub);
    li.appendChild(info);

    if (root.scope === "global") {
      const badge = document.createElement("span");
      badge.className = "ncvp-badge";
      badge.textContent = t("Pre-configured by Admin");
      li.appendChild(badge);
    } else {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ncvp-btn ncvp-btn-danger ncvp-btn-sm";
      btn.textContent = t("Remove");
      btn.addEventListener("click", () => onRemoveRoot(root.id));
      li.appendChild(btn);
    }

    dom.activeRootsList.appendChild(li);
  }
}

function updatePickerSelectionCount(dom, state) {
  const count = state.pickerSelectedPaths.size;
  if (dom.pickerSelectedCount) {
    dom.pickerSelectedCount.textContent = n(
      "%n folder selected",
      "%n folders selected",
      count
    );
  }
  if (dom.addSelectedDirsBtn) {
    dom.addSelectedDirsBtn.disabled = count === 0;
  }
}

async function loadPickerDirectory(dom, state, path = "/") {
  const listing = await apiGet("/api/v1/picker", { path });
  state.pickerCurrentPath = listing.currentPath || "/";

  if (dom.pickerBreadcrumbsList) {
    dom.pickerBreadcrumbsList.innerHTML = "";
    for (const crumb of listing.breadcrumbs || []) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ncvp-breadcrumb-btn";
      btn.textContent = crumb.label;
      btn.addEventListener("click", () => loadPickerDirectory(dom, state, crumb.path));
      li.appendChild(btn);
      dom.pickerBreadcrumbsList.appendChild(li);
    }
  }

  if (dom.pickerDirsList) {
    dom.pickerDirsList.innerHTML = "";
    const dirs = listing.directories || [];
    if (dirs.length === 0) {
      const emptyLi = document.createElement("li");
      emptyLi.className = "ncvp-picker-dir-item";
      emptyLi.textContent = t("No subfolders inside this directory.");
      dom.pickerDirsList.appendChild(emptyLi);
    } else {
      for (const dir of dirs) {
        const li = document.createElement("li");
        li.className = "ncvp-picker-dir-item";

        const label = document.createElement("label");
        label.className = "ncvp-checkbox-label";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = state.pickerSelectedPaths.has(dir.path);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) {
            state.pickerSelectedPaths.add(dir.path);
          } else {
            state.pickerSelectedPaths.delete(dir.path);
          }
          updatePickerSelectionCount(dom, state);
        });

        const nameSpan = document.createElement("span");
        nameSpan.textContent = ` ${dir.name}`;
        label.appendChild(checkbox);
        label.appendChild(nameSpan);

        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "ncvp-btn ncvp-btn-secondary ncvp-btn-sm";
        openBtn.textContent = t("Open");
        openBtn.addEventListener("click", () =>
          loadPickerDirectory(dom, state, dir.path)
        );

        li.appendChild(label);
        li.appendChild(openBtn);
        dom.pickerDirsList.appendChild(li);
      }
    }
  }

  updatePickerSelectionCount(dom, state);
}

async function addSelectedFoldersToLibrary(state) {
  const paths = Array.from(state.pickerSelectedPaths);
  if (paths.length === 0) {
    return state.roots;
  }
  const res = await apiPost("/api/v1/roots", { paths });
  state.pickerSelectedPaths.clear();
  state.roots = res.roots || [];
  return state.roots;
}

async function removeUserRootFromLibrary(state, rootId) {
  const res = await apiDelete(`/api/v1/roots/${encodeURIComponent(rootId)}`);
  state.roots = res.roots || [];
  return state.roots;
}

  // --- js/modules/player.js ---
const FULLSCREEN_HIDE_DELAY_MS = 2500;
const AUTOPLAY_COUNTDOWN_SECONDS = 5;
const MIN_SUBTITLE_SCALE = 0.75;
const MAX_SUBTITLE_SCALE = 2.0;
const SUBTITLE_SCALE_STEP = 0.25;
const SUBTITLE_BACKGROUNDS = {
  dark: "rgba(0, 0, 0, 0.78)",
  black: "rgba(0, 0, 0, 0.95)",
  navy: "rgba(15, 23, 42, 0.85)",
  none: "transparent",
};
const TRANSCODE_SEEK_DEBOUNCE_MS = 300;
const TRANSCODE_STALL_RECOVERY_MS = 20000;
const MAX_TRANSCODE_STALL_RETRIES = 3;
const TRANSCODE_EXTENSIONS = new Set([
  "avi",
  "mkv",
  "wmv",
  "flv",
  "mpg",
  "mpeg",
  "rmvb",
  "3gp",
  "ts",
  "m2ts",
  "vob",
]);

function requiresImmediateTranscode(filename) {
  const parts = String(filename || "").toLowerCase().split(".");
  if (parts.length < 2) {
    return false;
  }
  const ext = parts.at(-1);
  return TRANSCODE_EXTENSIONS.has(ext);
}

function parseSubtitleTimestamp(rawTs) {
  const clean = String(rawTs || "")
    .trim()
    .replace(",", ".");
  const parts = clean.split(":");
  if (parts.length === 2) {
    return (Number(parts[0]) || 0) * 60 + (Number(parts[1]) || 0);
  }
  if (parts.length === 3) {
    return (
      (Number(parts[0]) || 0) * 3600 +
      (Number(parts[1]) || 0) * 60 +
      (Number(parts[2]) || 0)
    );
  }
  return Number.NaN;
}

function decodeSubtitleBuffer(buffer) {
  if (typeof TextDecoder === "undefined") {
    return "";
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

function parseSrtOrVttCues(rawText) {
  const normalized = String(rawText || "")
    .replace(/^\uFEFF/, "")
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => l.trim() !== "");
    if (lines.length === 0 || lines[0].startsWith("WEBVTT")) {
      continue;
    }
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx < 0) {
      continue;
    }
    const [startRaw, endAndSettings] = lines[timeIdx].split("-->");
    const endRaw = String(endAndSettings || "").trim().split(/\s+/)[0];
    const startTime = parseSubtitleTimestamp(startRaw);
    const endTime = parseSubtitleTimestamp(endRaw);
    const text = lines
      .slice(timeIdx + 1)
      .join("\n")
      .replace(/<[^<>]+>/g, "")
      .trim();
    if (Number.isFinite(startTime) && Number.isFinite(endTime) && text) {
      cues.push({ startTime, endTime, text });
    }
  }
  return cues;
}

class VideoPlayerController {
  constructor(dom, state, sessionManager, { onCatalogRefresh = null } = {}) {
    this.dom = dom;
    this.state = state;
    this.sessionManager = sessionManager;
    this.onCatalogRefresh = onCatalogRefresh;
    this.fsHideTimer = null;
    this.autoplayTimer = null;
    this.seekDebounceTimer = null;
    this.stallRecoveryTimer = null;
    this.transcodedStreamStarted = false;
    this.pendingSeekTarget = null;
    this.localSubtitle = null;
    this.autoplayRemaining = AUTOPLAY_COUNTDOWN_SECONDS;
  }

  setLoadingSpinner(visible) {
    if (!this.dom.playerLoadingSpinner) {
      return;
    }
    if (visible) {
      this.dom.playerLoadingSpinner.classList.remove("hidden");
    } else {
      this.dom.playerLoadingSpinner.classList.add("hidden");
    }
  }

  applySubtitleScale(scale) {
    const clamped =
      Math.round(
        Math.min(MAX_SUBTITLE_SCALE, Math.max(MIN_SUBTITLE_SCALE, Number(scale) || 1.0)) *
          100
      ) / 100;
    this.state.prefs.subtitleScale = clamped;
    if (this.dom.subtitleOverlay) {
      this.dom.subtitleOverlay.style.setProperty(
        "--ncvp-subtitle-scale",
        String(clamped)
      );
    }
    if (this.dom.subSizeLabel) {
      this.dom.subSizeLabel.textContent = `${Math.round(clamped * 100)}%`;
    }
    return clamped;
  }

  adjustSubtitleSize(delta) {
    const current = Number(this.state.prefs?.subtitleScale) || 1.0;
    const next = this.applySubtitleScale(current + delta);
    savePreferencesToServer(this.state, { subtitleScale: next });
  }

  applySubtitleBackground(bgKey) {
    const key = Object.hasOwn(SUBTITLE_BACKGROUNDS, bgKey) ? bgKey : "dark";
    const bgValue = SUBTITLE_BACKGROUNDS[key];
    if (this.dom.subtitleOverlay) {
      this.dom.subtitleOverlay.style.setProperty("--ncvp-subtitle-bg", bgValue);
      this.dom.subtitleOverlay.dataset.subtitleBg = key;
    }
    if (this.dom.subtitleBgSelect) {
      this.dom.subtitleBgSelect.value = key;
    }
    return key;
  }

  bindEvents() {
    const { dom, state } = this;
    if (!dom.videoElement) {
      return;
    }

    dom.playPauseBtn?.addEventListener("click", () => this.togglePlayPause());
    dom.seekBackBtn?.addEventListener("click", () => this.seekRelative(-10));
    dom.seekFwdBtn?.addEventListener("click", () => this.seekRelative(10));
    dom.muteBtn?.addEventListener("click", () => this.toggleMute());
    dom.fullscreenBtn?.addEventListener("click", () => this.toggleFullscreen());
    dom.closePlayerBtn?.addEventListener("click", () => this.closePlayer());
    dom.errorBackToLibBtn?.addEventListener("click", () => this.closePlayer());
    dom.prevVideoBtn?.addEventListener("click", () =>
      this.playAdjacentVideo(-1)
    );
    dom.nextVideoBtn?.addEventListener("click", () =>
      this.playAdjacentVideo(1)
    );

    dom.restartFromBeginningBtn?.addEventListener("click", () => {
      dom.resumeBanner?.classList.add("hidden");
      this.seekToSeconds(0);
    });

    dom.speedSelect?.addEventListener("change", () => {
      const rate = Number(dom.speedSelect.value) || 1.0;
      dom.videoElement.playbackRate = rate;
      savePreferencesToServer(state, { playbackRate: rate });
    });

    dom.volumeSlider?.addEventListener("input", () => {
      const vol = Math.min(1, Math.max(0, Number(dom.volumeSlider.value)));
      dom.videoElement.volume = vol;
      dom.videoElement.muted = vol === 0;
      savePreferencesToServer(state, {
        volume: vol,
        muted: dom.videoElement.muted,
      });
    });

    dom.autoplayNextCheckbox?.addEventListener("change", () => {
      savePreferencesToServer(state, {
        autoPlayNext: Boolean(dom.autoplayNextCheckbox.checked),
      });
    });

    dom.subtitleSelect?.addEventListener("change", () => {
      if (dom.subtitleSelect.value === "local") {
        this.applySelectedSubtitleTrack(-1);
        this.renderLocalSubtitleAtTime();
        return;
      }
      const idx = Number(dom.subtitleSelect.value);
      this.applySelectedSubtitleTrack(idx);
      const subs = state.currentVideo?.subtitles || [];
      savePreferencesToServer(state, {
        preferredSubtitle: idx >= 0 && subs[idx] ? subs[idx].lang || "default" : "off",
      });
    });

    dom.subtitleFileBtn?.addEventListener("click", () => {
      dom.subtitleFileInput?.click();
    });

    dom.subtitleFileInput?.addEventListener("change", async () => {
      const file = dom.subtitleFileInput?.files?.[0];
      if (!file) {
        return;
      }
      await this.loadLocalSubtitleFile(file);
      dom.subtitleFileInput.value = "";
    });

    dom.subtitleBgSelect?.addEventListener("change", () => {
      const nextBg = this.applySubtitleBackground(dom.subtitleBgSelect.value);
      savePreferencesToServer(state, { subtitleBackground: nextBg });
    });

    dom.subSyncMinusBtn?.addEventListener("click", () => {
      this.adjustSubtitleSyncOffset(-0.5);
    });

    dom.subSyncPlusBtn?.addEventListener("click", () => {
      this.adjustSubtitleSyncOffset(0.5);
    });

    dom.subSizeMinusBtn?.addEventListener("click", () => {
      this.adjustSubtitleSize(-SUBTITLE_SCALE_STEP);
    });

    dom.subSizePlusBtn?.addEventListener("click", () => {
      this.adjustSubtitleSize(SUBTITLE_SCALE_STEP);
    });

    this.applySubtitleScale(state.prefs?.subtitleScale ?? 1.0);
    this.applySubtitleBackground(state.prefs?.subtitleBackground ?? "dark");

    dom.audioTrackSelect?.addEventListener("change", () => {
      this.applySelectedAudioTrack(Number(dom.audioTrackSelect.value));
    });

    dom.seekSlider?.addEventListener("input", () => {
      state.isDraggingSeek = true;
      const target = Number(dom.seekSlider.value) || 0;
      if (dom.currentTimeLabel) {
        dom.currentTimeLabel.textContent = formatDuration(target);
      }
    });

    dom.seekSlider?.addEventListener("change", () => {
      const target = Number(dom.seekSlider.value) || 0;
      state.isDraggingSeek = false;
      this.seekToSeconds(target);
    });

    dom.autoplayPlayNowBtn?.addEventListener("click", () => {
      this.cancelAutoplayCountdown();
      this.playAdjacentVideo(1);
    });

    dom.autoplayCancelBtn?.addEventListener("click", () => {
      this.cancelAutoplayCountdown();
    });

    dom.videoElement.addEventListener("loadedmetadata", () => {
      const dur = Number(dom.videoElement.duration);
      if (
        Number.isFinite(dur) &&
        dur > 0 &&
        (!state.isTranscodedStream || state.totalDuration <= 0)
      ) {
        this.applyTotalDuration(dur);
      }
      if (this.fallbackToTranscodeIfAudioOnly()) {
        return;
      }
      if (dom.subtitleSelect) {
        this.applySelectedSubtitleTrack(Number(dom.subtitleSelect.value));
      }
      this.populateAudioTracks();
    });

    dom.videoElement.addEventListener("durationchange", () => {
      const dur = Number(dom.videoElement.duration);
      if (Number.isFinite(dur) && dur > 0 && !state.isTranscodedStream) {
        this.applyTotalDuration(dur);
      }
    });

    dom.videoElement.addEventListener("dblclick", () => {
      this.toggleFullscreen();
    });

    dom.videoElement.addEventListener("timeupdate", () => {
      if (state.isDraggingSeek) {
        return;
      }
      const cur =
        (Number(dom.videoElement.currentTime) || 0) +
        (state.transcodeBaseOffset || 0);
      if (dom.currentTimeLabel) {
        dom.currentTimeLabel.textContent = formatDuration(cur);
      }
      if (dom.seekSlider) {
        dom.seekSlider.value = String(Math.floor(cur));
      }
      if (state.currentVideo && state.totalDuration > 0) {
        recordLocalVideoProgress(
          state,
          state.currentVideo,
          cur,
          state.totalDuration,
          false
        );
      }
      if (dom.subtitleSelect?.value === "local") {
        this.renderLocalSubtitleAtTime(cur);
      }
    });

    dom.videoElement.addEventListener("loadstart", () => {
      this.setLoadingSpinner(true);
    });

    dom.videoElement.addEventListener("waiting", () => {
      this.setLoadingSpinner(true);
      this.scheduleStallRecovery();
    });

    dom.videoElement.addEventListener("stalled", () => {
      this.scheduleStallRecovery();
    });

    dom.videoElement.addEventListener("seeking", () => {
      this.setLoadingSpinner(true);
    });

    dom.videoElement.addEventListener("pause", () => {
      this.cancelStallRecovery();
    });

    dom.videoElement.addEventListener("canplay", () => {
      this.setLoadingSpinner(false);
      this.cancelStallRecovery();
    });

    dom.videoElement.addEventListener("playing", () => {
      this.setLoadingSpinner(false);
      this.cancelStallRecovery();
      this.transcodedStreamStarted = true;
      state.transcodeStallRetries = 0;
    });

    dom.videoElement.addEventListener("seeked", () => {
      this.setLoadingSpinner(false);
    });

    dom.videoElement.addEventListener("ended", () => {
      this.setLoadingSpinner(false);
      this.cancelStallRecovery();
      this.handleVideoEnded();
    });

    dom.videoElement.addEventListener("error", () => {
      this.setLoadingSpinner(false);
      this.cancelStallRecovery();
      if (
        state.capabilities?.ffmpegEnabled &&
        !state.isTranscodedStream &&
        !state.triedTranscodeFallback &&
        state.currentVideo
      ) {
        state.triedTranscodeFallback = true;
        this.switchToTranscodedStream(state.currentVideo, 0);
        return;
      }
      const absTime =
        (Number(dom.videoElement.currentTime) || 0) +
        (state.transcodeBaseOffset || 0);
      if (absTime > 0 && this.recoverTranscodedStream(absTime)) {
        return;
      }
      dom.playerErrorBanner?.classList.remove("hidden");
    });

    // Fullscreen mouse movement auto-hide
    dom.playerDialog?.addEventListener("mousemove", () =>
      this.scheduleFullscreenAutoHide()
    );
    document.addEventListener("fullscreenchange", () =>
      this.handleFullscreenChange()
    );
    document.addEventListener("keydown", (e) => this.handleKeyDown(e));
  }

  resetPlayerUiForVideo(video, index, totalVideos) {
    const { dom, state } = this;
    state.currentVideoIndex = index;
    state.currentVideo = video;
    state.transcodeBaseOffset = 0;
    state.subtitleSyncOffset = 0;
    state.totalDuration = 0;
    state.triedTranscodeFallback = false;
    state.triedResumeFallback = false;
    this.localSubtitle = null;
    state.transcodeStallRetries = 0;
    this.transcodedStreamStarted = false;
    this.cancelStallRecovery();

    if (dom.subSyncLabel) {
      dom.subSyncLabel.textContent = "0.0s";
    }
    if (dom.currentTimeLabel) {
      dom.currentTimeLabel.textContent = "00:00";
    }
    if (dom.totalDurationLabel) {
      dom.totalDurationLabel.textContent = "00:00";
    }
    if (dom.seekSlider) {
      dom.seekSlider.value = "0";
      dom.seekSlider.max = "100";
    }

    dom.playerErrorBanner?.classList.add("hidden");
    dom.resumeBanner?.classList.add("hidden");
    dom.playerModal?.classList.remove("hidden");

    if (dom.playerVideoTitle) {
      dom.playerVideoTitle.textContent = video.name;
    }
    if (dom.playerVideoPath) {
      dom.playerVideoPath.textContent = `${video.rootLabel || ""} • ${video.relativePath}`;
    }
    if (dom.prevVideoBtn) {
      dom.prevVideoBtn.disabled = index <= 0;
    }
    if (dom.nextVideoBtn) {
      dom.nextVideoBtn.disabled = index >= totalVideos - 1;
    }
  }

  applyResumeUiState(savedProgress, useTranscodeImmediately) {
    const { dom, state } = this;
    if (!savedProgress || savedProgress.completed || savedProgress.currentTime <= 3) {
      return 0;
    }
    let resumeTime = Number(savedProgress.currentTime) || 0;
    const savedDur = Number(savedProgress.duration) || 0;
    if (useTranscodeImmediately && savedDur > 0 && resumeTime >= savedDur - 10) {
      resumeTime = Math.max(0, savedDur - 10);
    }
    let initialStartOffset = 0;
    if (useTranscodeImmediately) {
      initialStartOffset = Math.floor(resumeTime);
      state.transcodeBaseOffset = initialStartOffset;
    }
    if (dom.currentTimeLabel) {
      dom.currentTimeLabel.textContent = formatDuration(resumeTime);
    }
    if (dom.seekSlider) {
      dom.seekSlider.value = String(Math.floor(resumeTime));
    }
    if (dom.resumeBanner && dom.resumeBannerText) {
      dom.resumeBannerText.textContent = t("Resuming playback from {time}.", {
        time: formatDuration(resumeTime),
      });
      dom.resumeBanner.classList.remove("hidden");
    }
    return initialStartOffset;
  }

  attachDirectResumeHandler(video, directResumeTime) {
    const { dom, state } = this;
    if (directResumeTime <= 0) {
      return;
    }
    this.pendingDirectResume = true;
    dom.videoElement.addEventListener(
      "loadedmetadata",
      () => {
        if (
          this.pendingDirectResume &&
          state.currentVideo === video &&
          !state.isTranscodedStream
        ) {
          this.pendingDirectResume = false;
          dom.videoElement.currentTime = directResumeTime;
        }
      },
      { once: true }
    );
  }

  buildVideoStreamUrl(video, sessionToken, useTranscodeImmediately, initialStartOffset) {
    const streamParams = {
      path: video.relativePath,
      sessionToken,
    };
    if (useTranscodeImmediately) {
      streamParams.transcode = "1";
      if (initialStartOffset > 0) {
        streamParams.start = String(initialStartOffset);
      }
    }
    return buildAppUrl(
      `/api/v1/stream/${encodeURIComponent(video.rootId)}`,
      streamParams
    );
  }

  async startPlaybackWithPrefs(video, streamUrl, directResumeTime) {
    const { dom, state } = this;
    this.attachDirectResumeHandler(video, directResumeTime);

    dom.videoElement.src = streamUrl;
    dom.videoElement.playbackRate = state.prefs.playbackRate || 1.0;
    dom.videoElement.volume = state.prefs.volume ?? 1.0;
    dom.videoElement.muted = Boolean(state.prefs.muted);

    if (directResumeTime > 0) {
      dom.videoElement.currentTime = directResumeTime;
    }

    this.sessionManager.startHeartbeatLoop(() => ({
      currentTime:
        (Number(dom.videoElement.currentTime) || 0) +
        (state.transcodeBaseOffset || 0),
      duration:
        state.totalDuration || Number(dom.videoElement.duration) || 0,
      status: dom.videoElement.paused ? "paused" : "active",
      completed: false,
    }));

    try {
      await dom.videoElement.play();
      if (dom.playPauseBtn) {
        dom.playPauseBtn.textContent = "❚❚";
      }
    } catch {
      if (dom.playPauseBtn) {
        dom.playPauseBtn.textContent = "▶";
      }
    }
  }

  async openVideoByIndex(index) {
    const { state } = this;
    const videos = state.videos || [];
    if (index < 0 || index >= videos.length) {
      return;
    }

    this.cancelAutoplayCountdown();
    this.cancelPendingSeek();
    this.pendingDirectResume = false;
    this.setLoadingSpinner(true);
    this.applySubtitleScale(state.prefs?.subtitleScale ?? 1.0);

    const video = videos[index];
    this.resetPlayerUiForVideo(video, index, videos.length);

    const useTranscodeImmediately =
      Boolean(state.capabilities?.ffmpegEnabled) &&
      requiresImmediateTranscode(video.name);
    state.isTranscodedStream = useTranscodeImmediately;

    let savedProgress = getVideoProgress(state, video);
    if (Number(savedProgress?.duration) > 0) {
      this.applyTotalDuration(Number(savedProgress.duration));
    }

    if (state.capabilities?.ffmpegEnabled) {
      this.probeVideoDuration(video);
    }

    const streamMode = useTranscodeImmediately ? "transcode" : "direct";
    const sessionResp = await this.sessionManager.startSession(video, streamMode);
    savedProgress = sessionResp?.progress || getVideoProgress(state, video) || savedProgress;
    if (Number(savedProgress?.duration) > 0) {
      this.applyTotalDuration(Number(savedProgress.duration));
    }

    const initialStartOffset = this.applyResumeUiState(
      savedProgress,
      useTranscodeImmediately
    );
    const streamUrl = this.buildVideoStreamUrl(
      video,
      sessionResp.sessionToken,
      useTranscodeImmediately,
      initialStartOffset
    );

    this.populateSubtitleTracks(video, initialStartOffset);

    const directResumeTime =
      initialStartOffset === 0 &&
      savedProgress &&
      !savedProgress.completed &&
      savedProgress.currentTime > 3 &&
      !useTranscodeImmediately
        ? Number(savedProgress.currentTime)
        : 0;

    await this.startPlaybackWithPrefs(video, streamUrl, directResumeTime);
  }

  applyTotalDuration(durationSeconds) {
    const dur = Number(durationSeconds);
    if (!Number.isFinite(dur) || dur <= 0) {
      return;
    }
    this.state.totalDuration = dur;
    if (this.dom.seekSlider) {
      this.dom.seekSlider.max = String(Math.floor(dur));
    }
    if (this.dom.totalDurationLabel) {
      this.dom.totalDurationLabel.textContent = formatDuration(dur);
    }
  }

  async probeVideoDuration(video) {
    try {
      const info = await apiGet(
        `/api/v1/probe/${encodeURIComponent(video.rootId)}`,
        { path: video.relativePath }
      );
      if (
        this.state.currentVideo &&
        this.state.currentVideo.relativePath === video.relativePath &&
        Number(info?.duration) > 0
      ) {
        this.applyTotalDuration(Number(info.duration));
      }
    } catch {
      // Fallback to loadedmetadata duration
    }
  }

  async switchToTranscodedStream(video, startOffsetSeconds = 0) {
    const { dom, state } = this;
    this.cancelStallRecovery();
    this.transcodedStreamStarted = false;
    state.isTranscodedStream = true;
    state.transcodeBaseOffset = Math.max(0, Math.floor(Number(startOffsetSeconds) || 0));
    dom.playerErrorBanner?.classList.add("hidden");

    if (state.totalDuration <= 0 && state.capabilities?.ffmpegEnabled) {
      this.probeVideoDuration(video);
    }

    const sessionResp = await this.sessionManager.startSession(video, "transcode");
    this.sessionManager.startHeartbeatLoop(() => ({
      currentTime:
        (Number(dom.videoElement.currentTime) || 0) +
        (state.transcodeBaseOffset || 0),
      duration:
        state.totalDuration || Number(dom.videoElement.duration) || 0,
      status: dom.videoElement.paused ? "paused" : "active",
      completed: false,
    }));
    if (state.totalDuration > 0) {
      this.sessionManager
        .sendHeartbeat({
          currentTime: state.transcodeBaseOffset,
          duration: state.totalDuration,
          status: dom.videoElement.paused ? "paused" : "active",
          completed: false,
        })
        .catch(() => {});
    }
    const streamUrl = buildAppUrl(
      `/api/v1/stream/${encodeURIComponent(video.rootId)}`,
      {
        path: video.relativePath,
        sessionToken: sessionResp.sessionToken,
        transcode: "1",
        ...(state.transcodeBaseOffset > 0
          ? { start: String(state.transcodeBaseOffset) }
          : {}),
      }
    );

    this.populateSubtitleTracks(video, state.transcodeBaseOffset);

    dom.videoElement.src = streamUrl;
    dom.videoElement.playbackRate = state.prefs.playbackRate || 1.0;
    try {
      await dom.videoElement.play();
      if (dom.playPauseBtn) {
        dom.playPauseBtn.textContent = "❚❚";
      }
    } catch {
      if (dom.playPauseBtn) {
        dom.playPauseBtn.textContent = "▶";
      }
    }
  }

  async loadLocalSubtitleFile(file) {
    const buffer =
      typeof file.arrayBuffer === "function"
        ? await file.arrayBuffer()
        : new TextEncoder().encode(await file.text()).buffer;
    const rawText = decodeSubtitleBuffer(buffer);
    const cues = parseSrtOrVttCues(rawText);
    const label = `${file.name} (${t("Local")})`;
    this.localSubtitle = { label, cues };
    this.populateSubtitleTracks(
      this.state.currentVideo || { rootId: "", subtitles: [] },
      this.state.isTranscodedStream ? this.state.transcodeBaseOffset : 0,
      true
    );
    this.renderLocalSubtitleAtTime();
  }

  renderLocalSubtitleAtTime(absSeconds = null) {
    if (!this.localSubtitle || this.dom.subtitleSelect?.value !== "local") {
      return;
    }
    const baseCur =
      absSeconds !== null
        ? absSeconds
        : (Number(this.dom.videoElement?.currentTime) || 0) +
          (this.state.transcodeBaseOffset || 0);
    const adjustedTime = baseCur - (Number(this.state.subtitleSyncOffset) || 0);
    const activeLines = this.localSubtitle.cues
      .filter((c) => adjustedTime >= c.startTime && adjustedTime <= c.endTime)
      .map((c) => c.text);
    this.renderSubtitleOverlayText(activeLines.join("\n"));
  }

  fallbackToTranscodeIfAudioOnly() {
    const { dom, state } = this;
    const video = dom.videoElement;
    if (
      !video ||
      !state.capabilities?.ffmpegEnabled ||
      state.isTranscodedStream ||
      state.triedTranscodeFallback ||
      !state.currentVideo
    ) {
      return false;
    }
    const dur = Number(video.duration);
    const width = Number(video.videoWidth) || 0;
    const height = Number(video.videoHeight) || 0;
    if (!Number.isFinite(dur) || dur <= 0 || width > 0 || height > 0) {
      return false;
    }
    state.triedTranscodeFallback = true;
    const resumeAt = Math.max(0, Math.floor(Number(video.currentTime) || 0));
    this.switchToTranscodedStream(state.currentVideo, resumeAt);
    return true;
  }

  resolveAutoSelectSubtitleIndex(subs, previousRawValue, previousSelection, selectLocal) {
    if (selectLocal || previousRawValue === "local") {
      return -1;
    }
    if (
      previousSelection !== null &&
      Number.isFinite(previousSelection) &&
      previousSelection >= -1 &&
      previousSelection < subs.length
    ) {
      return previousSelection;
    }
    if (subs.length === 0 || this.state.prefs?.preferredSubtitle === "off") {
      return -1;
    }
    const pref = this.state.prefs?.preferredSubtitle;
    const matched = pref
      ? subs.findIndex((s) => s.lang === pref || s.label === pref)
      : -1;
    return matched >= 0 ? matched : subs.findIndex((s) => s.exactMatch !== false);
  }

  populateSubtitleTracks(video, offsetSeconds = 0, selectLocal = false) {
    const { dom } = this;
    if (!dom.videoElement || !dom.subtitleSelect) {
      return;
    }
    const previousRawValue = dom.subtitleSelect.value;
    const previousSelection =
      dom.subtitleSelect.options.length > 1 && previousRawValue !== "local"
        ? Number(previousRawValue)
        : null;
    dom.videoElement.querySelectorAll("track").forEach((tr) => tr.remove());
    dom.subtitleSelect.innerHTML = "";

    const offOpt = document.createElement("option");
    offOpt.value = "-1";
    offOpt.textContent = t("Disabled");
    dom.subtitleSelect.appendChild(offOpt);

    const subs = video?.subtitles || [];
    const autoSelectIdx = this.resolveAutoSelectSubtitleIndex(
      subs,
      previousRawValue,
      previousSelection,
      selectLocal
    );

    const safeOffset = Math.max(0, Math.floor(Number(offsetSeconds) || 0));
    const syncDelay = Number(this.state.subtitleSyncOffset) || 0;

    subs.forEach((sub, idx) => {
      const track = document.createElement("track");
      track.kind = "subtitles";
      track.label = sub.label || sub.lang || `Subtitle ${idx + 1}`;
      track.srclang = sub.lang && sub.lang !== "default" ? sub.lang : "pt";
      track.src = buildAppUrl(
        `/api/v1/subtitles/${encodeURIComponent(video.rootId)}`,
        {
          path: sub.relativePath,
          ...(safeOffset > 0 ? { offset: String(safeOffset) } : {}),
          ...(Math.abs(syncDelay) >= 0.01 ? { delay: syncDelay.toFixed(2) } : {}),
        }
      );
      if (idx === autoSelectIdx) {
        track.default = true;
      }
      dom.videoElement.appendChild(track);

      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = track.label;
      if (idx === autoSelectIdx) {
        opt.selected = true;
      }
      dom.subtitleSelect.appendChild(opt);
    });

    if (this.localSubtitle) {
      const localOpt = document.createElement("option");
      localOpt.value = "local";
      localOpt.textContent = this.localSubtitle.label;
      dom.subtitleSelect.appendChild(localOpt);
    }

    if (this.localSubtitle && (selectLocal || previousRawValue === "local")) {
      dom.subtitleSelect.value = "local";
      this.applySelectedSubtitleTrack(-1);
      this.renderLocalSubtitleAtTime();
      return;
    }

    if (autoSelectIdx >= 0) {
      dom.subtitleSelect.value = String(autoSelectIdx);
      setTimeout(() => {
        this.applySelectedSubtitleTrack(autoSelectIdx);
      }, 50);
    }
  }

  applySelectedSubtitleTrack(selectedIdx) {
    const tracks = this.dom.videoElement?.textTracks;
    if (!tracks) {
      this.renderSubtitleOverlayText("");
      return;
    }
    const useCustomOverlay = Boolean(this.dom.subtitleOverlay);
    for (let i = 0; i < tracks.length; i++) {
      const tr = tracks[i];
      tr.oncuechange = null;
      if (i === selectedIdx) {
        tr.mode = useCustomOverlay ? "hidden" : "showing";
        if (useCustomOverlay) {
          const updateCues = () => {
            const active = tr.activeCues;
            if (!active || active.length === 0) {
              this.renderSubtitleOverlayText("");
              return;
            }
            const lines = [];
            for (const cue of active) {
              const text = String(cue.text || "")
                .replace(/<[^<>]+>/g, "")
                .trim();
              if (text) {
                lines.push(text);
              }
            }
            this.renderSubtitleOverlayText(lines.join("\n"));
          };
          tr.oncuechange = updateCues;
          updateCues();
        }
      } else {
        tr.mode = "disabled";
      }
    }
    if (selectedIdx < 0 || selectedIdx >= tracks.length) {
      this.renderSubtitleOverlayText("");
    }
  }

  renderSubtitleOverlayText(text) {
    const overlay = this.dom.subtitleOverlay;
    if (!overlay) {
      return;
    }
    overlay.innerHTML = "";
    const cleaned = String(text || "").trim();
    if (!cleaned) {
      overlay.classList.add("hidden");
      return;
    }
    const span = document.createElement("span");
    span.className = "ncvp-subtitle-line";
    span.textContent = cleaned;
    overlay.appendChild(span);
    overlay.classList.remove("hidden");
  }

  adjustSubtitleSyncOffset(deltaSeconds) {
    const { dom, state } = this;
    if (!state.currentVideo) {
      return;
    }
    const next = Math.round(((Number(state.subtitleSyncOffset) || 0) + deltaSeconds) * 10) / 10;
    state.subtitleSyncOffset = next;
    if (dom.subSyncLabel) {
      const sign = next > 0 ? "+" : "";
      dom.subSyncLabel.textContent = `${sign}${next.toFixed(1)}s`;
    }
    this.populateSubtitleTracks(
      state.currentVideo,
      state.isTranscodedStream ? state.transcodeBaseOffset : 0
    );
  }

  populateAudioTracks() {
    const { dom } = this;
    if (!dom.audioTrackSelect || !dom.videoElement) {
      return;
    }
    dom.audioTrackSelect.innerHTML = "";
    const audioTracks = dom.videoElement.audioTracks;

    if (!audioTracks || audioTracks.length <= 1) {
      const opt = document.createElement("option");
      opt.value = "0";
      opt.textContent = t("Default (1 track)");
      dom.audioTrackSelect.appendChild(opt);
      dom.audioTrackSelect.disabled = true;
      return;
    }

    dom.audioTrackSelect.disabled = false;
    for (let i = 0; i < audioTracks.length; i++) {
      const tr = audioTracks[i];
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent =
        tr.label || tr.language || t("Track {number}", { number: i + 1 });
      if (tr.enabled) {
        opt.selected = true;
      }
      dom.audioTrackSelect.appendChild(opt);
    }
  }

  applySelectedAudioTrack(selectedIdx) {
    const audioTracks = this.dom.videoElement?.audioTracks;
    if (!audioTracks) {
      return;
    }
    for (let i = 0; i < audioTracks.length; i++) {
      audioTracks[i].enabled = i === selectedIdx;
    }
  }

  togglePlayPause() {
    const { videoElement, playPauseBtn } = this.dom;
    if (!videoElement) {
      return;
    }
    if (videoElement.paused) {
      videoElement.play().catch(() => {});
      if (playPauseBtn) {
        playPauseBtn.textContent = "❚❚";
      }
    } else {
      videoElement.pause();
      if (playPauseBtn) {
        playPauseBtn.textContent = "▶";
      }
      this.sessionManager
        .sendHeartbeat({
          currentTime:
            (Number(videoElement.currentTime) || 0) +
            (this.state.transcodeBaseOffset || 0),
          duration:
            this.state.totalDuration || Number(videoElement.duration) || 0,
          status: "paused",
        })
        .catch(() => {});
    }
  }

  cancelPendingSeek() {
    if (this.seekDebounceTimer) {
      clearTimeout(this.seekDebounceTimer);
      this.seekDebounceTimer = null;
    }
    this.pendingSeekTarget = null;
  }

  seekRelative(deltaSeconds) {
    const baseCur =
      this.pendingSeekTarget !== null
        ? this.pendingSeekTarget
        : (Number(this.dom.videoElement?.currentTime) || 0) +
          (this.state.transcodeBaseOffset || 0);
    this.seekToSeconds(Math.max(0, baseCur + deltaSeconds));
  }

  seekToSeconds(targetSeconds) {
    if (!this.dom.videoElement) {
      return;
    }
    this.pendingDirectResume = false;
    const maxDur = this.state.totalDuration;
    let clamped = Math.max(0, Number(targetSeconds) || 0);
    if (Number.isFinite(maxDur) && maxDur > 0) {
      clamped = Math.min(maxDur, clamped);
    }

    if (this.dom.currentTimeLabel) {
      this.dom.currentTimeLabel.textContent = formatDuration(clamped);
    }
    if (this.dom.seekSlider) {
      this.dom.seekSlider.value = String(Math.floor(clamped));
    }

    if (this.state.isTranscodedStream && this.state.currentVideo) {
      const localTarget = clamped - (this.state.transcodeBaseOffset || 0);
      if (this.isBufferedLocalTime(localTarget)) {
        this.cancelPendingSeek();
        this.setLoadingSpinner(false);
        this.dom.videoElement.currentTime = localTarget;
        return;
      }
      this.pendingSeekTarget = clamped;
      this.setLoadingSpinner(true);
      if (this.seekDebounceTimer) {
        clearTimeout(this.seekDebounceTimer);
      }
      const targetVideo = this.state.currentVideo;
      this.seekDebounceTimer = setTimeout(() => {
        this.seekDebounceTimer = null;
        const finalTarget = this.pendingSeekTarget ?? clamped;
        this.pendingSeekTarget = null;
        this.switchToTranscodedStream(targetVideo, finalTarget);
      }, TRANSCODE_SEEK_DEBOUNCE_MS);
      return;
    }
    this.dom.videoElement.currentTime = clamped;
  }

  isBufferedLocalTime(localSeconds) {
    const video = this.dom.videoElement;
    if (!video || !Number.isFinite(localSeconds) || localSeconds < 0) {
      return false;
    }
    const buffered = video.buffered;
    if (!buffered || typeof buffered.length !== "number") {
      return false;
    }
    for (let i = 0; i < buffered.length; i++) {
      const start = buffered.start(i);
      const end = buffered.end(i);
      if (localSeconds >= start && localSeconds <= Math.max(start, end - 0.5)) {
        return true;
      }
    }
    return false;
  }

  toggleMute() {
    if (!this.dom.videoElement) {
      return;
    }
    this.dom.videoElement.muted = !this.dom.videoElement.muted;
    savePreferencesToServer(this.state, {
      muted: this.dom.videoElement.muted,
    });
  }

  toggleFullscreen() {
    const dialog = this.dom.playerDialog;
    const modal = this.dom.playerModal;
    if (!dialog) {
      return;
    }
    const fsTarget = modal || dialog;
    const isCurrentlyFs =
      Boolean(document.fullscreenElement) ||
      dialog.classList.contains("is-fullscreen");

    if (isCurrentlyFs) {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      dialog.classList.remove("is-fullscreen", "fs-controls-hidden");
      modal?.classList.remove("is-fullscreen");
    } else {
      dialog.classList.add("is-fullscreen");
      modal?.classList.add("is-fullscreen");
      if (typeof fsTarget.requestFullscreen === "function") {
        fsTarget.requestFullscreen().catch(() => {});
      } else if (typeof dialog.requestFullscreen === "function") {
        dialog.requestFullscreen().catch(() => {});
      }
      this.scheduleFullscreenAutoHide();
    }
  }

  handleFullscreenChange() {
    const dialog = this.dom.playerDialog;
    const modal = this.dom.playerModal;
    if (!dialog) {
      return;
    }
    if (
      document.fullscreenElement === dialog ||
      (modal && document.fullscreenElement === modal)
    ) {
      dialog.classList.add("is-fullscreen");
      modal?.classList.add("is-fullscreen");
      this.scheduleFullscreenAutoHide();
    } else if (!document.fullscreenElement) {
      if (this.fsHideTimer) {
        clearTimeout(this.fsHideTimer);
        this.fsHideTimer = null;
      }
      dialog.classList.remove("is-fullscreen", "fs-controls-hidden");
      modal?.classList.remove("is-fullscreen");
    }
  }

  scheduleFullscreenAutoHide() {
    const dialog = this.dom.playerDialog;
    if (!dialog) {
      return;
    }
    dialog.classList.remove("fs-controls-hidden");
    if (this.fsHideTimer) {
      clearTimeout(this.fsHideTimer);
    }
    const isFs =
      document.fullscreenElement === dialog ||
      dialog.classList.contains("is-fullscreen");
    if (!isFs) {
      return;
    }
    this.fsHideTimer = setTimeout(() => {
      if (!this.dom.videoElement?.paused) {
        dialog.classList.add("fs-controls-hidden");
      }
    }, FULLSCREEN_HIDE_DELAY_MS);
  }

  cancelStallRecovery() {
    if (this.stallRecoveryTimer) {
      clearTimeout(this.stallRecoveryTimer);
      this.stallRecoveryTimer = null;
    }
  }

  scheduleStallRecovery() {
    const { dom, state } = this;
    if (
      !state.isTranscodedStream ||
      !this.transcodedStreamStarted ||
      !state.currentVideo ||
      !dom.videoElement ||
      dom.videoElement.paused ||
      dom.videoElement.ended ||
      dom.playerModal?.classList.contains("hidden")
    ) {
      return;
    }
    this.cancelStallRecovery();
    this.stallRecoveryTimer = setTimeout(() => {
      this.stallRecoveryTimer = null;
      if (
        !dom.videoElement ||
        dom.videoElement.paused ||
        dom.videoElement.ended ||
        dom.playerModal?.classList.contains("hidden")
      ) {
        return;
      }
      const absTime =
        (Number(dom.videoElement.currentTime) || 0) +
        (state.transcodeBaseOffset || 0);
      this.recoverTranscodedStream(absTime);
    }, TRANSCODE_STALL_RECOVERY_MS);
  }

  recoverTranscodedStream(targetSeconds) {
    const { state } = this;
    const totalDur = Number(state.totalDuration) || 0;
    const safeTarget = Math.max(0, Number(targetSeconds) || 0);
    const hasRemainingDuration = totalDur <= 0 || safeTarget < totalDur - 10;
    if (
      !state.isTranscodedStream ||
      !state.currentVideo ||
      !hasRemainingDuration ||
      (state.transcodeStallRetries || 0) >= MAX_TRANSCODE_STALL_RETRIES
    ) {
      return false;
    }
    state.transcodeStallRetries = (state.transcodeStallRetries || 0) + 1;
    this.switchToTranscodedStream(state.currentVideo, safeTarget);
    return true;
  }

  async handleVideoEnded() {
    const { dom, state } = this;
    const localPlayed = Number(dom.videoElement?.currentTime) || 0;
    const totalDur = Number(state.totalDuration) || 0;
    const absPlayed = (state.transcodeBaseOffset || 0) + localPlayed;
    const isPrematureTranscodeEnd =
      state.isTranscodedStream &&
      state.transcodeBaseOffset > 0 &&
      localPlayed < 5 &&
      (totalDur <= 0 || absPlayed < totalDur - 3);
    if (isPrematureTranscodeEnd) {
      if (!state.triedResumeFallback && state.currentVideo) {
        state.triedResumeFallback = true;
        dom.resumeBanner?.classList.add("hidden");
        await this.switchToTranscodedStream(state.currentVideo, 0);
        return;
      }
      dom.playerErrorBanner?.classList.remove("hidden");
      return;
    }

    const isMidStreamCut =
      state.isTranscodedStream &&
      totalDur > 0 &&
      localPlayed >= 5 &&
      absPlayed < totalDur - 10;
    if (isMidStreamCut && this.recoverTranscodedStream(absPlayed)) {
      return;
    }

    const dur = state.totalDuration || Number(dom.videoElement?.duration) || 0;
    await this.sessionManager.closeCurrentSession({
      currentTime: dur,
      duration: dur,
      completed: true,
    });

    if (typeof this.onCatalogRefresh === "function") {
      this.onCatalogRefresh();
    }

    const nextIdx = state.currentVideoIndex + 1;
    if (state.prefs.autoPlayNext && nextIdx < (state.videos?.length || 0)) {
      this.startAutoplayCountdown(state.videos[nextIdx]);
    }
  }

  startAutoplayCountdown(nextVideo) {
    const { dom } = this;
    this.cancelAutoplayCountdown();
    this.autoplayRemaining = AUTOPLAY_COUNTDOWN_SECONDS;

    if (dom.autoplayNextTitle) {
      dom.autoplayNextTitle.textContent = nextVideo.name;
    }
    if (dom.autoplayCountdown) {
      dom.autoplayCountdown.textContent = String(this.autoplayRemaining);
    }
    dom.autoplayOverlay?.classList.remove("hidden");

    this.autoplayTimer = setInterval(() => {
      this.autoplayRemaining -= 1;
      if (dom.autoplayCountdown) {
        dom.autoplayCountdown.textContent = String(
          Math.max(0, this.autoplayRemaining)
        );
      }
      if (this.autoplayRemaining <= 0) {
        this.cancelAutoplayCountdown();
        this.playAdjacentVideo(1);
      }
    }, 1000);
  }

  cancelAutoplayCountdown() {
    if (this.autoplayTimer) {
      clearInterval(this.autoplayTimer);
      this.autoplayTimer = null;
    }
    this.dom.autoplayOverlay?.classList.add("hidden");
  }

  playAdjacentVideo(step) {
    const nextIdx = this.state.currentVideoIndex + step;
    if (nextIdx >= 0 && nextIdx < (this.state.videos?.length || 0)) {
      this.openVideoByIndex(nextIdx);
    }
  }

  async closePlayer() {
    this.cancelAutoplayCountdown();
    this.cancelPendingSeek();
    this.cancelStallRecovery();
    this.pendingDirectResume = false;
    this.setLoadingSpinner(false);
    const { dom, state } = this;
    const cur =
      (Number(dom.videoElement?.currentTime) || 0) +
      (state.transcodeBaseOffset || 0);
    const dur = state.totalDuration || Number(dom.videoElement?.duration) || 0;

    if (dom.videoElement) {
      dom.videoElement.pause();
      dom.videoElement.removeAttribute("src");
    }
    this.renderSubtitleOverlayText("");
    dom.playerModal?.classList.add("hidden");

    await this.sessionManager.closeCurrentSession({
      currentTime: cur,
      duration: dur,
      completed: false,
    });

    if (typeof this.onCatalogRefresh === "function") {
      this.onCatalogRefresh();
    }
  }

  handleKeyDown(event) {
    if (this.dom.playerModal?.classList.contains("hidden")) {
      return;
    }
    const tag = event.target?.tagName?.toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") {
      return;
    }

    switch (event.key) {
      case " ":
      case "k":
      case "K":
        event.preventDefault();
        this.togglePlayPause();
        break;
      case "ArrowLeft":
        event.preventDefault();
        this.seekRelative(-10);
        break;
      case "ArrowRight":
        event.preventDefault();
        this.seekRelative(10);
        break;
      case "m":
      case "M":
        event.preventDefault();
        this.toggleMute();
        break;
      case "f":
      case "F":
        event.preventDefault();
        this.toggleFullscreen();
        break;
      case "Escape":
        if (!document.fullscreenElement) {
          event.preventDefault();
          this.closePlayer();
        }
        break;
      default:
        break;
    }
  }
}

  // --- main bootstrap ---
function collectDom() {
  return {
    brandHome: document.getElementById("brandHome"),
    searchInput: document.getElementById("searchInput"),
    clearSearchBtn: document.getElementById("clearSearchBtn"),
    sortSelect: document.getElementById("sortSelect"),
    openSessionsModalBtn: document.getElementById("openSessionsModalBtn"),
    openLibraryModalBtn: document.getElementById("openLibraryModalBtn"),
    rootsBarSection: document.getElementById("rootsBarSection"),
    rootsTabs: document.getElementById("rootsTabs"),
    breadcrumbsNav: document.getElementById("breadcrumbsNav"),
    breadcrumbsList: document.getElementById("breadcrumbsList"),
    alertBanner: document.getElementById("alertBanner"),
    alertMessage: document.getElementById("alertMessage"),
    alertRetryBtn: document.getElementById("alertRetryBtn"),
    continueWatchingBanner: document.getElementById("continueWatchingBanner"),
    continueWatchingTitle: document.getElementById("continueWatchingTitle"),
    continueWatchingMeta: document.getElementById("continueWatchingMeta"),
    continueWatchingBtn: document.getElementById("continueWatchingBtn"),
    foldersSection: document.getElementById("foldersSection"),
    foldersCount: document.getElementById("foldersCount"),
    foldersGrid: document.getElementById("foldersGrid"),
    videosSection: document.getElementById("videosSection"),
    videosSectionTitle: document.getElementById("videosSectionTitle"),
    videosCount: document.getElementById("videosCount"),
    videosGrid: document.getElementById("videosGrid"),
    emptyState: document.getElementById("emptyState"),
    emptyTitle: document.getElementById("emptyTitle"),
    emptyDescription: document.getElementById("emptyDescription"),
    emptyAddFoldersBtn: document.getElementById("emptyAddFoldersBtn"),
    emptyResetSearchBtn: document.getElementById("emptyResetSearchBtn"),
    // Player
    playerModal: document.getElementById("playerModal"),
    playerDialog: document.querySelector("#playerModal .ncvp-player-dialog"),
    playerBottomControls: document.getElementById("playerBottomControls"),
    playerVideoTitle: document.getElementById("playerVideoTitle"),
    playerVideoPath: document.getElementById("playerVideoPath"),
    prevVideoBtn: document.getElementById("prevVideoBtn"),
    nextVideoBtn: document.getElementById("nextVideoBtn"),
    closePlayerBtn: document.getElementById("closePlayerBtn"),
    resumeBanner: document.getElementById("resumeBanner"),
    resumeBannerText: document.getElementById("resumeBannerText"),
    restartFromBeginningBtn: document.getElementById("restartFromBeginningBtn"),
    playerErrorBanner: document.getElementById("playerErrorBanner"),
    errorBackToLibBtn: document.getElementById("errorBackToLibBtn"),
    videoElement: document.getElementById("videoElement"),
    playerLoadingSpinner: document.getElementById("playerLoadingSpinner"),
    subtitleOverlay: document.getElementById("subtitleOverlay"),
    autoplayOverlay: document.getElementById("autoplayOverlay"),
    autoplayCountdown: document.getElementById("autoplayCountdown"),
    autoplayNextTitle: document.getElementById("autoplayNextTitle"),
    autoplayPlayNowBtn: document.getElementById("autoplayPlayNowBtn"),
    autoplayCancelBtn: document.getElementById("autoplayCancelBtn"),
    speedSelect: document.getElementById("speedSelect"),
    subtitleSelect: document.getElementById("subtitleSelect"),
    subtitleFileBtn: document.getElementById("subtitleFileBtn"),
    subtitleFileInput: document.getElementById("subtitleFileInput"),
    subtitleBgSelect: document.getElementById("subtitleBgSelect"),
    subSyncMinusBtn: document.getElementById("subSyncMinusBtn"),
    subSyncLabel: document.getElementById("subSyncLabel"),
    subSyncPlusBtn: document.getElementById("subSyncPlusBtn"),
    subSizeMinusBtn: document.getElementById("subSizeMinusBtn"),
    subSizeLabel: document.getElementById("subSizeLabel"),
    subSizePlusBtn: document.getElementById("subSizePlusBtn"),
    audioTrackSelect: document.getElementById("audioTrackSelect"),
    playbackModeSelect: document.getElementById("playbackModeSelect"),
    playbackInfoBtn: document.getElementById("playbackInfoBtn"),
    playbackInfoPanel: document.getElementById("playbackInfoPanel"),
    autoplayNextCheckbox: document.getElementById("autoplayNextCheckbox"),
    playPauseBtn: document.getElementById("playPauseBtn"),
    seekBackBtn: document.getElementById("seekBackBtn"),
    seekFwdBtn: document.getElementById("seekFwdBtn"),
    currentTimeLabel: document.getElementById("currentTimeLabel"),
    seekSlider: document.getElementById("seekSlider"),
    totalDurationLabel: document.getElementById("totalDurationLabel"),
    muteBtn: document.getElementById("muteBtn"),
    volumeSlider: document.getElementById("volumeSlider"),
    fullscreenBtn: document.getElementById("fullscreenBtn"),
    // Library Modal
    libraryModal: document.getElementById("libraryModal"),
    closeLibraryModalBtn: document.getElementById("closeLibraryModalBtn"),
    activeRootsList: document.getElementById("activeRootsList"),
    selectCurrentDirBtn: document.getElementById("selectCurrentDirBtn"),
    pickerBreadcrumbsList: document.getElementById("pickerBreadcrumbsList"),
    pickerStatusMsg: document.getElementById("pickerStatusMsg"),
    pickerDirsList: document.getElementById("pickerDirsList"),
    pickerSelectedCount: document.getElementById("pickerSelectedCount"),
    addSelectedDirsBtn: document.getElementById("addSelectedDirsBtn"),
    // Sessions Modal
    sessionsModal: document.getElementById("sessionsModal"),
    closeSessionsModalBtn: document.getElementById("closeSessionsModalBtn"),
    sessionsStatusMsg: document.getElementById("sessionsStatusMsg"),
    activeSessionsList: document.getElementById("activeSessionsList"),
  };
}

async function bootApp() {
  const rootEl = document.getElementById("ncvp-app");
  if (!rootEl) {
    return;
  }

  const dom = collectDom();
  const initialUserId = rootEl.dataset?.userId || "";
  const state = createAppState(initialUserId);
  try {
    state.playbackPolicies = rootEl.dataset?.playbackPolicies
      ? JSON.parse(rootEl.dataset.playbackPolicies)
      : {};
  } catch {
    state.playbackPolicies = {};
  }
  const sessionManager = new PlaybackSessionManager(state);

  const refreshView = () => {
    renderContinueWatching(dom, state, async (lw) => {
      state.activeRootId = lw.rootId;
      state.currentPath = lw.folderPath || "/";
      state.isSearching = false;
      await loadCurrentFolder();
      const targetRel = String(lw.relativePath || "").replace(/^\/+/, "");
      const idx = (state.videos || []).findIndex(
        (v) => String(v.relativePath || "").replace(/^\/+/, "") === targetRel
      );
      if (idx >= 0) {
        const targetVideo = state.videos[idx];
        if (!targetVideo.progress && lw.currentTime > 3) {
          const fallbackProgress = {
            rootId: lw.rootId,
            relativePath: targetVideo.relativePath,
            currentTime: Number(lw.currentTime) || 0,
            duration: Number(lw.duration) || 0,
            progressRatio: Number(lw.progressRatio) || 0,
            completed: false,
          };
          targetVideo.progress = fallbackProgress;
          state.progressByVideoId.set(targetVideo.id, fallbackProgress);
        }
        player.openVideoByIndex(idx).catch((err) => showAlert(err.message));
      }
    });
    renderRootsTabs(dom, state, (rootId) => {
      state.activeRootId = rootId;
      state.currentPath = "/";
      state.isSearching = false;
      loadCurrentFolder();
    });
    renderBreadcrumbs(dom, state, (targetPath) => {
      state.currentPath = targetPath;
      loadCurrentFolder();
    });
    renderCatalog(dom, state, {
      onOpenFolder: (relPath) => {
        state.currentPath = relPath;
        loadCurrentFolder();
      },
      onPlayVideo: (idx) => {
        player.openVideoByIndex(idx).catch((err) => showAlert(err.message));
      },
    });
  };

  const player = new VideoPlayerController(dom, state, sessionManager, {
    onCatalogRefresh: refreshView,
  });
  player.bindEvents();

  function showAlert(msg) {
    if (!dom.alertBanner || !dom.alertMessage) {
      return;
    }
    if (!msg) {
      dom.alertBanner.classList.add("hidden");
      return;
    }
    dom.alertMessage.textContent = msg;
    dom.alertBanner.classList.remove("hidden");
  }

  function showPickerStatus(msg) {
    if (!dom.pickerStatusMsg) {
      return;
    }
    if (!msg) {
      dom.pickerStatusMsg.textContent = "";
      dom.pickerStatusMsg.classList.add("hidden");
      return;
    }
    dom.pickerStatusMsg.textContent = msg;
    dom.pickerStatusMsg.classList.remove("hidden");
  }

  async function loadCurrentFolder() {
    showAlert("");
    if (state.isSearching && state.searchQuery.trim().length > 0) {
      await runSearch(state.searchQuery.trim());
      return;
    }
    if (!state.activeRootId) {
      state.folders = [];
      state.videos = [];
      refreshView();
      return;
    }
    try {
      const data = await apiGet("/api/v1/catalog", {
        rootId: state.activeRootId,
        path: state.currentPath,
        sort: state.prefs.sortBy,
      });
      state.breadcrumbs = data.breadcrumbs || [];
      state.folders = data.folders || [];
      state.videos = data.videos || [];
      if (
        state.prefs.lastRootId !== state.activeRootId ||
        state.prefs.lastFolderPath !== state.currentPath
      ) {
        savePreferencesToServer(state, {
          lastRootId: state.activeRootId,
          lastFolderPath: state.currentPath,
        });
      }
      refreshView();
    } catch (err) {
      if (
        (err.status === 404 || err.status === 403) &&
        state.currentPath !== "/"
      ) {
        state.currentPath = "/";
        savePreferencesToServer(state, {
          lastRootId: state.activeRootId,
          lastFolderPath: "/",
        });
        await loadCurrentFolder();
        return;
      }
      showAlert(err.message);
      refreshView();
    }
  }

  async function runSearch(query) {
    const trimmed = String(query || "").trim();
    if (!trimmed) {
      state.isSearching = false;
      state.searchQuery = "";
      dom.clearSearchBtn?.classList.add("hidden");
      await loadCurrentFolder();
      return;
    }

    state.isSearching = true;
    state.searchQuery = trimmed;
    dom.clearSearchBtn?.classList.remove("hidden");
    showAlert("");

    try {
      const data = await apiGet("/api/v1/search", {
        q: trimmed,
        sort: state.prefs.sortBy,
      });
      state.folders = [];
      state.videos = data.videos || [];
      refreshView();
    } catch (err) {
      showAlert(err.message);
      refreshView();
    }
  }

  async function loadRoots() {
    try {
      const data = await apiGet("/api/v1/roots");
      state.roots = data.roots || [];
      state.lastWatched = data.lastWatched || null;
      state.userId = data.meta?.userId || "";
      state.capabilities = data.capabilities || { ffmpegEnabled: false };
      if (state.roots.length > 0) {
        if (!state.activeRootId) {
          const savedRootId = state.prefs?.lastRootId;
          if (savedRootId && state.roots.some((r) => r.id === savedRootId)) {
            state.activeRootId = savedRootId;
            state.currentPath = state.prefs?.lastFolderPath || "/";
          } else {
            state.activeRootId = state.roots[0].id;
            state.currentPath = "/";
          }
        } else if (!state.roots.some((r) => r.id === state.activeRootId)) {
          state.activeRootId = state.roots[0].id;
          state.currentPath = "/";
        }
      } else {
        state.activeRootId = "";
      }
      await loadCurrentFolder();
    } catch (err) {
      showAlert(err.message);
      refreshView();
    }
  }

  async function handleRemoveRoot(rootId) {
    try {
      showPickerStatus("");
      await removeUserRootFromLibrary(state, rootId);
      renderActiveRootsInModal(dom, state, handleRemoveRoot);
      await loadRoots();
    } catch (err) {
      showPickerStatus(err.message);
    }
  }

  async function openLibraryModal() {
    dom.libraryModal?.classList.remove("hidden");
    showPickerStatus("");
    renderActiveRootsInModal(dom, state, handleRemoveRoot);
    try {
      await loadPickerDirectory(dom, state, state.pickerCurrentPath || "/");
    } catch (err) {
      showPickerStatus(err.message);
    }
  }

  // Bind all topbar, catalog, picker, and session modal events IMMEDIATELY
  dom.openLibraryModalBtn?.addEventListener("click", () => {
    openLibraryModal();
  });

  dom.emptyAddFoldersBtn?.addEventListener("click", () => {
    openLibraryModal();
  });

  dom.closeLibraryModalBtn?.addEventListener("click", () => {
    dom.libraryModal?.classList.add("hidden");
  });

  dom.selectCurrentDirBtn?.addEventListener("click", () => {
    const currentDir = state.pickerCurrentPath || "/";
    if (currentDir === "/") {
      showPickerStatus(
        t("Open or check a subfolder below to add it to your library.")
      );
      return;
    }
    showPickerStatus("");
    state.pickerSelectedPaths.add(currentDir);
    updatePickerSelectionCount(dom, state);
  });

  dom.addSelectedDirsBtn?.addEventListener("click", async () => {
    try {
      showPickerStatus("");
      await addSelectedFoldersToLibrary(state);
      dom.libraryModal?.classList.add("hidden");
      await loadRoots();
    } catch (err) {
      showPickerStatus(err.message);
    }
  });

  dom.brandHome?.addEventListener("click", () => {
    state.isSearching = false;
    state.searchQuery = "";
    if (dom.searchInput) {
      dom.searchInput.value = "";
    }
    dom.clearSearchBtn?.classList.add("hidden");
    state.currentPath = "/";
    loadCurrentFolder();
  });

  dom.alertRetryBtn?.addEventListener("click", () => {
    loadRoots();
  });

  dom.sortSelect?.addEventListener("change", async () => {
    await savePreferencesToServer(state, { sortBy: dom.sortSelect.value });
    await loadCurrentFolder();
  });

  let searchDebounce = null;
  dom.searchInput?.addEventListener("input", () => {
    if (searchDebounce) {
      clearTimeout(searchDebounce);
    }
    const q = dom.searchInput.value;
    searchDebounce = setTimeout(() => {
      runSearch(q);
    }, 280);
  });

  const clearSearchHandler = () => {
    if (dom.searchInput) {
      dom.searchInput.value = "";
    }
    dom.clearSearchBtn?.classList.add("hidden");
    state.isSearching = false;
    state.searchQuery = "";
    loadCurrentFolder();
  };

  dom.clearSearchBtn?.addEventListener("click", clearSearchHandler);
  dom.emptyResetSearchBtn?.addEventListener("click", clearSearchHandler);

  dom.openSessionsModalBtn?.addEventListener("click", async () => {
    dom.sessionsModal?.classList.remove("hidden");
    if (dom.sessionsStatusMsg) {
      dom.sessionsStatusMsg.classList.add("hidden");
    }
    try {
      const data = await sessionManager.fetchActiveSessions();
      if (dom.activeSessionsList) {
        dom.activeSessionsList.innerHTML = "";
        const list = data.sessions || [];
        if (list.length === 0) {
          const li = document.createElement("li");
          li.className = "ncvp-root-item";
          li.textContent = t("No active playback sessions.");
          dom.activeSessionsList.appendChild(li);
        } else {
          for (const s of list) {
            const li = document.createElement("li");
            li.className = "ncvp-root-item";
            const span = document.createElement("span");
            span.textContent = `${s.relativePath} (${s.status})`;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "ncvp-btn ncvp-btn-danger ncvp-btn-sm";
            btn.textContent = t("Terminate");
            btn.addEventListener("click", async () => {
              await sessionManager.revokeSession(s.sessionToken);
              li.remove();
            });
            li.appendChild(span);
            li.appendChild(btn);
            dom.activeSessionsList.appendChild(li);
          }
        }
      }
    } catch (err) {
      if (dom.sessionsStatusMsg) {
        dom.sessionsStatusMsg.textContent = err.message;
        dom.sessionsStatusMsg.classList.remove("hidden");
      }
    }
  });

  dom.closeSessionsModalBtn?.addEventListener("click", () => {
    dom.sessionsModal?.classList.add("hidden");
  });

  window.addEventListener("pagehide", () => {
    sessionManager.closeCurrentSession({ useBeacon: true });
  });

  // Load initial preferences and roots after all UI listeners are active
  await syncPreferencesFromServer(state);
  if (dom.sortSelect) {
    dom.sortSelect.value = state.prefs.sortBy;
  }
  await loadRoots();
}

if (typeof document !== "undefined") {
  const startApp = async () => {
    try {
      await bootApp();
    } catch {
      // Ignore boot errors handled inside UI
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startApp);
  } else {
    void startApp();
  }
}
})();
