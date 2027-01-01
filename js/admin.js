(function () {
  "use strict";

  const APP_ID = "folder_video_player";

  function interpolate(template, vars) {
    if (!vars || typeof vars !== "object") {
      return template;
    }
    return String(template).replace(/\{(\w+)\}/g, (match, key) =>
      Object.hasOwn(vars, key) ? String(vars[key]) : match
    );
  }

  function t(text, vars) {
    if (typeof window !== "undefined") {
      if (typeof window.t === "function") {
        const res = window.t(APP_ID, text, vars);
        if (typeof res === "string" && res.length > 0) {
          return interpolate(res, vars);
        }
      }
      if (window.OC?.L10N && typeof window.OC.L10N.translate === "function") {
        const res = window.OC.L10N.translate(APP_ID, text, vars);
        if (typeof res === "string" && res.length > 0) {
          return interpolate(res, vars);
        }
      }
    }
    return interpolate(text, vars);
  }

  function buildAppUrl(path) {
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    if (typeof window !== "undefined" && typeof window.OC?.generateUrl === "function") {
      return window.OC.generateUrl(`/apps/${APP_ID}${cleanPath}`);
    }
    return `/index.php/apps/${APP_ID}${cleanPath}`;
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

  function parseGlobalFoldersTextarea(rawText) {
    return String(rawText || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split("|");
        return {
          path: parts[0].trim(),
          label: parts.slice(1).join("|").trim(),
        };
      });
  }

  function bootAdminSettings() {
    const form = document.getElementById("ncvpAdminForm");
    if (!form) {
      return;
    }

    const foldersInput = document.getElementById("ncvpGlobalFoldersInput");
    const ffmpegCheckbox = document.getElementById("ncvpFfmpegEnabled");
    const ffmpegPathInput = document.getElementById("ncvpFfmpegPath");
    const ffprobePathInput = document.getElementById("ncvpFfprobePath");
    const ffmpegThreadsInput = document.getElementById("ncvpFfmpegThreads");
    const maxConcurrentTranscodesInput = document.getElementById("ncvpMaxConcurrentTranscodes");
    const transcodeCacheMaxMbInput = document.getElementById("ncvpTranscodeCacheMaxMb");
    const ffmpegLowPriorityCheckbox = document.getElementById("ncvpFfmpegLowPriority");
    const sessionTtlInput = document.getElementById("ncvpSessionTtl");
    const maxConcurrentInput = document.getElementById("ncvpMaxConcurrent");
    const playbackAutoCheckbox = document.getElementById("ncvpPlaybackAutoEnabled");
    const playbackDirectCheckbox = document.getElementById("ncvpPlaybackAllowDirect");
    const playbackRemuxCheckbox = document.getElementById("ncvpPlaybackAllowRemux");
    const playbackClientDecodeCheckbox = document.getElementById("ncvpPlaybackAllowClientDecode");
    const playbackAudioOnlyCheckbox = document.getElementById("ncvpPlaybackAllowAudioOnly");
    const playbackVideoOnlyCheckbox = document.getElementById("ncvpPlaybackAllowVideoOnly");
    const playbackFullCheckbox = document.getElementById("ncvpPlaybackAllowFull");
    const hwAccelModeSelect = document.getElementById("ncvpHwAccelMode");
    const statusEl = document.getElementById("ncvpAdminStatus");

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (statusEl) {
        statusEl.textContent = t("Saving...");
      }

      try {
        const globalFolders = parseGlobalFoldersTextarea(foldersInput?.value);
        const token = getRequestToken();
        const resp = await fetch(buildAppUrl("/api/v1/admin/settings"), {
          method: "PUT",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            ...(token ? { requesttoken: token } : {}),
          },
          credentials: "same-origin",
          body: JSON.stringify({
            globalFolders,
            ffmpegEnabled: Boolean(ffmpegCheckbox?.checked),
            ffmpegPath: ffmpegPathInput?.value || "ffmpeg",
            ffprobePath: ffprobePathInput?.value || "ffprobe",
            ffmpegThreads: Number(ffmpegThreadsInput?.value ?? 2),
            maxConcurrentTranscodes: Number(maxConcurrentTranscodesInput?.value ?? 2),
            transcodeCacheMaxMb: Number(transcodeCacheMaxMbInput?.value ?? 512),
            ffmpegLowPriority: Boolean(ffmpegLowPriorityCheckbox?.checked ?? true),
            sessionTtlSeconds: Number(sessionTtlInput?.value) || 180,
            maxConcurrentSessions: Number(maxConcurrentInput?.value) || 0,
            playbackAutoEnabled: Boolean(playbackAutoCheckbox?.checked ?? true),
            playbackAllowDirect: Boolean(playbackDirectCheckbox?.checked ?? true),
            playbackAllowRemux: Boolean(playbackRemuxCheckbox?.checked ?? true),
            playbackAllowClientDecode: Boolean(playbackClientDecodeCheckbox?.checked ?? false),
            playbackAllowAudioOnly: Boolean(playbackAudioOnlyCheckbox?.checked ?? true),
            playbackAllowVideoOnly: Boolean(playbackVideoOnlyCheckbox?.checked ?? true),
            playbackAllowFull: Boolean(playbackFullCheckbox?.checked ?? true),
            hwAccelMode: hwAccelModeSelect?.value || "none",
          }),
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok) {
          throw new Error(data?.error?.message || `HTTP Error ${resp.status}`);
        }
        if (statusEl) {
          statusEl.textContent = t("Settings saved successfully.");
        }
      } catch (err) {
        if (statusEl) {
          statusEl.textContent = err.message || t("Failed to save settings.");
        }
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootAdminSettings);
  } else {
    bootAdminSettings();
  }
})();
