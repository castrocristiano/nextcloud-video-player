import { describe, it, expect, vi, afterEach } from "vitest";
import { detectClientCapabilities } from "../../js/modules/capabilities.js";
import { selectPlaybackStrategy } from "../../js/modules/strategy.js";
import {
  isClientAudioDecodeSupported,
  createClientAudioDecoderSession,
} from "../../js/modules/client-decoder.js";
import { VideoPlayerController } from "../../js/modules/player.js";

describe("client capabilities, playback strategy, and client decoder", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("detects capabilities using HTMLMediaElement.canPlayType with safe fallback", () => {
    const fakeVideo = {
      canPlayType: (mime) => {
        if (mime.startsWith("video/mp4") || mime.startsWith("audio/mp4")) {
          if (mime.includes("ac-3") || mime.includes("ec-3")) {
            return "";
          }
          return "probably";
        }
        return "";
      },
    };

    const caps = detectClientCapabilities(fakeVideo);
    expect(caps.containers.mp4).toBe(true);
    expect(caps.containers.mkv).toBe(false);
    expect(caps.videoCodecs.h264).toBe(true);
    expect(caps.audioCodecs.aac).toBe(true);
    expect(caps.audioCodecs.ac3).toBe(false);
  });

  it("selects Remux for MKV with H.264 + AAC, Audio-only for MKV + DTS, and Video-only for AVI + mpeg4 + mp3", () => {
    const caps = {
      containers: { mp4: true, webm: true, mkv: false, ogg: false },
      videoCodecs: { h264: true, hevc: false, vp8: true, vp9: true, av1: false },
      audioCodecs: { aac: true, mp3: true, opus: true, vorbis: true, flac: false, ac3: false, eac3: false },
    };

    const mkvAac = selectPlaybackStrategy({
      probeInfo: { container: "matroska,webm", videoCodec: "h264", audioCodec: "aac" },
      capabilities: caps,
      ffmpegEnabled: true,
      extension: ".mkv",
    });
    expect(mkvAac.mode).toBe("remux");
    expect(mkvAac.transcode).toBe(true);
    expect(mkvAac.outputVideoCodec).toBe("h264");
    expect(mkvAac.outputAudioCodec).toBe("aac");

    const mkvDts = selectPlaybackStrategy({
      probeInfo: { container: "matroska,webm", videoCodec: "h264", audioCodec: "dts" },
      capabilities: caps,
      ffmpegEnabled: true,
      extension: ".mkv",
    });
    expect(mkvDts.mode).toBe("audio_only");
    expect(mkvDts.outputVideoCodec).toBe("h264");
    expect(mkvDts.outputAudioCodec).toBe("aac");

    const aviMpeg4Mp3 = selectPlaybackStrategy({
      probeInfo: { container: "avi", videoCodec: "mpeg4", audioCodec: "mp3" },
      capabilities: caps,
      ffmpegEnabled: true,
      extension: ".avi",
    });
    expect(aviMpeg4Mp3.mode).toBe("video_only");
    expect(aviMpeg4Mp3.outputVideoCodec).toBe("h264");
    expect(aviMpeg4Mp3.outputAudioCodec).toBe("mp3");

    const mp4Direct = selectPlaybackStrategy({
      probeInfo: { container: "mov,mp4", videoCodec: "h264", audioCodec: "aac" },
      capabilities: caps,
      ffmpegEnabled: true,
      extension: ".mp4",
    });
    expect(mp4Direct.mode).toBe("direct");
    expect(mp4Direct.transcode).toBe(false);
    expect(mp4Direct.processingLocation).toBe("direct");
  });

  it("respects admin policy restrictions and manual user mode selection", () => {
    const caps = {
      containers: { mp4: true, mkv: false },
      videoCodecs: { h264: true },
      audioCodecs: { aac: true },
    };

    const restricted = selectPlaybackStrategy({
      probeInfo: { container: "matroska,webm", videoCodec: "h264", audioCodec: "aac" },
      capabilities: caps,
      adminPolicies: { playbackAllowRemux: false, playbackAllowAudioOnly: true },
      ffmpegEnabled: true,
      extension: ".mkv",
    });
    expect(restricted.mode).toBe("audio_only");

    const manualFull = selectPlaybackStrategy({
      probeInfo: { container: "matroska,webm", videoCodec: "h264", audioCodec: "aac" },
      capabilities: caps,
      adminPolicies: { playbackAllowFull: true },
      userMode: "full",
      ffmpegEnabled: true,
      extension: ".mkv",
    });
    expect(manualFull.mode).toBe("full");
  });

  it("handles client-side audio decoder availability and safe fallback", async () => {
    expect(isClientAudioDecodeSupported("ac3")).toBe(false);

    const onError = vi.fn();
    const session = await createClientAudioDecoderSession({ codec: "ac3", onError });
    expect(session).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);

    vi.stubGlobal("AudioContext", function FakeAudioContext() {
      this.state = "running";
      this.close = vi.fn();
    });
    vi.stubGlobal("AudioDecoder", {
      isConfigSupported: vi.fn().mockResolvedValue({ supported: true }),
    });
    expect(isClientAudioDecodeSupported("ac3")).toBe(true);
    expect(isClientAudioDecodeSupported("aac")).toBe(false);
  });

  it("updates playback mode selector and technical info panel in VideoPlayerController", async () => {
    document.body.innerHTML = `
      <select id="playbackModeSelect">
        <option value="auto">Auto</option>
        <option value="direct">Direct</option>
        <option value="remux">Remux</option>
        <option value="audio_only">Audio Only</option>
        <option value="video_only">Video Only</option>
        <option value="full">Full</option>
      </select>
      <button id="playbackInfoBtn" type="button">Info</button>
      <div id="playbackInfoPanel" class="hidden"></div>
      <video id="videoElement"></video>
    `;
    const videoEl = document.getElementById("videoElement");
    videoEl.canPlayType = (mime) => (mime.startsWith("video/mp4") || mime.startsWith("audio/mp4") ? "probably" : "");
    videoEl.play = vi.fn().mockResolvedValue(undefined);
    videoEl.pause = vi.fn();
    videoEl.load = vi.fn();

    const dom = {
      videoElement: videoEl,
      playbackModeSelect: document.getElementById("playbackModeSelect"),
      playbackInfoBtn: document.getElementById("playbackInfoBtn"),
      playbackInfoPanel: document.getElementById("playbackInfoPanel"),
    };
    const state = {
      capabilities: { ffmpegEnabled: true },
      playbackPolicies: {
        playbackAutoEnabled: true,
        playbackAllowDirect: true,
        playbackAllowRemux: true,
        playbackAllowClientDecode: false,
        playbackAllowAudioOnly: true,
        playbackAllowVideoOnly: false,
        playbackAllowFull: true,
      },
      prefs: { playbackRate: 1.0, volume: 1.0, muted: false },
      currentVideo: { rootId: "rk1", relativePath: "/movie.mkv", name: "movie.mkv" },
      transcodeBaseOffset: 0,
      isTranscodedStream: true,
    };
    const sessionManager = {
      startSession: vi.fn().mockResolvedValue({ sessionToken: "tok1" }),
      startHeartbeatLoop: vi.fn(),
      sendHeartbeat: vi.fn().mockResolvedValue({}),
    };

    const player = new VideoPlayerController(dom, state, sessionManager);
    player.bindEvents();

    const probeInfo = {
      container: "matroska,webm",
      videoCodec: "h264",
      audioCodec: "dts",
      videoStreams: [{ width: 1920, height: 1080 }],
      audioStreams: [{ codec: "dts", language: "eng", title: "English" }],
    };
    player.refreshPlaybackStrategyUi(state.currentVideo, probeInfo, "auto");

    const videoOnlyOpt = Array.from(dom.playbackModeSelect.options).find((o) => o.value === "video_only");
    expect(videoOnlyOpt.disabled).toBe(true);
    expect(dom.playbackInfoPanel.textContent).toContain("1920 × 1080");
    expect(dom.playbackInfoPanel.textContent).toContain("audio_only");

    dom.playbackInfoBtn.click();
    expect(dom.playbackInfoPanel.classList.contains("hidden")).toBe(false);

    await player.switchPlaybackMode("full");
    expect(sessionManager.startSession).toHaveBeenCalledWith(state.currentVideo, "transcode");
    expect(videoEl.src).toContain("mode=full");
  });
});
