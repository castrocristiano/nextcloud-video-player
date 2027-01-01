const CONTAINER_MIME_CANDIDATES = {
  mp4: ['video/mp4; codecs="avc1.42E01E, mp4a.40.2"', "video/mp4"],
  webm: ['video/webm; codecs="vp9, opus"', "video/webm"],
  mkv: ['video/x-matroska; codecs="avc1.42E01E, mp4a.40.2"', "video/x-matroska"],
  ogg: ['video/ogg; codecs="theora, vorbis"', "video/ogg"],
};

const VIDEO_CODEC_MIMES = {
  h264: ['video/mp4; codecs="avc1.42E01E"', 'video/mp4; codecs="avc1.640028"'],
  hevc: ['video/mp4; codecs="hvc1.1.6.L93.B0"', 'video/mp4; codecs="hev1.1.6.L93.B0"'],
  vp8: ['video/webm; codecs="vp8"'],
  vp9: ['video/webm; codecs="vp9"', 'video/mp4; codecs="vp09.00.10.08"'],
  av1: ['video/mp4; codecs="av01.0.04M.08"', 'video/webm; codecs="av01.0.04M.08"'],
};

const AUDIO_CODEC_MIMES = {
  aac: ['audio/mp4; codecs="mp4a.40.2"', 'video/mp4; codecs="mp4a.40.2"'],
  mp3: ["audio/mpeg", 'video/mp4; codecs="mp3"'],
  opus: ['audio/webm; codecs="opus"', 'audio/ogg; codecs="opus"'],
  vorbis: ['audio/webm; codecs="vorbis"', 'audio/ogg; codecs="vorbis"'],
  flac: ['audio/flac', 'video/mp4; codecs="fLaC"'],
  ac3: ['audio/mp4; codecs="ac-3"'],
  eac3: ['audio/mp4; codecs="ec-3"'],
};

function canPlayAny(videoEl, mimes) {
  if (!videoEl || typeof videoEl.canPlayType !== "function") {
    return false;
  }
  return mimes.some((mime) => {
    try {
      const res = videoEl.canPlayType(mime);
      return res === "probably" || res === "maybe";
    } catch {
      return false;
    }
  });
}

function isMseSupported(mimes) {
  if (typeof MediaSource === "undefined" || typeof MediaSource.isTypeSupported !== "function") {
    return false;
  }
  return mimes.some((mime) => {
    try {
      return MediaSource.isTypeSupported(mime);
    } catch {
      return false;
    }
  });
}

export function detectClientCapabilities(videoEl = null) {
  const probeEl =
    videoEl ||
    (typeof document !== "undefined" && typeof document.createElement === "function"
      ? document.createElement("video")
      : null);

  const containers = {};
  for (const [name, mimes] of Object.entries(CONTAINER_MIME_CANDIDATES)) {
    containers[name] = canPlayAny(probeEl, mimes);
  }

  const videoCodecs = {};
  for (const [codec, mimes] of Object.entries(VIDEO_CODEC_MIMES)) {
    videoCodecs[codec] = canPlayAny(probeEl, mimes) || isMseSupported(mimes);
  }

  const audioCodecs = {};
  for (const [codec, mimes] of Object.entries(AUDIO_CODEC_MIMES)) {
    audioCodecs[codec] = canPlayAny(probeEl, mimes) || isMseSupported(mimes);
  }

  return {
    containers,
    videoCodecs,
    audioCodecs,
    hasMediaCapabilities:
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaCapabilities && typeof navigator.mediaCapabilities.decodingInfo === "function"),
    hasMse: typeof MediaSource !== "undefined" && typeof MediaSource.isTypeSupported === "function",
    hasWebCodecs: typeof AudioDecoder !== "undefined",
  };
}

export async function probeMediaCapabilitiesDecoding(videoMime, audioMime = null) {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaCapabilities ||
    typeof navigator.mediaCapabilities.decodingInfo !== "function"
  ) {
    return null;
  }
  try {
    const config = {
      type: "file",
      video: videoMime
        ? { contentType: videoMime, width: 1920, height: 1080, bitrate: 4000000, framerate: 30 }
        : undefined,
      audio: audioMime
        ? { contentType: audioMime, channels: "2", bitrate: 128000, samplerate: 48000 }
        : undefined,
    };
    return await navigator.mediaCapabilities.decodingInfo(config);
  } catch {
    return null;
  }
}
