import { apiGet, buildAppUrl } from "./api.js";
import { detectClientCapabilities } from "./capabilities.js";
import { formatDuration } from "./formatters.js";
import { t } from "./i18n.js";
import { getVideoProgress, recordLocalVideoProgress, savePreferencesToServer } from "./state.js";
import { selectPlaybackStrategy } from "./strategy.js";

export const FULLSCREEN_HIDE_DELAY_MS = 2500;
export const AUTOPLAY_COUNTDOWN_SECONDS = 5;
export const MIN_SUBTITLE_SCALE = 0.75;
export const MAX_SUBTITLE_SCALE = 2.0;
export const SUBTITLE_SCALE_STEP = 0.25;
export const SUBTITLE_BACKGROUNDS = {
  dark: "rgba(0, 0, 0, 0.78)",
  black: "rgba(0, 0, 0, 0.95)",
  navy: "rgba(15, 23, 42, 0.85)",
  none: "transparent",
};
export const TRANSCODE_SEEK_DEBOUNCE_MS = 300;
export const TRANSCODE_STALL_RECOVERY_MS = 20000;
export const MAX_TRANSCODE_STALL_RETRIES = 3;
export const TRANSCODE_EXTENSIONS = new Set([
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

export function parseSubtitleTimestamp(rawTs) {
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

export function decodeSubtitleBuffer(buffer) {
  if (typeof TextDecoder === "undefined") {
    return "";
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

export function parseSrtOrVttCues(rawText) {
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

export class VideoPlayerController {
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
    this.streamSwitchSeq = 0;
    this.autoplayRemaining = AUTOPLAY_COUNTDOWN_SECONDS;
    this.clientCapabilities = null;
    this.currentProbeInfo = null;
    this.currentStrategy = null;
    this.selectedPlaybackMode = "auto";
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

    dom.playbackModeSelect?.addEventListener("change", () => {
      const chosen = dom.playbackModeSelect.value || "auto";
      this.switchPlaybackMode(chosen);
    });

    dom.playbackInfoBtn?.addEventListener("click", () => {
      dom.playbackInfoPanel?.classList.toggle("hidden");
    });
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

  buildVideoStreamUrl(video, sessionToken, useTranscodeImmediately, initialStartOffset, mode = "auto") {
    const streamParams = {
      path: video.relativePath,
      sessionToken,
    };
    if (useTranscodeImmediately) {
      streamParams.transcode = "1";
      if (mode && mode !== "auto" && mode !== "direct") {
        streamParams.mode = mode;
      }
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

  clearVideoElementSource() {
    const videoEl = this.dom.videoElement;
    if (!videoEl) {
      return;
    }
    videoEl.pause();
    videoEl.removeAttribute("src");
    if (typeof videoEl.load === "function") {
      videoEl.load();
    }
  }

  async openVideoByIndex(index) {
    const { state } = this;
    const videos = state.videos || [];
    if (index < 0 || index >= videos.length) {
      return;
    }

    const switchSeq = ++this.streamSwitchSeq;
    this.cancelAutoplayCountdown();
    this.cancelPendingSeek();
    this.clearVideoElementSource();
    this.pendingDirectResume = false;
    this.setLoadingSpinner(true);
    this.applySubtitleScale(state.prefs?.subtitleScale ?? 1.0);

    const video = videos[index];
    this.resetPlayerUiForVideo(video, index, videos.length);
    this.currentProbeInfo = null;
    this.selectedPlaybackMode = "auto";
    if (this.dom.playbackModeSelect) {
      this.dom.playbackModeSelect.value = "auto";
    }
    if (!this.clientCapabilities) {
      this.clientCapabilities = detectClientCapabilities(this.dom.videoElement);
    }

    const useTranscodeImmediately =
      Boolean(state.capabilities?.ffmpegEnabled) &&
      requiresImmediateTranscode(video.name);
    state.isTranscodedStream = useTranscodeImmediately;
    this.refreshPlaybackStrategyUi(video, null, useTranscodeImmediately ? "full" : "direct");

    let savedProgress = getVideoProgress(state, video);
    if (Number(savedProgress?.duration) > 0) {
      this.applyTotalDuration(Number(savedProgress.duration));
    } else if (state.capabilities?.ffmpegEnabled) {
      this.probeVideoDuration(video);
    }

    const streamMode = useTranscodeImmediately ? "transcode" : "direct";
    const sessionResp = await this.sessionManager.startSession(video, streamMode);
    if (switchSeq !== this.streamSwitchSeq) {
      return;
    }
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
        this.state.currentVideo.relativePath === video.relativePath
      ) {
        this.currentProbeInfo = info || null;
        if (Number(info?.duration) > 0) {
          this.applyTotalDuration(Number(info.duration));
        }
        this.refreshPlaybackStrategyUi(video, info, this.selectedPlaybackMode);
      }
    } catch {
      // Fallback to loadedmetadata duration
    }
  }

  refreshPlaybackStrategyUi(video, probeInfo, userMode = "auto") {
    const { dom, state } = this;
    const extMatch = /(\.[^.]+)$/.exec(String(video?.name || ""));
    const extension = extMatch ? extMatch[1].toLowerCase() : "";
    const strategy = selectPlaybackStrategy({
      probeInfo,
      capabilities: this.clientCapabilities || detectClientCapabilities(dom.videoElement),
      adminPolicies: state.playbackPolicies || null,
      userMode,
      ffmpegEnabled: Boolean(state.capabilities?.ffmpegEnabled),
      extension,
    });
    this.currentStrategy = strategy;

    if (dom.playbackModeSelect && Array.isArray(strategy.availableModes)) {
      const availabilityMap = new Map(
        strategy.availableModes.map((m) => [m.mode, m])
      );
      for (const opt of Array.from(dom.playbackModeSelect.options || [])) {
        if (opt.value === "auto") {
          opt.hidden = false;
          opt.disabled = false;
          continue;
        }
        const meta = availabilityMap.get(opt.value);
        const visible = Boolean(meta?.allowed && meta?.compatible);
        opt.hidden = !visible;
        opt.disabled = !visible;
      }
    }

    this.renderPlaybackInfoPanel(video, probeInfo, strategy);
  }

  formatProcessingLabel(strategy) {
    if (strategy.processingLocation === "client") {
      return t("Client-side");
    }
    if (strategy.processingLocation === "server") {
      return strategy.isHardware
        ? t("Server-side (Hardware)")
        : t("Server-side (Software)");
    }
    return t("Direct Play");
  }

  renderPlaybackInfoPanel(video, probeInfo, strategy) {
    const panel = this.dom.playbackInfoPanel;
    if (!panel) {
      return;
    }
    const vStream = Array.isArray(probeInfo?.videoStreams) ? probeInfo.videoStreams[0] : null;
    const aStream = Array.isArray(probeInfo?.audioStreams) ? probeInfo.audioStreams[0] : null;
    const container = probeInfo?.container || (video?.extension || "").replace(/^\./, "").toUpperCase() || "-";
    const origVideo = probeInfo?.videoCodec || "-";
    const origAudio = probeInfo?.audioCodec || "-";
    const resolution =
      vStream?.width && vStream?.height ? `${vStream.width} × ${vStream.height}` : "-";
    const audioTrackLabel = aStream
      ? [aStream.language, aStream.title, aStream.codec].filter(Boolean).join(" / ")
      : origAudio;
    const processingLabel = this.formatProcessingLabel(strategy);

    const rows = [
      [t("Container"), container],
      [t("Video"), `${origVideo} → ${strategy.outputVideoCodec}`],
      [t("Audio"), `${origAudio} → ${strategy.outputAudioCodec}`],
      [t("Resolution"), resolution],
      [t("Audio track"), audioTrackLabel],
      [t("Playback mode"), strategy.mode],
      [t("Processing"), processingLabel],
    ];

    panel.innerHTML = "";
    for (const [label, value] of rows) {
      const item = document.createElement("div");
      item.className = "ncvp-playback-info-item";
      const strong = document.createElement("strong");
      strong.textContent = `${label}:`;
      item.appendChild(strong);
      item.appendChild(document.createTextNode(` ${value}`));
      panel.appendChild(item);
    }
  }

  async switchPlaybackMode(newMode) {
    const video = this.state.currentVideo;
    if (!video) {
      return;
    }
    this.selectedPlaybackMode = newMode || "auto";
    const curTime =
      (Number(this.dom.videoElement?.currentTime) || 0) +
      (this.state.transcodeBaseOffset || 0);
    this.refreshPlaybackStrategyUi(video, this.currentProbeInfo, this.selectedPlaybackMode);
    const chosenMode = this.currentStrategy?.mode || "direct";

    if (chosenMode === "direct") {
      this.state.isTranscodedStream = false;
      this.state.transcodeBaseOffset = 0;
      const sessionResp = await this.sessionManager.startSession(video, "direct");
      const url = this.buildVideoStreamUrl(video, sessionResp.sessionToken, false, 0, "direct");
      await this.startPlaybackWithPrefs(video, url, curTime);
      return;
    }

    await this.switchToTranscodedStream(video, curTime, chosenMode);
  }

  async switchToTranscodedStream(video, startOffsetSeconds = 0, mode = "auto") {
    const { dom, state } = this;
    const switchSeq = ++this.streamSwitchSeq;
    this.cancelStallRecovery();
    this.transcodedStreamStarted = false;
    this.clearVideoElementSource();
    state.isTranscodedStream = true;
    state.transcodeBaseOffset = Math.max(0, Math.floor(Number(startOffsetSeconds) || 0));
    dom.playerErrorBanner?.classList.add("hidden");

    if (state.totalDuration <= 0 && state.capabilities?.ffmpegEnabled) {
      this.probeVideoDuration(video);
    }

    const sessionResp = await this.sessionManager.startSession(video, "transcode");
    if (switchSeq !== this.streamSwitchSeq) {
      return;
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
        ...(mode && mode !== "auto" && mode !== "direct" ? { mode } : {}),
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
    this.streamSwitchSeq += 1;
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

    this.clearVideoElementSource();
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
