<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Service;

/**
 * Parses ffprobe JSON output into normalized media metadata structures.
 */
class FfprobeMetadataParser
{
    /**
     * @return array<string, mixed>
     */
    public function parse(string $jsonOutput): array
    {
        $decoded = json_decode($jsonOutput, true);
        if (!is_array($decoded)) {
            throw new FfmpegProbeException('Invalid ffprobe JSON output');
        }

        $format = isset($decoded['format']) && is_array($decoded['format']) ? $decoded['format'] : [];
        $duration = isset($format['duration']) ? max(0.0, (float) $format['duration']) : 0.0;
        $container = isset($format['format_name']) && is_string($format['format_name']) && $format['format_name'] !== ''
            ? $format['format_name']
            : null;
        $bitrate = isset($format['bit_rate']) && is_numeric($format['bit_rate']) && (int) $format['bit_rate'] > 0
            ? (int) $format['bit_rate']
            : null;

        $streams = isset($decoded['streams']) && is_array($decoded['streams']) ? $decoded['streams'] : [];
        $extracted = $this->extractStreamMetadata($streams, $duration);

        return [
            'duration' => round($extracted['duration'], 2),
            'videoCodec' => $extracted['videoCodec'],
            'audioCodec' => $extracted['audioCodec'],
            'canTranscode' => true,
            'container' => $container,
            'bitrate' => $bitrate,
            'videoStreams' => $extracted['videoStreams'],
            'audioStreams' => $extracted['audioStreams'],
            'subtitleStreams' => $extracted['subtitleStreams'],
        ];
    }

    /**
     * @param array<mixed> $streams
     * @return array{
     *   videoCodec: ?string,
     *   audioCodec: ?string,
     *   duration: float,
     *   videoStreams: list<array<string, mixed>>,
     *   audioStreams: list<array<string, mixed>>,
     *   subtitleStreams: list<array<string, mixed>>
     * }
     */
    private function extractStreamMetadata(array $streams, float $duration): array
    {
        $acc = [
            'videoCodec' => null,
            'audioCodec' => null,
            'duration' => $duration,
            'videoStreams' => [],
            'audioStreams' => [],
            'subtitleStreams' => [],
        ];

        foreach ($streams as $idx => $stream) {
            if (is_array($stream)) {
                $acc = $this->appendStreamEntry($acc, $stream, (int) $idx);
            }
        }

        return $acc;
    }

    /**
     * @param array{
     *   videoCodec: ?string,
     *   audioCodec: ?string,
     *   duration: float,
     *   videoStreams: list<array<string, mixed>>,
     *   audioStreams: list<array<string, mixed>>,
     *   subtitleStreams: list<array<string, mixed>>
     * } $acc
     * @param array<string, mixed> $stream
     * @return array{
     *   videoCodec: ?string,
     *   audioCodec: ?string,
     *   duration: float,
     *   videoStreams: list<array<string, mixed>>,
     *   audioStreams: list<array<string, mixed>>,
     *   subtitleStreams: list<array<string, mixed>>
     * }
     */
    private function appendStreamEntry(array $acc, array $stream, int $fallbackIndex): array
    {
        $type = (string) ($stream['codec_type'] ?? '');
        $codec = isset($stream['codec_name']) && is_string($stream['codec_name']) ? $stream['codec_name'] : null;
        $streamIndex = isset($stream['index']) && is_numeric($stream['index']) ? (int) $stream['index'] : $fallbackIndex;

        if ($type === 'video') {
            $acc['videoCodec'] ??= $codec;
            $acc['videoStreams'][] = $this->extractVideoStreamEntry($stream, $streamIndex, $codec);
        } elseif ($type === 'audio') {
            $acc['audioCodec'] ??= $codec;
            $acc['audioStreams'][] = $this->extractAudioStreamEntry($stream, $streamIndex, $codec);
        } elseif ($type === 'subtitle') {
            $acc['subtitleStreams'][] = $this->extractSubtitleStreamEntry($stream, $streamIndex, $codec);
        }

        if ($acc['duration'] <= 0.0 && isset($stream['duration']) && is_numeric($stream['duration'])) {
            $acc['duration'] = max($acc['duration'], (float) $stream['duration']);
        }

        return $acc;
    }

    /**
     * @param array<string, mixed> $stream
     * @return array<string, mixed>
     */
    private function extractVideoStreamEntry(array $stream, int $index, ?string $codec): array
    {
        $fpsRaw = $stream['avg_frame_rate'] ?? ($stream['r_frame_rate'] ?? null);
        return [
            'index' => $index,
            'codec' => $codec,
            'profile' => isset($stream['profile']) && is_string($stream['profile']) ? $stream['profile'] : null,
            'level' => isset($stream['level']) && is_numeric($stream['level']) ? (int) $stream['level'] : null,
            'width' => isset($stream['width']) && is_numeric($stream['width']) ? (int) $stream['width'] : null,
            'height' => isset($stream['height']) && is_numeric($stream['height']) ? (int) $stream['height'] : null,
            'fps' => is_string($fpsRaw) ? $this->parseFrameRate($fpsRaw) : null,
            'pixFmt' => isset($stream['pix_fmt']) && is_string($stream['pix_fmt']) ? $stream['pix_fmt'] : null,
        ];
    }

    /**
     * @param array<string, mixed> $stream
     * @return array<string, mixed>
     */
    private function extractAudioStreamEntry(array $stream, int $index, ?string $codec): array
    {
        $tags = isset($stream['tags']) && is_array($stream['tags']) ? $stream['tags'] : [];
        return [
            'index' => $index,
            'codec' => $codec,
            'channels' => isset($stream['channels']) && is_numeric($stream['channels']) ? (int) $stream['channels'] : null,
            'channelLayout' => isset($stream['channel_layout']) && is_string($stream['channel_layout']) ? $stream['channel_layout'] : null,
            'sampleRate' => isset($stream['sample_rate']) && is_numeric($stream['sample_rate']) ? (int) $stream['sample_rate'] : null,
            'language' => isset($tags['language']) && is_string($tags['language']) ? $tags['language'] : null,
            'title' => isset($tags['title']) && is_string($tags['title']) ? $tags['title'] : null,
        ];
    }

    /**
     * @param array<string, mixed> $stream
     * @return array<string, mixed>
     */
    private function extractSubtitleStreamEntry(array $stream, int $index, ?string $codec): array
    {
        $tags = isset($stream['tags']) && is_array($stream['tags']) ? $stream['tags'] : [];
        return [
            'index' => $index,
            'codec' => $codec,
            'language' => isset($tags['language']) && is_string($tags['language']) ? $tags['language'] : null,
            'title' => isset($tags['title']) && is_string($tags['title']) ? $tags['title'] : null,
        ];
    }

    private function parseFrameRate(string $raw): ?float
    {
        $fps = null;
        if (str_contains($raw, '/')) {
            $parts = explode('/', $raw, 2);
            $num = (float) $parts[0];
            $den = (float) $parts[1];
            if ($den > 0.0 && $num > 0.0) {
                $fps = round($num / $den, 2);
            }
        } elseif (is_numeric($raw) && (float) $raw > 0.0) {
            $fps = round((float) $raw, 2);
        }
        return $fps;
    }
}
