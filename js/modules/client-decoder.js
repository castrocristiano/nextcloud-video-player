const CLIENT_DECODABLE_AUDIO = new Set(["ac3", "eac3", "dts"]);

const WEBCODECS_AUDIO_MAP = {
  ac3: "ac-3",
  eac3: "ec-3",
};

export function isClientAudioDecodeSupported(codec) {
  if (!codec || typeof codec !== "string") {
    return false;
  }
  const normalized = codec.toLowerCase().trim();
  if (!CLIENT_DECODABLE_AUDIO.has(normalized)) {
    return false;
  }
  const hasAudioContext =
    typeof window !== "undefined" &&
    (typeof window.AudioContext === "function" || typeof window.webkitAudioContext === "function");
  if (!hasAudioContext) {
    return false;
  }
  if (typeof AudioDecoder !== "undefined" && typeof AudioDecoder.isConfigSupported === "function") {
    return Boolean(WEBCODECS_AUDIO_MAP[normalized]);
  }
  return false;
}

export async function createClientAudioDecoderSession({ codec, sampleRate = 48000, numberOfChannels = 2, onError = null }) {
  const mapped = WEBCODECS_AUDIO_MAP[String(codec || "").toLowerCase().trim()];
  if (!mapped || typeof AudioDecoder === "undefined") {
    if (typeof onError === "function") {
      onError(new Error("WebCodecs AudioDecoder unavailable for codec"));
    }
    return null;
  }

  try {
    const support = await AudioDecoder.isConfigSupported({
      codec: mapped,
      sampleRate,
      numberOfChannels,
    });
    if (!support?.supported) {
      if (typeof onError === "function") {
        onError(new Error("Codec not supported by AudioDecoder"));
      }
      return null;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const audioCtx = new AudioCtx({ sampleRate });
    const decoder = new AudioDecoder({
      output: (audioData) => {
        try {
          if (typeof audioData.close === "function") {
            audioData.close();
          }
        } catch {
          // Ignore close errors
        }
      },
      error: (err) => {
        if (typeof onError === "function") {
          onError(err);
        }
      },
    });
    decoder.configure({ codec: mapped, sampleRate, numberOfChannels });

    return {
      decodeChunk(encodedChunk) {
        if (decoder.state === "configured") {
          decoder.decode(encodedChunk);
        }
      },
      async close() {
        try {
          if (decoder.state !== "closed") {
            decoder.close();
          }
        } catch {
          // Ignore close errors
        }
        try {
          if (audioCtx.state !== "closed") {
            await audioCtx.close();
          }
        } catch {
          // Ignore close errors
        }
      },
    };
  } catch (err) {
    if (typeof onError === "function") {
      onError(err);
    }
    return null;
  }
}
