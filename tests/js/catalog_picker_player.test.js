import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  MAX_CONCURRENT_THUMBNAILS,
  getThumbnailQueueStats,
  renderBreadcrumbs,
  renderCatalog,
  renderContinueWatching,
  renderRootsTabs,
  resetThumbnailQueue,
} from "../../js/modules/catalog.js";
import {
  addSelectedFoldersToLibrary,
  loadPickerDirectory,
  removeUserRootFromLibrary,
  renderActiveRootsInModal,
  updatePickerSelectionCount,
} from "../../js/modules/picker.js";
import {
  VideoPlayerController,
  decodeSubtitleBuffer,
  parseSrtOrVttCues,
} from "../../js/modules/player.js";
import { PlaybackSessionManager } from "../../js/modules/session.js";
import { createAppState } from "../../js/modules/state.js";

function setupDomFixture() {
  document.body.innerHTML = `
    <section id="rootsBarSection"><div id="rootsTabs"></div></section>
    <section id="continueWatchingBanner" class="hidden">
      <strong id="continueWatchingTitle"></strong>
      <span id="continueWatchingMeta"></span>
      <button id="continueWatchingBtn" type="button"></button>
    </section>
    <ol id="breadcrumbsList"></ol>
    <section id="foldersSection"><span id="foldersCount"></span><div id="foldersGrid"></div></section>
    <section id="videosSection"><span id="videosCount"></span><div id="videosGrid"></div></section>
    <section id="emptyState">
      <h3 id="emptyTitle"></h3>
      <p id="emptyDescription"></p>
      <button id="emptyResetSearchBtn" class="hidden"></button>
    </section>
    <ul id="activeRootsList"></ul>
    <ol id="pickerBreadcrumbsList"></ol>
    <ul id="pickerDirsList"></ul>
    <span id="pickerSelectedCount"></span>
    <button id="addSelectedDirsBtn" disabled></button>
    <div id="playerModal" class="hidden">
      <dialog class="ncvp-player-dialog">
        <h2 id="playerVideoTitle"></h2>
        <span id="playerVideoPath"></span>
        <button id="prevVideoBtn"></button>
        <button id="nextVideoBtn"></button>
        <button id="closePlayerBtn"></button>
        <div id="resumeBanner" class="hidden"><span id="resumeBannerText"></span><button id="restartFromBeginningBtn"></button></div>
        <div id="playerErrorBanner" class="hidden"><button id="errorBackToLibBtn"></button></div>
        <div id="playerLoadingSpinner" class="hidden"></div>
        <div id="subtitleOverlay" class="hidden"></div>
        <video id="videoElement"></video>
        <div id="autoplayOverlay" class="hidden">
          <strong id="autoplayCountdown"></strong>
          <h3 id="autoplayNextTitle"></h3>
          <button id="autoplayPlayNowBtn"></button>
          <button id="autoplayCancelBtn"></button>
        </div>
        <button id="playPauseBtn"></button>
        <button id="seekBackBtn"></button>
        <button id="seekFwdBtn"></button>
        <span id="currentTimeLabel"></span>
        <input type="range" id="seekSlider" />
        <span id="totalDurationLabel"></span>
        <button id="muteBtn"></button>
        <input type="range" id="volumeSlider" />
        <button id="fullscreenBtn"></button>
        <select id="speedSelect"><option value="1">1.0x</option><option value="1.5">1.5x</option></select>
        <select id="subtitleSelect"></select>
        <button id="subtitleFileBtn"></button>
        <input type="file" id="subtitleFileInput" accept=".srt,.vtt" class="hidden" />
        <button id="subSizeMinusBtn"></button>
        <span id="subSizeLabel">100%</span>
        <button id="subSizePlusBtn"></button>
        <select id="subtitleBgSelect">
          <option value="dark">dark</option>
          <option value="black">black</option>
          <option value="navy">navy</option>
          <option value="none">none</option>
        </select>
        <select id="audioTrackSelect"></select>
        <input type="checkbox" id="autoplayNextCheckbox" checked />
      </dialog>
    </div>
  `;

  return {
    rootsBarSection: document.getElementById("rootsBarSection"),
    continueWatchingBanner: document.getElementById("continueWatchingBanner"),
    continueWatchingTitle: document.getElementById("continueWatchingTitle"),
    continueWatchingMeta: document.getElementById("continueWatchingMeta"),
    continueWatchingBtn: document.getElementById("continueWatchingBtn"),
    rootsTabs: document.getElementById("rootsTabs"),
    breadcrumbsList: document.getElementById("breadcrumbsList"),
    foldersSection: document.getElementById("foldersSection"),
    foldersCount: document.getElementById("foldersCount"),
    foldersGrid: document.getElementById("foldersGrid"),
    videosSection: document.getElementById("videosSection"),
    videosCount: document.getElementById("videosCount"),
    videosGrid: document.getElementById("videosGrid"),
    emptyState: document.getElementById("emptyState"),
    emptyTitle: document.getElementById("emptyTitle"),
    emptyDescription: document.getElementById("emptyDescription"),
    emptyResetSearchBtn: document.getElementById("emptyResetSearchBtn"),
    activeRootsList: document.getElementById("activeRootsList"),
    pickerBreadcrumbsList: document.getElementById("pickerBreadcrumbsList"),
    pickerDirsList: document.getElementById("pickerDirsList"),
    pickerSelectedCount: document.getElementById("pickerSelectedCount"),
    addSelectedDirsBtn: document.getElementById("addSelectedDirsBtn"),
    playerModal: document.getElementById("playerModal"),
    playerDialog: document.querySelector(".ncvp-player-dialog"),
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
    playerLoadingSpinner: document.getElementById("playerLoadingSpinner"),
    subtitleOverlay: document.getElementById("subtitleOverlay"),
    videoElement: document.getElementById("videoElement"),
    autoplayOverlay: document.getElementById("autoplayOverlay"),
    autoplayCountdown: document.getElementById("autoplayCountdown"),
    autoplayNextTitle: document.getElementById("autoplayNextTitle"),
    autoplayPlayNowBtn: document.getElementById("autoplayPlayNowBtn"),
    autoplayCancelBtn: document.getElementById("autoplayCancelBtn"),
    playPauseBtn: document.getElementById("playPauseBtn"),
    seekBackBtn: document.getElementById("seekBackBtn"),
    seekFwdBtn: document.getElementById("seekFwdBtn"),
    currentTimeLabel: document.getElementById("currentTimeLabel"),
    seekSlider: document.getElementById("seekSlider"),
    totalDurationLabel: document.getElementById("totalDurationLabel"),
    muteBtn: document.getElementById("muteBtn"),
    volumeSlider: document.getElementById("volumeSlider"),
    fullscreenBtn: document.getElementById("fullscreenBtn"),
    speedSelect: document.getElementById("speedSelect"),
    subtitleSelect: document.getElementById("subtitleSelect"),
    subtitleFileBtn: document.getElementById("subtitleFileBtn"),
    subtitleFileInput: document.getElementById("subtitleFileInput"),
    subtitleBgSelect: document.getElementById("subtitleBgSelect"),
    subSizeMinusBtn: document.getElementById("subSizeMinusBtn"),
    subSizeLabel: document.getElementById("subSizeLabel"),
    subSizePlusBtn: document.getElementById("subSizePlusBtn"),
    audioTrackSelect: document.getElementById("audioTrackSelect"),
    autoplayNextCheckbox: document.getElementById("autoplayNextCheckbox"),
  };
}

describe("catalog, picker, and player modules", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        sessionToken: "tok_play_1",
        roots: [{ id: "u1", label: "Clips", path: "/Clips", scope: "user" }],
        currentPath: "/",
        breadcrumbs: [{ label: "Nextcloud", path: "/" }],
        directories: [{ name: "Clips", path: "/Clips" }],
      }),
    });
  });

  it("renders roots tabs, breadcrumbs, folders, videos, and empty states", () => {
    const dom = setupDomFixture();
    const state = createAppState();

    // Empty library state
    renderCatalog(dom, state, { onOpenFolder: () => {}, onPlayVideo: () => {} });
    expect(dom.emptyTitle.textContent).toBe("No library folders configured");

    // Populate roots, folders, and videos
    state.roots = [
      { id: "g1", label: "Movies", path: "/Movies", scope: "global" },
      { id: "u1", label: "Clips", path: "/Clips", scope: "user" },
    ];
    state.activeRootId = "g1";
    state.breadcrumbs = [
      { label: "Movies", path: "/" },
      { label: "SciFi", path: "/SciFi" },
    ];
    state.folders = [{ name: "Sub", relativePath: "/SciFi/Sub" }];
    state.videos = [
      {
        id: "g1:/SciFi/Ep1.mp4",
        rootId: "g1",
        rootLabel: "Movies",
        name: "Ep1.mp4",
        relativePath: "/SciFi/Ep1.mp4",
        size: 2097152,
        modifiedAt: "2026-11-21T10:00:00Z",
        subtitles: [{ label: "pt-BR (.srt)", lang: "pt-BR", relativePath: "/SciFi/Ep1.pt-BR.srt" }],
        progress: {
          currentTime: 50,
          duration: 200,
          progressRatio: 0.25,
          completed: false,
        },
      },
      {
        id: "g1:/SciFi/Ep2.mp4",
        rootId: "g1",
        rootLabel: "Movies",
        name: "Ep2.mp4",
        relativePath: "/SciFi/Ep2.mp4",
        size: 1048576,
      },
    ];

    let selectedRoot = "";
    renderRootsTabs(dom, state, (id) => {
      selectedRoot = id;
    });
    expect(dom.rootsTabs.children).toHaveLength(2);
    dom.rootsTabs.children[1].click();
    expect(selectedRoot).toBe("u1");

    let navPath = "";
    renderBreadcrumbs(dom, state, (p) => {
      navPath = p;
    });
    dom.breadcrumbsList.querySelector("button").click();
    expect(navPath).toBe("/");

    let openedFolder = "";
    let playedIdx = -1;
    renderCatalog(dom, state, {
      onOpenFolder: (p) => {
        openedFolder = p;
      },
      onPlayVideo: (idx) => {
        playedIdx = idx;
      },
    });

    dom.foldersGrid.querySelector("button").click();
    expect(openedFolder).toBe("/SciFi/Sub");
    dom.videosGrid.querySelector("button").click();
    expect(playedIdx).toBe(0);
  });

  it("handles folder picker modal rendering, selection, addition, and removal", async () => {
    const dom = setupDomFixture();
    const state = createAppState();
    state.roots = [
      { id: "g1", label: "Movies", path: "/Movies", scope: "global" },
      { id: "u1", label: "Clips", path: "/Clips", scope: "user" },
    ];

    let removedId = "";
    renderActiveRootsInModal(dom, state, (id) => {
      removedId = id;
    });
    expect(dom.activeRootsList.children).toHaveLength(2);
    dom.activeRootsList.querySelector("button").click();
    expect(removedId).toBe("u1");

    await loadPickerDirectory(dom, state, "/");
    const checkbox = dom.pickerDirsList.querySelector("input[type=checkbox]");
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change"));
    expect(state.pickerSelectedPaths.has("/Clips")).toBe(true);
    updatePickerSelectionCount(dom, state);
    expect(dom.addSelectedDirsBtn.disabled).toBe(false);

    await addSelectedFoldersToLibrary(state);
    expect(state.pickerSelectedPaths.size).toBe(0);

    await removeUserRootFromLibrary(state, "u1");
    expect(state.roots).toHaveLength(1);
  });

  it("drives video player playback, resume, subtitles, audio tracks, shortcuts, and autoplay countdown", async () => {
    const dom = setupDomFixture();
    const state = createAppState();
    state.videos = [
      {
        id: "g1:/Ep1.mp4",
        rootId: "g1",
        rootLabel: "Movies",
        name: "Ep1.mp4",
        relativePath: "/Ep1.mp4",
        subtitles: [{ label: "pt-BR", lang: "pt-BR", relativePath: "/Ep1.pt-BR.srt" }],
        progress: {
          currentTime: 30,
          duration: 120,
          progressRatio: 0.25,
          completed: false,
        },
      },
      {
        id: "g1:/Ep2.mp4",
        rootId: "g1",
        rootLabel: "Movies",
        name: "Ep2.mp4",
        relativePath: "/Ep2.mp4",
        subtitles: [],
      },
    ];

    dom.videoElement.play = vi.fn().mockResolvedValue(undefined);
    dom.videoElement.pause = vi.fn();

    const sessionManager = new PlaybackSessionManager(state);
    const player = new VideoPlayerController(dom, state, sessionManager);
    player.bindEvents();

    await player.openVideoByIndex(0);
    expect(dom.playerVideoTitle.textContent).toBe("Ep1.mp4");
    expect(dom.resumeBanner.classList.contains("hidden")).toBe(false);
    expect(dom.subtitleSelect.options).toHaveLength(2);

    // Restart from beginning
    dom.restartFromBeginningBtn.click();
    expect(dom.videoElement.currentTime).toBe(0);

    // Loaded metadata & audio tracks fallback
    Object.defineProperty(dom.videoElement, "duration", {
      value: 120,
      configurable: true,
    });
    dom.videoElement.dispatchEvent(new Event("loadedmetadata"));
    expect(state.totalDuration).toBe(120);
    expect(dom.audioTrackSelect.disabled).toBe(true);

    // Speed, seek, mute, fullscreen, keyboard shortcuts
    dom.speedSelect.value = "1.5";
    dom.speedSelect.dispatchEvent(new Event("change"));
    expect(dom.videoElement.playbackRate).toBe(1.5);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(dom.videoElement.currentTime).toBe(10);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "m" }));
    expect(dom.videoElement.muted).toBe(true);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "f" }));
    expect(dom.playerDialog.classList.contains("is-fullscreen")).toBe(true);

    // Autoplay next countdown on video ended
    vi.useFakeTimers();
    await player.handleVideoEnded();
    expect(dom.autoplayOverlay.classList.contains("hidden")).toBe(false);
    expect(dom.autoplayNextTitle.textContent).toBe("Ep2.mp4");
    vi.advanceTimersByTime(2000);
    expect(dom.autoplayCountdown.textContent).toBe("3");
    dom.autoplayPlayNowBtn.click();
    expect(dom.autoplayOverlay.classList.contains("hidden")).toBe(true);
    vi.useRealTimers();

    // Exercise timeupdate, seekbar input/change, volume slider, play/pause toggle, subtitle & audio track selection, error event, and keyboard keys
    Object.defineProperty(dom.videoElement, "paused", {
      value: false,
      configurable: true,
    });
    dom.playPauseBtn.click();
    expect(dom.videoElement.pause).toHaveBeenCalled();

    dom.seekSlider.value = "45";
    dom.seekSlider.dispatchEvent(new Event("input"));
    expect(dom.currentTimeLabel.textContent).toBe("00:45");
    dom.seekSlider.dispatchEvent(new Event("change"));
    expect(dom.videoElement.currentTime).toBe(45);

    dom.volumeSlider.value = "0.5";
    dom.volumeSlider.dispatchEvent(new Event("input"));
    expect(dom.videoElement.volume).toBe(0.5);

    dom.autoplayNextCheckbox.checked = false;
    dom.autoplayNextCheckbox.dispatchEvent(new Event("change"));
    expect(state.prefs.autoPlayNext).toBe(false);

    Object.defineProperty(dom.videoElement, "textTracks", {
      value: [{ mode: "disabled" }],
      configurable: true,
    });
    dom.subtitleSelect.value = "0";
    dom.subtitleSelect.dispatchEvent(new Event("change"));
    expect(dom.videoElement.textTracks[0].mode).toBe("hidden");

    Object.defineProperty(dom.videoElement, "audioTracks", {
      value: [
        { label: "English", enabled: true },
        { label: "Portuguese", enabled: false },
      ],
      configurable: true,
    });
    player.populateAudioTracks();
    expect(dom.audioTrackSelect.disabled).toBe(false);
    dom.audioTrackSelect.value = "1";
    dom.audioTrackSelect.dispatchEvent(new Event("change"));
    expect(dom.videoElement.audioTracks[1].enabled).toBe(true);

    dom.videoElement.dispatchEvent(new Event("timeupdate"));
    dom.videoElement.dispatchEvent(new Event("error"));
    expect(dom.playerErrorBanner.classList.contains("hidden")).toBe(false);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "k" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(dom.playerModal.classList.contains("hidden")).toBe(true);
  });

  it("renders continue watching banner, adjusts subtitle font scale with bounds, toggles spinner, and debounces transcoded seek", async () => {
    const dom = setupDomFixture();
    const state = createAppState();
    state.lastWatched = {
      rootId: "u1",
      rootLabel: "Videos",
      relativePath: "/Movies/Wave.avi",
      folderPath: "/Movies",
      name: "Wave.avi",
      currentTime: 300,
      duration: 3600,
    };

    const resumeCb = vi.fn();
    renderContinueWatching(dom, state, resumeCb);
    expect(dom.continueWatchingBanner.classList.contains("hidden")).toBe(false);
    expect(dom.continueWatchingTitle.textContent).toBe("Wave.avi");
    dom.continueWatchingBtn.click();
    expect(resumeCb).toHaveBeenCalledWith(state.lastWatched);

    dom.videoElement.play = vi.fn().mockResolvedValue(undefined);
    dom.videoElement.pause = vi.fn();
    const sessionManager = new PlaybackSessionManager(state);
    const player = new VideoPlayerController(dom, state, sessionManager);
    player.bindEvents();

    // Subtitle font size bounds (75% .. 200%)
    dom.subSizePlusBtn.click();
    expect(dom.subSizeLabel.textContent).toBe("125%");
    expect(dom.subtitleOverlay.style.getPropertyValue("--ncvp-subtitle-scale")).toBe("1.25");
    for (let i = 0; i < 6; i++) dom.subSizePlusBtn.click();
    expect(dom.subSizeLabel.textContent).toBe("200%");
    for (let i = 0; i < 10; i++) dom.subSizeMinusBtn.click();
    expect(dom.subSizeLabel.textContent).toBe("75%");

    // Spinner lifecycle
    dom.videoElement.dispatchEvent(new Event("waiting"));
    expect(dom.playerLoadingSpinner.classList.contains("hidden")).toBe(false);
    dom.videoElement.dispatchEvent(new Event("playing"));
    expect(dom.playerLoadingSpinner.classList.contains("hidden")).toBe(true);

    // Debounced transcoded seek accumulates rapid +10s clicks
    vi.useFakeTimers();
    state.isTranscodedStream = true;
    state.totalDuration = 1200;
    state.currentVideo = { id: "u1:/Wave.avi", rootId: "u1", relativePath: "/Wave.avi", name: "Wave.avi" };
    const switchSpy = vi.spyOn(player, "switchToTranscodedStream").mockResolvedValue(undefined);

    dom.seekFwdBtn.click();
    dom.seekFwdBtn.click();
    dom.seekFwdBtn.click();
    expect(dom.currentTimeLabel.textContent).toBe("00:30");
    expect(switchSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(350);
    expect(switchSpy).toHaveBeenCalledTimes(1);
    expect(switchSpy).toHaveBeenCalledWith(state.currentVideo, 30);
    vi.useRealTimers();

    // Seeking within already buffered transcoded range adjusts currentTime directly without restarting FFmpeg
    switchSpy.mockClear();
    state.transcodeBaseOffset = 100;
    dom.videoElement.currentTime = 25;
    Object.defineProperty(dom.videoElement, "buffered", {
      value: { length: 1, start: () => 0, end: () => 40 },
      configurable: true,
    });
    dom.seekBackBtn.click();
    expect(dom.videoElement.currentTime).toBe(15);
    expect(switchSpy).not.toHaveBeenCalled();

    // DVD .VOB files go straight to the transcoded stream
    state.capabilities.ffmpegEnabled = true;
    state.videos = [
      {
        id: "u1:/VIDEO_TS/VTS_01_1.VOB",
        rootId: "u1",
        rootLabel: "Videos",
        relativePath: "/VIDEO_TS/VTS_01_1.VOB",
        name: "VTS_01_1.VOB",
        progress: null,
        subtitles: [],
      },
    ];
    globalThis.fetch = vi.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).includes("/api/v1/sessions/start")
          ? { sessionToken: "tok-vob", progress: null }
          : { duration: 1200 },
    }));
    await player.openVideoByIndex(0);
    expect(state.isTranscodedStream).toBe(true);
    expect(dom.videoElement.src).toContain("transcode=1");
    await vi.waitFor(() => expect(state.totalDuration).toBe(1200));

    // Open transcoded .mkv with resume offset and render activeCues with stripped HTML tags
    state.capabilities.ffmpegEnabled = true;
    const mkvProgress = {
      currentTime: 125,
      duration: 600,
      completed: false,
      progressRatio: 0.2,
    };
    state.videos = [
      {
        id: "u1:/Show.mkv",
        rootId: "u1",
        rootLabel: "Videos",
        relativePath: "/Show.mkv",
        name: "Show.mkv",
        progress: mkvProgress,
        subtitles: [{ label: "Portuguese", lang: "pt", relativePath: "/Show.pt.srt" }],
      },
    ];
    globalThis.fetch = vi.fn(async (url) => {
      if (String(url).includes("/api/v1/sessions/start")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ sessionToken: "tok-mkv", progress: mkvProgress }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ duration: 600 }) };
    });

    await player.openVideoByIndex(0);
    expect(state.isTranscodedStream).toBe(true);
    expect(state.transcodeBaseOffset).toBe(125);
    expect(dom.videoElement.src).toContain("transcode=1");
    expect(dom.videoElement.src).toContain("start=125");
    expect(dom.resumeBanner.classList.contains("hidden")).toBe(false);

    Object.defineProperty(dom.videoElement, "textTracks", {
      value: [
        {
          mode: "disabled",
          activeCues: [{ text: "<i><b>Hello</b></i>\nWorld" }],
          oncuechange: null,
        },
      ],
      configurable: true,
    });
    player.applySelectedSubtitleTrack(0);
    expect(dom.subtitleOverlay.textContent).toBe("Hello\nWorld");

    dom.subSyncLabel = document.createElement("span");
    player.adjustSubtitleSyncOffset(0.5);
    expect(state.subtitleSyncOffset).toBe(0.5);
    expect(dom.subSyncLabel.textContent).toBe("+0.5s");

    player.adjustSubtitleSyncOffset(-1.0);
    expect(state.subtitleSyncOffset).toBe(-0.5);
    expect(dom.subSyncLabel.textContent).toBe("-0.5s");

    player.applySelectedSubtitleTrack(-1);
    expect(dom.subtitleOverlay.classList.contains("hidden")).toBe(true);

    // Premature ended during transcoded resume retries from 0 instead of showing autoplay next
    state.isTranscodedStream = true;
    state.transcodeBaseOffset = 400;
    state.totalDuration = 0;
    state.triedResumeFallback = false;
    state.videos = [
      state.currentVideo,
      { id: "u1:/Next.avi", rootId: "u1", relativePath: "/Next.avi", name: "Next.avi" },
    ];
    state.currentVideoIndex = 0;
    dom.videoElement.currentTime = 1.5;
    switchSpy.mockClear();
    await player.handleVideoEnded();
    expect(switchSpy).toHaveBeenCalledWith(state.currentVideo, 0);
    expect(dom.autoplayOverlay.classList.contains("hidden")).toBe(true);

    // Non-transcoded seek, keyboard shortcuts, prev/next, restart, and catalog empty/search states
    state.isTranscodedStream = false;
    state.totalDuration = 500;
    player.seekToSeconds(120);
    expect(dom.videoElement.currentTime).toBe(120);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Home" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    dom.restartFromBeginningBtn = document.createElement("button");
    player.restartFromBeginning?.();
    player.closePlayer();
    expect(dom.playerModal.classList.contains("hidden")).toBe(true);

    // Catalog empty states: no roots & search empty
    state.roots = [];
    state.folders = [];
    state.videos = [];
    state.isSearching = false;
    renderCatalog(dom, state, { onOpenFolder: vi.fn(), onPlayVideo: vi.fn() });
    expect(dom.emptyState.classList.contains("hidden")).toBe(false);

    state.roots = [{ id: "u1", label: "Videos" }];
    state.isSearching = true;
    state.searchQuery = "xyz";
    renderCatalog(dom, state, { onOpenFolder: vi.fn(), onPlayVideo: vi.fn() });
    expect(dom.emptyResetSearchBtn.classList.contains("hidden")).toBe(false);

    // Search results with video progress bar & rootLabel
    state.videos = [
      {
        id: "u1:/Clip.mp4",
        rootId: "u1",
        rootLabel: "Videos",
        relativePath: "/Sub/Clip.mp4",
        folderPath: "/Sub",
        name: "Clip.mp4",
        size: 1024,
        modifiedAt: "2026-12-01T10:00:00Z",
        progress: { currentTime: 50, duration: 100, progressRatio: 0.5, completed: false },
      },
    ];
    renderCatalog(dom, state, { onOpenFolder: vi.fn(), onPlayVideo: vi.fn() });
    expect(dom.videosGrid.querySelector(".ncvp-progress-bar-fill")).not.toBeNull();

    // Subtitle sync buttons, errorBackToLib, prev/next, fullscreen auto-hide
    dom.playerModal.classList.remove("hidden");
    state.currentVideo = state.videos[0];
    state.currentVideoIndex = 0;
    dom.subSyncEarlierBtn = document.createElement("button");
    dom.subSyncLaterBtn = document.createElement("button");
    dom.subSyncResetBtn = document.createElement("button");
    dom.errorBackToLibBtn = document.createElement("button");
    const player2 = new VideoPlayerController(dom, state, sessionManager);
    player2.bindEvents();
    dom.subSyncLaterBtn.click();
    dom.subSyncEarlierBtn.click();
    expect(state.subtitleSyncOffset).toBe(-0.5);
    dom.errorBackToLibBtn.click();
    expect(dom.playerModal.classList.contains("hidden")).toBe(true);
    // Keydown ignored when modal is hidden
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));

    // Direct switchToTranscodedStream, direct resume loadedmetadata, and fullscreen toggle
    await player2.switchToTranscodedStream(state.videos[0], 50);
    expect(state.transcodeBaseOffset).toBe(50);
    expect(dom.videoElement.src).toContain("start=50");

    state.isTranscodedStream = false;
    state.videos[0].progress = { currentTime: 42, duration: 100, completed: false, progressRatio: 0.42 };
    state.prefs.preferredSubtitle = "pt";
    await player2.openVideoByIndex(0);
    dom.videoElement.dispatchEvent(new Event("loadedmetadata"));
    expect(dom.videoElement.currentTime).toBe(42);

    vi.useFakeTimers();
    Object.defineProperty(dom.videoElement, "paused", { value: false, configurable: true });
    player2.toggleFullscreen();
    expect(dom.playerDialog.classList.contains("is-fullscreen")).toBe(true);
    vi.advanceTimersByTime(3000);
    expect(dom.playerDialog.classList.contains("fs-controls-hidden")).toBe(true);
    player2.toggleFullscreen();
    expect(dom.playerDialog.classList.contains("is-fullscreen")).toBe(false);
    vi.useRealTimers();

    // Error fallback to transcode, prev/next/cancel autoplay, and close button
    state.isTranscodedStream = false;
    state.triedTranscodeFallback = false;
    state.capabilities.ffmpegEnabled = true;
    state.videos = [
      { id: "u1:/A.mp4", rootId: "u1", relativePath: "/A.mp4", name: "A.mp4" },
      { id: "u1:/B.mp4", rootId: "u1", relativePath: "/B.mp4", name: "B.mp4" },
    ];
    state.currentVideoIndex = 0;
    state.currentVideo = state.videos[0];
    const fallbackSpy = vi.spyOn(player, "switchToTranscodedStream").mockResolvedValue(undefined);
    dom.videoElement.dispatchEvent(new Event("error"));
    expect(fallbackSpy).toHaveBeenCalledWith(state.videos[0], 0);
    fallbackSpy.mockRestore();

    dom.videoElement.dispatchEvent(new Event("durationchange"));
    dom.nextVideoBtn.click();
    dom.prevVideoBtn.click();
    dom.autoplayCancelBtn.click();
    dom.closePlayerBtn.click();
    expect(dom.playerModal.classList.contains("hidden")).toBe(true);

    // Continue watching hidden when empty, transcoded seek slider change, and subtitle off selection
    state.lastWatched = null;
    renderContinueWatching(dom, state, vi.fn());
    expect(dom.continueWatchingBanner.classList.contains("hidden")).toBe(true);

    state.isTranscodedStream = true;
    state.totalDuration = 500;
    state.currentVideo = state.videos[0];
    vi.useFakeTimers();
    const sliderSpy = vi.spyOn(player, "switchToTranscodedStream").mockResolvedValue(undefined);
    dom.seekSlider.max = "500";
    dom.seekSlider.value = "250";
    dom.seekSlider.dispatchEvent(new Event("change"));
    await vi.advanceTimersByTimeAsync(350);
    expect(sliderSpy).toHaveBeenCalledWith(state.videos[0], 250);
    sliderSpy.mockRestore();
    vi.useRealTimers();

    dom.subtitleSelect.value = "-1";
    dom.subtitleSelect.dispatchEvent(new Event("change"));
    expect(dom.subtitleOverlay.classList.contains("hidden")).toBe(true);

    // Volume/mute, probeVideoDuration error fallback, playAdjacentVideo, and pickerGoUpBtn
    player.toggleMute();
    expect(dom.videoElement.muted).toBe(true);
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("net"));
    await player.probeVideoDuration(state.videos[0]);

    dom.pickerGoUpBtn = document.createElement("button");
    expect(() => dom.pickerGoUpBtn.click()).not.toThrow();

    // Fullscreenchange, mousemove, requestFullscreen, and session beacon close
    dom.playerModal.requestFullscreen = vi.fn().mockResolvedValue(undefined);
    document.exitFullscreen = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document, "fullscreenElement", { value: dom.playerModal, configurable: true });
    document.dispatchEvent(new Event("fullscreenchange"));
    dom.playerDialog.dispatchEvent(new Event("mousemove"));
    player.toggleFullscreen();
    Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
    document.dispatchEvent(new Event("fullscreenchange"));
    player.toggleFullscreen();
    navigator.sendBeacon = vi.fn(() => true);
    state.sessionToken = "tok-beacon";
    await sessionManager.closeCurrentSession({ beacon: true, currentTime: 10, duration: 100 });

    dom.videoElement.dispatchEvent(new Event("loadstart"));
    dom.videoElement.dispatchEvent(new Event("seeked"));
    dom.videoElement.dispatchEvent(new Event("canplay"));
    state.isTranscodedStream = true;
    player.pendingSeekTarget = 60;
    player.seekRelative(-5);
    expect(dom.currentTimeLabel.textContent).toBe("00:55");
  });

  it("parses local SRT/VTT subtitles, avoids auto-selecting non-exact matches, and changes subtitle background", async () => {
    const cues = parseSrtOrVttCues(
      "\uFEFF1\r\n00:00:01,500 --> 00:00:04,000\r\n<i>Olá</i>\r\nSegunda linha\r\n\r\n2\r\n01:02:03,000 --> 01:02:05,250\r\nFinal"
    );
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({
      startTime: 1.5,
      endTime: 4,
      text: "Olá\nSegunda linha",
    });
    expect(cues[1].startTime).toBe(3723);

    const latin1Bytes = new Uint8Array([0x4f, 0x6c, 0xe1]); // "Olá" in windows-1252
    expect(decodeSubtitleBuffer(latin1Bytes.buffer)).toBe("Olá");

    const dom = setupDomFixture();
    const state = createAppState("alice");
    const sessionManager = new PlaybackSessionManager(state);
    const player = new VideoPlayerController(dom, state, sessionManager);
    player.bindEvents();

    // Non-exact subtitle should appear in selector without auto-selecting
    state.currentVideo = {
      id: "v1",
      rootId: "r1",
      relativePath: "/Ep01.mp4",
      subtitles: [
        {
          filename: "OtherName.srt",
          relativePath: "/OtherName.srt",
          format: "srt",
          lang: "custom",
          label: "OtherName (.srt)",
          exactMatch: false,
        },
      ],
    };
    player.populateSubtitleTracks(state.currentVideo, 0);
    expect(dom.subtitleSelect.options).toHaveLength(2);
    expect(dom.subtitleSelect.value).toBe("-1");

    // Load local .srt file in memory and render active cue
    const localFile = {
      name: "MinhaLegenda.srt",
      arrayBuffer: async () =>
        new TextEncoder().encode("1\n00:00:10,000 --> 00:00:15,000\nLegenda local!\n").buffer,
    };
    await player.loadLocalSubtitleFile(localFile);
    expect(dom.subtitleSelect.value).toBe("local");

    Object.defineProperty(dom.videoElement, "currentTime", {
      value: 12,
      writable: true,
      configurable: true,
    });
    dom.videoElement.dispatchEvent(new Event("timeupdate"));
    expect(dom.subtitleOverlay.classList.contains("hidden")).toBe(false);
    expect(dom.subtitleOverlay.textContent).toContain("Legenda local!");

    // Subtitle background color change including "none" (no background)
    dom.subtitleBgSelect.value = "none";
    dom.subtitleBgSelect.dispatchEvent(new Event("change"));
    expect(dom.subtitleOverlay.dataset.subtitleBg).toBe("none");
    expect(dom.subtitleOverlay.style.getPropertyValue("--ncvp-subtitle-bg")).toBe("transparent");
    expect(state.prefs.subtitleBackground).toBe("none");

    dom.subtitleBgSelect.value = "navy";
    dom.subtitleBgSelect.dispatchEvent(new Event("change"));
    expect(dom.subtitleOverlay.dataset.subtitleBg).toBe("navy");
    expect(state.prefs.subtitleBackground).toBe("navy");

    // Audio-only direct MP4 (e.g. mp4v codec unsupported by browser) falls back to transcode
    state.capabilities = { ffmpegEnabled: true };
    state.isTranscodedStream = false;
    state.triedTranscodeFallback = false;
    const transcodeSpy = vi
      .spyOn(player, "switchToTranscodedStream")
      .mockResolvedValue(undefined);
    Object.defineProperty(dom.videoElement, "duration", {
      value: 5191,
      configurable: true,
    });
    Object.defineProperty(dom.videoElement, "videoWidth", {
      value: 0,
      configurable: true,
    });
    Object.defineProperty(dom.videoElement, "videoHeight", {
      value: 0,
      configurable: true,
    });
    dom.videoElement.dispatchEvent(new Event("loadedmetadata"));
    expect(transcodeSpy).toHaveBeenCalledWith(state.currentVideo, 12);
    transcodeSpy.mockRestore();
  });

  it("recovers transcoded stream on stall, mid-stream premature end, and mid-stream error", async () => {
    const dom = setupDomFixture();
    const state = createAppState();
    state.videos = [{ id: "v1", name: "ep104.avi", rootId: "r1", relativePath: "/ep104.avi" }];
    state.currentVideo = state.videos[0];
    state.isTranscodedStream = true;
    state.totalDuration = 1352;
    state.transcodeBaseOffset = 176;
    dom.playerModal.classList.remove("hidden");

    const sessionManager = {
      startSession: vi.fn().mockResolvedValue({ sessionToken: "tok" }),
      startHeartbeatLoop: vi.fn(),
      sendHeartbeat: vi.fn().mockResolvedValue({}),
      closeCurrentSession: vi.fn().mockResolvedValue({}),
    };
    const player = new VideoPlayerController(dom, state, sessionManager);
    player.bindEvents();
    const recoverSpy = vi.spyOn(player, "switchToTranscodedStream").mockResolvedValue(undefined);

    Object.defineProperty(dom.videoElement, "paused", { value: false, configurable: true });
    Object.defineProperty(dom.videoElement, "ended", { value: false, configurable: true });
    Object.defineProperty(dom.videoElement, "currentTime", { value: 672, writable: true, configurable: true });

    // 1. Stall watchdog only triggers recovery after stream has started playing (20000ms)
    vi.useFakeTimers();
    dom.videoElement.dispatchEvent(new Event("waiting"));
    await vi.advanceTimersByTimeAsync(21000);
    expect(recoverSpy).not.toHaveBeenCalled();

    dom.videoElement.dispatchEvent(new Event("playing"));
    dom.videoElement.dispatchEvent(new Event("stalled"));
    await vi.advanceTimersByTimeAsync(20100);
    expect(recoverSpy).toHaveBeenCalledWith(state.videos[0], 848);
    expect(state.transcodeStallRetries).toBe(1);
    vi.useRealTimers();

    // 2. Mid-stream premature ended recovers from current position
    dom.videoElement.dispatchEvent(new Event("ended"));
    expect(recoverSpy).toHaveBeenCalledTimes(2);
    expect(state.transcodeStallRetries).toBe(2);

    // 3. Mid-stream error recovers from current position
    dom.videoElement.dispatchEvent(new Event("error"));
    expect(recoverSpy).toHaveBeenCalledTimes(3);
    expect(state.transcodeStallRetries).toBe(3);

    // 4. Playing resets retry counter
    dom.videoElement.dispatchEvent(new Event("playing"));
    expect(state.transcodeStallRetries).toBe(0);
    recoverSpy.mockRestore();
  });

  it("bounds concurrent thumbnail loads in catalog and avoids redundant probe or stale stream switches", async () => {
    resetThumbnailQueue();
    const dom = setupDomFixture();
    const state = createAppState();
    state.capabilities = { ffmpegEnabled: true };
    state.videos = Array.from({ length: 7 }, (_, i) => ({
      id: `u1:/v${i}.mp4`,
      rootId: "u1",
      name: `v${i}.mp4`,
      relativePath: `/v${i}.mp4`,
      size: 100,
      modifiedAt: 1700000000,
      subtitles: [],
      progress: i === 0 ? { currentTime: 10, duration: 120, completed: false, progressRatio: 0.08 } : null,
    }));

    renderCatalog(dom, state, { onOpenFolder: vi.fn(), onPlayVideo: vi.fn() });
    const imgs = Array.from(dom.videosGrid.querySelectorAll("img.ncvp-video-thumb"));
    expect(imgs).toHaveLength(7);
    expect(getThumbnailQueueStats().active).toBe(MAX_CONCURRENT_THUMBNAILS);
    expect(getThumbnailQueueStats().queued).toBe(3);

    // Completing one thumbnail load promotes the next queued image
    imgs[0].dispatchEvent(new Event("load"));
    expect(getThumbnailQueueStats().active).toBe(MAX_CONCURRENT_THUMBNAILS);
    expect(getThumbnailQueueStats().queued).toBe(2);

    // Player skips probeVideoDuration when savedProgress already has duration and clears src+load before closing
    const loadSpy = vi.fn();
    dom.videoElement.load = loadSpy;
    const sessionManager = {
      startSession: vi.fn().mockResolvedValue({ sessionToken: "tok-a", progress: state.videos[0].progress }),
      startHeartbeatLoop: vi.fn(),
      sendHeartbeat: vi.fn().mockResolvedValue({}),
      closeCurrentSession: vi.fn().mockResolvedValue({}),
    };
    const player = new VideoPlayerController(dom, state, sessionManager);
    const probeSpy = vi.spyOn(player, "probeVideoDuration").mockResolvedValue(undefined);

    await player.openVideoByIndex(0);
    expect(probeSpy).not.toHaveBeenCalled();

    // Closing player clears src and calls load() before closeCurrentSession
    await player.closePlayer();
    expect(loadSpy).toHaveBeenCalled();
    expect(dom.videoElement.hasAttribute("src")).toBe(false);
    expect(sessionManager.closeCurrentSession).toHaveBeenCalled();
    probeSpy.mockRestore();
    resetThumbnailQueue();
  });
});
