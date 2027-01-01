import { isClientAudioDecodeSupported } from "./client-decoder.js";

export const PLAYBACK_MODE_ORDER = [
  "direct",
  "remux",
  "client_decode",
  "audio_only",
  "video_only",
  "full",
];

const FMP4_VIDEO_CODECS = new Set(["h264", "hevc", "av1", "vp9"]);
const FMP4_AUDIO_CODECS = new Set(["aac", "mp3", "opus", "flac"]);
const NATIVE_WEB_EXTENSIONS = new Set([".mp4", ".m4v", ".mov", ".webm", ".ogv", ".ogg"]);

export function normalizeAdminPolicies(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    playbackAutoEnabled: src.playbackAutoEnabled !== false,
    playbackAllowDirect: src.playbackAllowDirect !== false,
    playbackAllowRemux: src.playbackAllowRemux !== false,
    playbackAllowClientDecode: Boolean(src.playbackAllowClientDecode),
    playbackAllowAudioOnly: src.playbackAllowAudioOnly !== false,
    playbackAllowVideoOnly: src.playbackAllowVideoOnly !== false,
    playbackAllowFull: src.playbackAllowFull !== false,
    hwAccelMode: typeof src.hwAccelMode === "string" ? src.hwAccelMode : "none",
  };
}

function isPolicyAllowed(mode, policies) {
  switch (mode) {
    case "auto":
      return policies.playbackAutoEnabled;
    case "direct":
      return policies.playbackAllowDirect;
    case "remux":
      return policies.playbackAllowRemux;
    case "client_decode":
      return policies.playbackAllowClientDecode;
    case "audio_only":
      return policies.playbackAllowAudioOnly;
    case "video_only":
      return policies.playbackAllowVideoOnly;
    case "full":
      return policies.playbackAllowFull;
    default:
      return false;
  }
}

function normalizeCodec(codec) {
  if (!codec || typeof codec !== "string") {
    return null;
  }
  const c = codec.toLowerCase().trim();
  if (c === "avc1" || c === "h.264") return "h264";
  if (c === "h265" || c === "hev1" || c === "hvc1") return "hevc";
  if (c === "mp4a") return "aac";
  return c;
}

function normalizeContainer(probeInfo, extension = "") {
  const fmt = String(probeInfo?.container || "").toLowerCase();
  if (fmt.includes("matroska")) return "mkv";
  if (fmt.includes("mp4") || fmt.includes("mov")) return "mp4";
  if (fmt.includes("webm")) return "webm";
  if (fmt.includes("ogg")) return "ogg";
  const ext = String(extension || "").toLowerCase();
  if (ext === ".mp4" || ext === ".m4v" || ext === ".mov") return "mp4";
  if (ext === ".webm") return "webm";
  if (ext === ".mkv") return "mkv";
  if (ext === ".ogg" || ext === ".ogv") return "ogg";
  return ext.replace(/^\./, "") || "unknown";
}

function isCodecSupportedByClient(codec, map) {
  if (!codec) {
    return false;
  }
  return Boolean(map?.[codec]);
}

export function evaluatePlaybackModes({
  probeInfo = null,
  capabilities = null,
  adminPolicies = null,
  ffmpegEnabled = false,
  extension = "",
}) {
  const policies = normalizeAdminPolicies(adminPolicies);
  const videoCodec = normalizeCodec(probeInfo?.videoCodec);
  const audioCodec = normalizeCodec(probeInfo?.audioCodec);
  const container = normalizeContainer(probeInfo, extension);
  const ext = String(extension || "").toLowerCase();

  const containerOk =
    Boolean(capabilities?.containers?.[container]) || NATIVE_WEB_EXTENSIONS.has(ext);
  const videoOk = videoCodec ? isCodecSupportedByClient(videoCodec, capabilities?.videoCodecs) : NATIVE_WEB_EXTENSIONS.has(ext);
  const audioOk = !audioCodec || isCodecSupportedByClient(audioCodec, capabilities?.audioCodecs);

  const canFmp4VideoCopy = Boolean(videoCodec && FMP4_VIDEO_CODECS.has(videoCodec) && videoOk);
  const canFmp4AudioCopy = !audioCodec || Boolean(FMP4_AUDIO_CODECS.has(audioCodec) && audioOk);
  const canClientDecodeAudio = Boolean(audioCodec && !audioOk && isClientAudioDecodeSupported(audioCodec));

  return {
    direct: {
      mode: "direct",
      allowed: isPolicyAllowed("direct", policies),
      compatible: containerOk && videoOk && audioOk,
    },
    remux: {
      mode: "remux",
      allowed: isPolicyAllowed("remux", policies) && ffmpegEnabled,
      compatible: ffmpegEnabled && canFmp4VideoCopy && canFmp4AudioCopy,
    },
    client_decode: {
      mode: "client_decode",
      allowed: isPolicyAllowed("client_decode", policies),
      compatible: videoOk && canClientDecodeAudio,
    },
    audio_only: {
      mode: "audio_only",
      allowed: isPolicyAllowed("audio_only", policies) && ffmpegEnabled,
      compatible: ffmpegEnabled && canFmp4VideoCopy,
    },
    video_only: {
      mode: "video_only",
      allowed: isPolicyAllowed("video_only", policies) && ffmpegEnabled,
      compatible: ffmpegEnabled && canFmp4AudioCopy,
    },
    full: {
      mode: "full",
      allowed: isPolicyAllowed("full", policies) && ffmpegEnabled,
      compatible: ffmpegEnabled,
    },
  };
}

function pickSelectedMode(matrix, userMode) {
  if (userMode && userMode !== "auto" && matrix[userMode]?.allowed && matrix[userMode]?.compatible) {
    return userMode;
  }
  for (const candidate of PLAYBACK_MODE_ORDER) {
    if (matrix[candidate]?.allowed && matrix[candidate]?.compatible) {
      return candidate;
    }
  }
  return matrix.direct.allowed ? "direct" : "full";
}

function resolveProcessingLocation(selectedMode, transcode) {
  if (selectedMode === "client_decode") {
    return "client";
  }
  return transcode ? "server" : "direct";
}

export function selectPlaybackStrategy({
  probeInfo = null,
  capabilities = null,
  adminPolicies = null,
  userMode = "auto",
  ffmpegEnabled = false,
  extension = "",
}) {
  const policies = normalizeAdminPolicies(adminPolicies);
  const matrix = evaluatePlaybackModes({
    probeInfo,
    capabilities,
    adminPolicies: policies,
    ffmpegEnabled,
    extension,
  });

  const selectedMode = pickSelectedMode(matrix, userMode);
  const videoCodec = normalizeCodec(probeInfo?.videoCodec) || "unknown";
  const audioCodec = normalizeCodec(probeInfo?.audioCodec) || "none";
  const transcode = ["remux", "audio_only", "video_only", "full"].includes(selectedMode);
  const outputVideoCodec =
    selectedMode === "video_only" || selectedMode === "full" ? "h264" : videoCodec;
  const outputAudioCodec =
    selectedMode === "audio_only" || selectedMode === "full" ? "aac" : audioCodec;

  return {
    mode: selectedMode,
    transcode,
    outputVideoCodec,
    outputAudioCodec,
    processingLocation: resolveProcessingLocation(selectedMode, transcode),
    isHardware:
      (selectedMode === "video_only" || selectedMode === "full") &&
      policies.hwAccelMode !== "none",
    availableModes: Object.values(matrix),
  };
}
