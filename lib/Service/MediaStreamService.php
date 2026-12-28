<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Service;

use OCP\AppFramework\Http;

class MediaStreamService
{
    public const CHUNK_SIZE = 65536; // 64 KiB

    /**
     * Parses an HTTP Range header against a known file size.
     *
     * @return array{status: int, start: int, end: int, length: int, headers: array<string, string>}
     */
    public function resolveByteRange(int $fileSize, string $rangeHeader, string $mimeType): array
    {
        $safeSize = max(0, $fileSize);
        $baseHeaders = [
            'Content-Type' => $mimeType,
            'Accept-Ranges' => 'bytes',
            'Cache-Control' => 'private, no-transform',
            'X-Content-Type-Options' => 'nosniff',
        ];

        $trimmed = trim($rangeHeader);
        if ($trimmed === '' || $safeSize === 0) {
            $baseHeaders['Content-Length'] = (string) $safeSize;
            return [
                'status' => Http::STATUS_OK,
                'start' => 0,
                'end' => max(0, $safeSize - 1),
                'length' => $safeSize,
                'headers' => $baseHeaders,
            ];
        }

        $parsed = $this->parseRangeHeader($trimmed, $safeSize);
        if ($parsed === null) {
            return $this->unsatisfiableRange($safeSize, $baseHeaders);
        }

        [$start, $end] = $parsed;
        $length = ($end - $start) + 1;
        $baseHeaders['Content-Range'] = "bytes {$start}-{$end}/{$safeSize}";
        $baseHeaders['Content-Length'] = (string) $length;

        return [
            'status' => Http::STATUS_PARTIAL_CONTENT,
            'start' => $start,
            'end' => $end,
            'length' => $length,
            'headers' => $baseHeaders,
        ];
    }

    /**
     * @return null|array{0: int, 1: int}
     */
    private function parseRangeHeader(string $trimmedHeader, int $safeSize): ?array
    {
        if (!str_starts_with($trimmedHeader, 'bytes=')) {
            return null;
        }

        $rangeSpec = trim(substr($trimmedHeader, 6));
        if (str_contains($rangeSpec, ',')) {
            $rangeSpec = trim(explode(',', $rangeSpec)[0]);
        }

        if (!preg_match('/^(\d*)-(\d*)$/', $rangeSpec, $matches) || ($matches[1] === '' && $matches[2] === '')) {
            return null;
        }

        return $this->computeRangeBounds($matches[1], $matches[2], $safeSize);
    }

    /**
     * @return null|array{0: int, 1: int}
     */
    private function computeRangeBounds(string $startStr, string $endStr, int $safeSize): ?array
    {
        if ($startStr === '') {
            $suffixLength = (int) $endStr;
            if ($suffixLength <= 0) {
                return null;
            }
            $start = max(0, $safeSize - $suffixLength);
            $end = $safeSize - 1;
        } else {
            $start = (int) $startStr;
            $end = $endStr === '' ? ($safeSize - 1) : min($safeSize - 1, (int) $endStr);
        }

        return ($start >= 0 && $start < $safeSize && $end >= $start) ? [$start, $end] : null;
    }

    /**
     * Streams the requested byte slice from a readable stream resource to a writer callable.
     *
     * @param resource $stream
     * @param callable(string): void $writer
     * @param null|callable(): bool $shouldAbort
     */
    public function streamRangeSlice($stream, int $start, int $length, callable $writer, ?callable $shouldAbort = null): void
    {
        try {
            if ($length <= 0) {
                return;
            }

            if ($start > 0) {
                @fseek($stream, $start);
            }

            $remaining = $length;
            while ($remaining > 0 && !feof($stream)) {
                if (connection_aborted() !== 0 || ($shouldAbort !== null && $shouldAbort())) {
                    break;
                }
                $readSize = min(self::CHUNK_SIZE, $remaining);
                $chunk = fread($stream, $readSize);
                if ($chunk === false || $chunk === '') {
                    break;
                }
                $writer($chunk);
                $remaining -= strlen($chunk);
            }
        } finally {
            if (is_resource($stream)) {
                @fclose($stream);
            }
        }
    }

    /**
     * @param array<string, string> $baseHeaders
     * @return array{status: int, start: int, end: int, length: int, headers: array<string, string>}
     */
    private function unsatisfiableRange(int $fileSize, array $baseHeaders): array
    {
        $baseHeaders['Content-Range'] = "bytes */{$fileSize}";
        $baseHeaders['Content-Length'] = '0';

        return [
            'status' => Http::STATUS_REQUEST_RANGE_NOT_SATISFIABLE,
            'start' => 0,
            'end' => 0,
            'length' => 0,
            'headers' => $baseHeaders,
        ];
    }
}
