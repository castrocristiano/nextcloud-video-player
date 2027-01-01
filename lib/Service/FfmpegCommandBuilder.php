<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Service;

/**
 * Builds safe FFprobe and FFmpeg CLI argument arrays for selective streaming and transcoding.
 */
class FfmpegCommandBuilder
{
    private const ARG_PRESET = '-preset';
    private const ARG_PIX_FMT = '-pix_fmt';
    public const STREAM_MODES = ['auto', 'remux', 'audio_only', 'video_only', 'full'];

    public function __construct(
        private TranscodeResourceService $resourceService
    ) {
    }

    /**
     * @return list<string>
     */
    public function buildFfprobeCommand(string $ffprobeBinary, string $target): array
    {
        return [
            $ffprobeBinary,
            '-v',
            'quiet',
            '-print_format',
            'json',
            '-show_format',
            '-show_streams',
            $target,
        ];
    }

    /**
     * @return list<string>
     */
    public function buildTranscodeCommand(
        string $ffmpegBinary,
        string $inputPath,
        float $startSeconds = 0.0,
        ?string $videoCodec = null,
        string $mode = 'auto',
        ?int $audioStreamIndex = null,
        ?string $hwAccelOverride = null
    ): array {
        $safeStart = max(0.0, round($startSeconds, 2));
        $normalizedMode = in_array($mode, self::STREAM_MODES, true) ? $mode : 'auto';
        $hwMode = $this->resolveEffectiveHwAccelMode($hwAccelOverride);

        $cmd = [
            $ffmpegBinary,
            '-nostdin',
            '-hide_banner',
            '-loglevel',
            'error',
            '-fflags',
            '+discardcorrupt',
        ];

        $needsVideoEncode = $this->doesModeEncodeVideo($normalizedMode, $videoCodec);
        if ($needsVideoEncode && $hwMode === 'vaapi') {
            array_push($cmd, '-vaapi_device', '/dev/dri/renderD128');
        }

        if ($safeStart > 0.0) {
            array_push($cmd, '-ss', (string) $safeStart);
        }

        array_push($cmd, '-i', $inputPath);

        if ($safeStart > 0.0) {
            array_push($cmd, '-avoid_negative_ts', 'make_zero');
        }

        $audioMap = ($audioStreamIndex !== null && $audioStreamIndex >= 0)
            ? sprintf('0:%d?', $audioStreamIndex)
            : '0:a:0?';

        array_push($cmd, '-map', '0:v:0', '-map', $audioMap, '-sn', '-dn');

        if ($needsVideoEncode) {
            $cmd = array_merge($cmd, $this->buildVideoEncoderArgs($hwMode));
            $threads = $this->resourceService->getFfmpegThreads();
            if ($threads > 0) {
                array_push($cmd, '-threads', (string) $threads);
            }
        } else {
            array_push($cmd, '-c:v', 'copy');
        }

        if ($this->doesModeEncodeAudio($normalizedMode)) {
            array_push($cmd, '-c:a', 'aac', '-b:a', '128k', '-ac', '2');
        } else {
            array_push($cmd, '-c:a', 'copy');
        }

        array_push(
            $cmd,
            '-movflags',
            'frag_keyframe+empty_moov+default_base_moof',
            '-f',
            'mp4',
            'pipe:1'
        );

        return $this->resourceService->wrapWithLowPriority($cmd);
    }

    public function doesModeEncodeVideo(string $mode, ?string $videoCodec): bool
    {
        return match ($mode) {
            'remux', 'audio_only' => false,
            'video_only', 'full' => true,
            default => strtolower((string) $videoCodec) !== 'h264',
        };
    }

    public function doesModeEncodeAudio(string $mode): bool
    {
        return match ($mode) {
            'remux', 'video_only' => false,
            default => true,
        };
    }

    public function resolveEffectiveHwAccelMode(?string $override): string
    {
        $configured = strtolower(trim($override ?? $this->resourceService->getHwAccelMode()));
        if ($configured === 'auto') {
            return @file_exists('/dev/dri/renderD128') ? 'vaapi' : 'none';
        }
        return in_array($configured, TranscodeResourceService::HW_ACCEL_MODES, true) ? $configured : 'none';
    }

    /**
     * @return list<string>
     */
    private function buildVideoEncoderArgs(string $hwMode): array
    {
        return match ($hwMode) {
            'qsv' => ['-c:v', 'h264_qsv', self::ARG_PRESET, 'veryfast', self::ARG_PIX_FMT, 'nv12'],
            'vaapi' => ['-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi'],
            'nvenc' => ['-c:v', 'h264_nvenc', self::ARG_PRESET, 'p1', self::ARG_PIX_FMT, 'yuv420p'],
            'amf' => ['-c:v', 'h264_amf', '-quality', 'speed'],
            default => ['-c:v', 'libx264', self::ARG_PRESET, 'ultrafast', self::ARG_PIX_FMT, 'yuv420p'],
        };
    }
}
