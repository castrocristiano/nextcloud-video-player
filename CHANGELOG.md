# Changelog

All notable changes to **`folder_video_player`** are documented in this file.

## [Unreleased]

### Added
- Comprehensive `ffprobe` media inspection extracting container format, bitrate, resolution, frame rate, codec profile/level, audio channel configuration, and full lists of `videoStreams`, `audioStreams`, and `subtitleStreams`, with versioned distributed caching (`probe_v2_...`).
- Client-side browser capability detection (`HTMLMediaElement.canPlayType()`, `MediaCapabilities` API, Media Source Extensions, and `WebCodecs`) in `js/modules/capabilities.js`.
- Automatic least-resource playback strategy engine in `js/modules/strategy.js` prioritizing `Direct Play` → `Remux` → `Client-side decoding` → `Audio-only transcoding` → `Video-only transcoding` → `Full transcoding`.
- Selective FFmpeg stream modes (`remux`, `audio_only`, `video_only`, `full`) and `audioStreamIndex` selection in `FfmpegService` and `StreamController`, enforced against administrator policies.
- Optional hardware-accelerated transcoding (`auto`, `qsv`, `vaapi`, `nvenc`, `amf`) with automatic fallback to software `libx264` and Nextcloud warning logging on hardware failure.
- Optional 100% offline client-side audio decoding module (`js/modules/client-decoder.js`) using local `WebCodecs`/`Web Audio API` with automatic server-side fallback.
- Administrator settings for per-strategy playback policies and hardware acceleration mode, exposed securely to the frontend via `PageController` (`data-playback-policies`).
- Manual playback mode selector (`#playbackModeSelect`) and technical playback telemetry panel (`#playbackInfoPanel`) in the integrated video player UI.
- DVD-Video `.vob` support in the catalog, search, and transcoded playback, hiding menu files (`VIDEO_TS.VOB`, `VTS_nn_0.VOB`), with full-stream duration probing through `LoopbackRangeProxy` for containers without duration in their header (`.vob`, `.mpg`) and head/tail block cache reuse by the subsequent transcode.

## [0.1.0] - 2026-11-21

### Added
- Hybrid video folder configuration: global pre-configured folders managed by Nextcloud administrators and personal folders selected by each user via visual folder picker.
- Dedicated relational database tables (`ncvp_folders`, `ncvp_playback_progress`, `ncvp_user_preferences`, `ncvp_playback_sessions`) managed by Nextcloud migrations (PostgreSQL, MariaDB/MySQL, SQLite).
- Playback session lifecycle management with periodic heartbeats, cross-device progress synchronization, configurable concurrent session limits, automatic idle expiration, Nextcloud logout revocation, and non-blocking PHP session release (`OCP\ISession::close()`) during media streaming.
- Strictly read-only hierarchical video catalog with breadcrumbs, case-insensitive library-wide search, sorting, and read-only thumbnails.
- Authenticated HTTP `Range` (`206 Partial Content`) video streaming, optional in-memory FFmpeg transcoding for legacy formats, local subtitles (`.vtt` and in-memory `.srt` to WebVTT conversion), audio track selector, playback speed (`0.5x`–`2.0x`), YouTube-style fullscreen controls, and autoplay next video countdown.
- Native multi-language localization (`OCP\IL10N` and `OC.L10N`) with English (`en`) as default/fallback and full Brazilian Portuguese (`pt_BR`) translation.
