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
}
