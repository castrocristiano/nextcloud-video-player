<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Service;

use OCA\FolderVideoPlayer\AppInfo\Application;
use OCP\ICacheFactory;
use OCP\IConfig;

/**
 * Manages FFmpeg CPU/I/O resource limits, process priority wrapping, and distributed concurrency slots.
 */
class TranscodeResourceService
{
    private const TRANSCODE_SLOT_TTL = 300;
    public const HW_ACCEL_MODES = ['none', 'auto', 'qsv', 'vaapi', 'nvenc', 'amf'];

    /** @var array<string, array{key: string, default: string}> */
    private const PLAYBACK_POLICY_FLAGS = [
        'playbackAutoEnabled' => ['key' => 'playback_auto_enabled', 'default' => '1'],
        'playbackAllowDirect' => ['key' => 'playback_allow_direct', 'default' => '1'],
        'playbackAllowRemux' => ['key' => 'playback_allow_remux', 'default' => '1'],
        'playbackAllowClientDecode' => ['key' => 'playback_allow_client_decode', 'default' => '0'],
        'playbackAllowAudioOnly' => ['key' => 'playback_allow_audio_only', 'default' => '1'],
        'playbackAllowVideoOnly' => ['key' => 'playback_allow_video_only', 'default' => '1'],
        'playbackAllowFull' => ['key' => 'playback_allow_full', 'default' => '1'],
    ];

    /** @var array<string, string> */
    private const MODE_TO_POLICY_KEY = [
        'auto' => 'playbackAutoEnabled',
        'direct' => 'playbackAllowDirect',
        'remux' => 'playbackAllowRemux',
        'client_decode' => 'playbackAllowClientDecode',
        'audio_only' => 'playbackAllowAudioOnly',
        'video_only' => 'playbackAllowVideoOnly',
        'full' => 'playbackAllowFull',
    ];

    public function __construct(
        private IConfig $config,
        private ?ICacheFactory $cacheFactory = null
    ) {
    }

    public function getFfmpegThreads(): int
    {
        $val = (int) $this->config->getAppValue(Application::APP_ID, 'ffmpeg_threads', '2');
        return max(0, min(16, $val));
    }

    public function getMaxConcurrentTranscodes(): int
    {
        $val = (int) $this->config->getAppValue(Application::APP_ID, 'max_concurrent_transcodes', '2');
        return max(0, min(32, $val));
    }

    public function getTranscodeCacheMaxMb(): int
    {
        $val = (int) $this->config->getAppValue(Application::APP_ID, 'transcode_cache_max_mb', '512');
        return max(0, min(10240, $val));
    }

    public function isLowPriorityEnabled(): bool
    {
        return $this->config->getAppValue(Application::APP_ID, 'ffmpeg_low_priority', '1') === '1';
    }

    public function acquireTranscodeSlot(string $slotId): bool
    {
        $limit = $this->getMaxConcurrentTranscodes();
        $acquired = true;
        if ($limit > 0 && $this->cacheFactory !== null && $slotId !== '') {
            try {
                $cache = $this->cacheFactory->createDistributed('ncvp_resource_locks');
                $now = time();
                $slots = $this->pruneExpiredSlots($cache->get('active_transcodes'), $now);
                if (!isset($slots[$slotId]) && count($slots) >= $limit) {
                    $acquired = false;
                } else {
                    $slots[$slotId] = $now + self::TRANSCODE_SLOT_TTL;
                    $cache->set('active_transcodes', $slots, self::TRANSCODE_SLOT_TTL);
                }
            } catch (\Throwable) {
                $acquired = true;
            }
        }
        return $acquired;
    }

    public function releaseTranscodeSlot(string $slotId): void
    {
        if ($this->cacheFactory === null || $slotId === '') {
            return;
        }
        try {
            $cache = $this->cacheFactory->createDistributed('ncvp_resource_locks');
            $slots = $this->pruneExpiredSlots($cache->get('active_transcodes'), time());
            if (isset($slots[$slotId])) {
                unset($slots[$slotId]);
                $cache->set('active_transcodes', $slots, self::TRANSCODE_SLOT_TTL);
            }
        } catch (\Throwable) {
            // Ignore cache errors on cleanup
        }
    }

    /**
     * @param list<string> $cmd
     * @return list<string>
     */
    public function wrapWithLowPriority(array $cmd): array
    {
        if (!$this->isLowPriorityEnabled()) {
            return $cmd;
        }
        $prefix = [];
        $ionice = $this->findExecutable(['/usr/bin/ionice', '/bin/ionice']);
        if ($ionice !== null) {
            array_push($prefix, $ionice, '-c', '3');
        }
        $nice = $this->findExecutable(['/usr/bin/nice', '/bin/nice']);
        if ($nice !== null) {
            array_push($prefix, $nice, '-n', '10');
        }
        return $prefix !== [] ? array_merge($prefix, $cmd) : $cmd;
    }

    /**
     * @param callable(): (?array<string, mixed>) $fallbackProbe
     */
    public function resolveCachedVideoCodec(string $probeKey, callable $fallbackProbe): ?string
    {
        $probeCache = $this->cacheFactory?->createDistributed('folder_video_player_probe');
        $cachedProbe = $probeCache?->get($probeKey);
        if ($probeCache !== null && is_array($cachedProbe) && !array_key_exists('videoCodec', $cachedProbe)) {
            $probed = $fallbackProbe();
            if ($probed !== null) {
                $cachedProbe = $probed;
                $probeCache->set($probeKey, $probed, 86400);
            }
        }
        return (is_array($cachedProbe) && is_string($cachedProbe['videoCodec'] ?? null))
            ? $cachedProbe['videoCodec']
            : null;
    }

    public function finalizeCachedPart(
        string $partMp4,
        string $cachedMp4,
        string $cacheDir,
        int $cacheMaxBytes,
        bool $succeeded
    ): void {
        $isComplete = $succeeded
            && connection_aborted() === 0
            && is_file($partMp4)
            && ((int) @filesize($partMp4)) > 0
            && \OCA\FolderVideoPlayer\Controller\StreamController::hasMediaFragmentAtom($partMp4);
        if ($isComplete) {
            @rename($partMp4, $cachedMp4);
            \OCA\FolderVideoPlayer\Controller\StreamController::pruneTranscodeCache($cacheDir, $cacheMaxBytes);
        } elseif (is_file($partMp4)) {
            @unlink($partMp4);
        }
    }

    /**
     * @param mixed $rawSlots
     * @return array<string, int>
     */
    private function pruneExpiredSlots(mixed $rawSlots, int $now): array
    {
        if (!is_array($rawSlots)) {
            return [];
        }
        $active = [];
        foreach ($rawSlots as $id => $expiresAt) {
            if (is_string($id) && is_int($expiresAt) && $expiresAt > $now) {
                $active[$id] = $expiresAt;
            }
        }
        return $active;
    }

    /**
     * @param list<string> $candidates
     */
    private function findExecutable(array $candidates): ?string
    {
        foreach ($candidates as $path) {
            if (@is_executable($path)) {
                return $path;
            }
        }
        return null;
    }

    /**
     * @return array<string, bool|string>
     */
    public function getPlaybackPolicies(): array
    {
        $policies = [];
        foreach (self::PLAYBACK_POLICY_FLAGS as $prop => $meta) {
            $policies[$prop] = $this->config->getAppValue(Application::APP_ID, $meta['key'], $meta['default']) === '1';
        }
        $policies['hwAccelMode'] = $this->getHwAccelMode();
        return $policies;
    }

    public function getHwAccelMode(): string
    {
        $mode = strtolower(trim($this->config->getAppValue(Application::APP_ID, 'hw_accel_mode', 'none')));
        return in_array($mode, self::HW_ACCEL_MODES, true) ? $mode : 'none';
    }

    public function isPlaybackModeAllowed(string $mode): bool
    {
        $normalized = strtolower(trim($mode));
        if (!isset(self::MODE_TO_POLICY_KEY[$normalized])) {
            return false;
        }
        $policies = $this->getPlaybackPolicies();
        return (bool) ($policies[self::MODE_TO_POLICY_KEY[$normalized]] ?? false);
    }

    /**
     * @param array<string, mixed> $input
     * @return array<string, bool|string>
     */
    public function savePlaybackPolicies(array $input): array
    {
        $saved = [];
        foreach (self::PLAYBACK_POLICY_FLAGS as $prop => $meta) {
            $defaultBool = $meta['default'] === '1';
            $val = array_key_exists($prop, $input)
                ? filter_var($input[$prop], FILTER_VALIDATE_BOOLEAN)
                : $defaultBool;
            $this->config->setAppValue(Application::APP_ID, $meta['key'], $val ? '1' : '0');
            $saved[$prop] = $val;
        }
        $hwRaw = strtolower(trim((string) ($input['hwAccelMode'] ?? 'none')));
        $hwMode = in_array($hwRaw, self::HW_ACCEL_MODES, true) ? $hwRaw : 'none';
        $this->config->setAppValue(Application::APP_ID, 'hw_accel_mode', $hwMode);
        $saved['hwAccelMode'] = $hwMode;
        return $saved;
    }

    /**
     * @return ?array{message: string, status: int}
     */
    public function validateStreamMode(string $mode): ?array
    {
        $allowedModes = ['auto', 'direct', 'remux', 'audio_only', 'video_only', 'full'];
        if (!in_array($mode, $allowedModes, true)) {
            return ['message' => 'Invalid playback mode', 'status' => 400];
        }
        if ($mode !== 'auto' && !$this->isPlaybackModeAllowed($mode)) {
            return ['message' => 'Playback mode is disabled by administrator', 'status' => 403];
        }
        return null;
    }

    public function shouldUseFfmpegForRequest(string $mode, bool $transcodeRequested, bool $ffmpegEnabled): bool
    {
        return $ffmpegEnabled
            && $mode !== 'direct'
            && ($transcodeRequested || $mode !== 'auto');
    }
}
