<?php

declare(strict_types=1);

/** @var \OCP\IL10N $l */
/** @var array<string, mixed> $_ */
$globalFolders = isset($_['globalFolders']) && is_array($_['globalFolders']) ? $_['globalFolders'] : [];
$ffmpegEnabled = !empty($_['ffmpegEnabled']);
$ffmpegPath = isset($_['ffmpegPath']) ? (string) $_['ffmpegPath'] : 'ffmpeg';
$ffprobePath = isset($_['ffprobePath']) ? (string) $_['ffprobePath'] : 'ffprobe';
$ffmpegThreads = isset($_['ffmpegThreads']) ? (int) $_['ffmpegThreads'] : 2;
$maxConcurrentTranscodes = isset($_['maxConcurrentTranscodes']) ? (int) $_['maxConcurrentTranscodes'] : 2;
$transcodeCacheMaxMb = isset($_['transcodeCacheMaxMb']) ? (int) $_['transcodeCacheMaxMb'] : 512;
$ffmpegLowPriority = !isset($_['ffmpegLowPriority']) || !empty($_['ffmpegLowPriority']);
$sessionTtl = isset($_['sessionTtlSeconds']) ? (int) $_['sessionTtlSeconds'] : 180;
$maxConcurrent = isset($_['maxConcurrentSessions']) ? (int) $_['maxConcurrentSessions'] : 0;
$playbackAutoEnabled = !isset($_['playbackAutoEnabled']) || !empty($_['playbackAutoEnabled']);
$playbackAllowDirect = !isset($_['playbackAllowDirect']) || !empty($_['playbackAllowDirect']);
$playbackAllowRemux = !isset($_['playbackAllowRemux']) || !empty($_['playbackAllowRemux']);
$playbackAllowClientDecode = !empty($_['playbackAllowClientDecode']);
$playbackAllowAudioOnly = !isset($_['playbackAllowAudioOnly']) || !empty($_['playbackAllowAudioOnly']);
$playbackAllowVideoOnly = !isset($_['playbackAllowVideoOnly']) || !empty($_['playbackAllowVideoOnly']);
$playbackAllowFull = !isset($_['playbackAllowFull']) || !empty($_['playbackAllowFull']);
$hwAccelMode = isset($_['hwAccelMode']) ? (string) $_['hwAccelMode'] : 'none';
?>
<div id="ncvp-admin-settings" class="section ncvp-admin-section">
    <h2><?php p($l->t('Nextcloud Video Player')); ?></h2>
    <p class="settings-hint">
        <?php p($l->t('Configure pre-defined global video folders and playback session policies. Users will only see global folders for which they have native Nextcloud read permissions.')); ?>
    </p>

    <form id="ncvpAdminForm" class="ncvp-admin-form">
        <div class="ncvp-admin-field">
            <label for="ncvpGlobalFoldersInput">
                <strong><?php p($l->t('Pre-configured Global Folders (one path per line, optional label after "%s")', ['|'])); ?></strong>
            </label>
            <p class="ncvp-admin-help">
                <?php p($l->t('Example: %s', ['/Movies | Movies Library'])); ?>
            </p>
            <textarea id="ncvpGlobalFoldersInput" rows="5" class="ncvp-admin-textarea"><?php
                $lines = [];
                foreach ($globalFolders as $folder) {
                    if (is_array($folder) && isset($folder['path'])) {
                        $path = (string) $folder['path'];
                        $label = isset($folder['label']) ? (string) $folder['label'] : basename($path);
                        $lines[] = $path . ' | ' . $label;
                    }
                }
                p(implode("\n", $lines));
            ?></textarea>
        </div>

        <div class="ncvp-admin-field">
            <label class="ncvp-checkbox-label">
                <input type="checkbox" id="ncvpFfmpegEnabled" <?php if ($ffmpegEnabled): ?>checked<?php endif; ?> />
                <span><?php p($l->t('Enable optional in-memory FFmpeg transcoding for legacy video formats')); ?></span>
            </label>
        </div>

        <div class="ncvp-admin-grid">
            <div class="ncvp-admin-field">
                <label for="ncvpFfmpegPath"><?php p($l->t('FFmpeg binary path')); ?></label>
                <input type="text" id="ncvpFfmpegPath" value="<?php p($ffmpegPath); ?>" />
            </div>
            <div class="ncvp-admin-field">
                <label for="ncvpFfprobePath"><?php p($l->t('FFprobe binary path')); ?></label>
                <input type="text" id="ncvpFfprobePath" value="<?php p($ffprobePath); ?>" />
            </div>
        </div>

        <div class="ncvp-admin-grid">
            <div class="ncvp-admin-field">
                <label for="ncvpFfmpegThreads"><?php p($l->t('FFmpeg CPU threads (0 = auto)')); ?></label>
                <input type="number" id="ncvpFfmpegThreads" min="0" max="16" value="<?php p((string) $ffmpegThreads); ?>" />
            </div>
            <div class="ncvp-admin-field">
                <label for="ncvpMaxConcurrentTranscodes"><?php p($l->t('Max concurrent transcodes (0 = unlimited)')); ?></label>
                <input type="number" id="ncvpMaxConcurrentTranscodes" min="0" max="32" value="<?php p((string) $maxConcurrentTranscodes); ?>" />
            </div>
        </div>

        <div class="ncvp-admin-grid">
            <div class="ncvp-admin-field">
                <label for="ncvpTranscodeCacheMaxMb"><?php p($l->t('Transcode temp disk cache limit in MB (0 = disabled)')); ?></label>
                <input type="number" id="ncvpTranscodeCacheMaxMb" min="0" max="10240" value="<?php p((string) $transcodeCacheMaxMb); ?>" />
            </div>
            <div class="ncvp-admin-field">
                <label class="ncvp-checkbox-label">
                    <input type="checkbox" id="ncvpFfmpegLowPriority" <?php if ($ffmpegLowPriority): ?>checked<?php endif; ?> />
                    <span><?php p($l->t('Run FFmpeg with reduced CPU/I/O priority (nice/ionice)')); ?></span>
                </label>
            </div>
        </div>

        <div class="ncvp-admin-grid">
            <div class="ncvp-admin-field">
                <label for="ncvpSessionTtl"><?php p($l->t('Playback session TTL (seconds)')); ?></label>
                <input type="number" id="ncvpSessionTtl" min="30" max="86400" value="<?php p((string) $sessionTtl); ?>" />
            </div>
            <div class="ncvp-admin-field">
                <label for="ncvpMaxConcurrent"><?php p($l->t('Max concurrent sessions per user (0 = unlimited)')); ?></label>
                <input type="number" id="ncvpMaxConcurrent" min="0" max="100" value="<?php p((string) $maxConcurrent); ?>" />
            </div>
        </div>

        <h3><?php p($l->t('Playback Strategies & Hardware Acceleration')); ?></h3>
        <div class="ncvp-admin-grid">
            <div class="ncvp-admin-field">
                <label class="ncvp-checkbox-label">
                    <input type="checkbox" id="ncvpPlaybackAutoEnabled" <?php if ($playbackAutoEnabled): ?>checked<?php endif; ?> />
                    <span><?php p($l->t('Enable automatic intelligent playback strategy')); ?></span>
                </label>
                <label class="ncvp-checkbox-label">
                    <input type="checkbox" id="ncvpPlaybackAllowDirect" <?php if ($playbackAllowDirect): ?>checked<?php endif; ?> />
                    <span><?php p($l->t('Allow Direct Play')); ?></span>
                </label>
                <label class="ncvp-checkbox-label">
                    <input type="checkbox" id="ncvpPlaybackAllowRemux" <?php if ($playbackAllowRemux): ?>checked<?php endif; ?> />
                    <span><?php p($l->t('Allow Remux (container copy without re-encoding)')); ?></span>
                </label>
                <label class="ncvp-checkbox-label">
                    <input type="checkbox" id="ncvpPlaybackAllowClientDecode" <?php if ($playbackAllowClientDecode): ?>checked<?php endif; ?> />
                    <span><?php p($l->t('Allow optional client-side audio decoding')); ?></span>
                </label>
            </div>
            <div class="ncvp-admin-field">
                <label class="ncvp-checkbox-label">
                    <input type="checkbox" id="ncvpPlaybackAllowAudioOnly" <?php if ($playbackAllowAudioOnly): ?>checked<?php endif; ?> />
                    <span><?php p($l->t('Allow Audio-only transcoding')); ?></span>
                </label>
                <label class="ncvp-checkbox-label">
                    <input type="checkbox" id="ncvpPlaybackAllowVideoOnly" <?php if ($playbackAllowVideoOnly): ?>checked<?php endif; ?> />
                    <span><?php p($l->t('Allow Video-only transcoding')); ?></span>
                </label>
                <label class="ncvp-checkbox-label">
                    <input type="checkbox" id="ncvpPlaybackAllowFull" <?php if ($playbackAllowFull): ?>checked<?php endif; ?> />
                    <span><?php p($l->t('Allow Full server-side transcoding')); ?></span>
                </label>
                <label for="ncvpHwAccelMode"><?php p($l->t('Hardware acceleration mode')); ?></label>
                <select id="ncvpHwAccelMode">
                    <option value="none" <?php if ($hwAccelMode === 'none'): ?>selected<?php endif; ?>><?php p($l->t('Disabled (software only)')); ?></option>
                    <option value="auto" <?php if ($hwAccelMode === 'auto'): ?>selected<?php endif; ?>><?php p($l->t('Automatic detection (with software fallback)')); ?></option>
                    <option value="qsv" <?php if ($hwAccelMode === 'qsv'): ?>selected<?php endif; ?>>Intel Quick Sync (QSV)</option>
                    <option value="vaapi" <?php if ($hwAccelMode === 'vaapi'): ?>selected<?php endif; ?>>VA-API</option>
                    <option value="nvenc" <?php if ($hwAccelMode === 'nvenc'): ?>selected<?php endif; ?>>NVIDIA NVENC</option>
                    <option value="amf" <?php if ($hwAccelMode === 'amf'): ?>selected<?php endif; ?>>AMD AMF</option>
                </select>
            </div>
        </div>

        <div class="ncvp-admin-actions">
            <button type="submit" id="ncvpAdminSaveBtn" class="button primary">
                <?php p($l->t('Save Settings')); ?>
            </button>
            <span id="ncvpAdminStatus" class="ncvp-admin-status" aria-live="polite"></span>
        </div>
    </form>
</div>
