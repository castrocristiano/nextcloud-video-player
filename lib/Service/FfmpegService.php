<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Service;

use OCA\FolderVideoPlayer\AppInfo\Application;
use OCP\ICacheFactory;
use OCP\IConfig;

class FfmpegService
{
    private const FFPROBE_ARG_PRINT_FORMAT = '-print_format';
    private const FFPROBE_ARG_SHOW_FORMAT = '-show_format';
    private const FFPROBE_ARG_SHOW_STREAMS = '-show_streams';
    /** @var null|callable(list<string>): array{exitCode: int, stdout: string, stderr: string} */
    private $commandRunner;
    private LoopbackRangeProxy $loopbackProxy;
    private TranscodeResourceService $resourceService;

    /**
     * @param null|callable(list<string>): array{exitCode: int, stdout: string, stderr: string} $commandRunner
     */
    public function __construct(
        private IConfig $config,
        ?callable $commandRunner = null,
        ?ICacheFactory $cacheFactory = null,
        ?LoopbackRangeProxy $loopbackProxy = null,
        ?TranscodeResourceService $resourceService = null
    ) {
        $this->commandRunner = $commandRunner;
        $this->loopbackProxy = $loopbackProxy ?? new LoopbackRangeProxy($cacheFactory);
        $this->resourceService = $resourceService ?? new TranscodeResourceService($config, $cacheFactory);
    }

    public function getResourceService(): TranscodeResourceService
    {
        return $this->resourceService;
    }

    public function isTranscodingEnabled(): bool
    {
        return $this->config->getAppValue(Application::APP_ID, 'ffmpeg_enabled', '0') === '1';
    }

    public function getFfmpegBinary(): string
    {
        $bin = trim($this->config->getAppValue(Application::APP_ID, 'ffmpeg_path', 'ffmpeg'));
        return $bin !== '' ? $bin : 'ffmpeg';
    }

    public function getFfprobeBinary(): string
    {
        $bin = trim($this->config->getAppValue(Application::APP_ID, 'ffprobe_path', 'ffprobe'));
        return $bin !== '' ? $bin : 'ffprobe';
    }

    /**
     * Probes video duration and stream codecs via ffprobe when enabled.
     *
     * @return array{duration: float, videoCodec: ?string, audioCodec: ?string, canTranscode: bool}
     */
    public function probeLocalFile(string $localFilePath): array
    {
        if (!$this->isTranscodingEnabled()) {
            throw new FfmpegProbeException('FFmpeg transcoding is disabled by administrator');
        }

        $cmd = $this->buildFfprobeCommand($localFilePath);

        $res = $this->runCommand($cmd);
        if ($res['exitCode'] !== 0 || trim($res['stdout']) === '') {
            throw new FfmpegProbeException('Failed to probe media file with ffprobe');
        }

        return $this->parseFfprobeJsonOutput($res['stdout']);
    }

    /**
     * Probes video duration and stream codecs by reading only the initial header bytes from a PHP stream resource.
     *
     * @param resource $inputStream
     * @return array{duration: float, videoCodec: ?string, audioCodec: ?string, canTranscode: bool}
     */
    public function probeStreamHeader($inputStream, int $headerBytes = 524288): array
    {
        if (!$this->isTranscodingEnabled()) {
            throw new FfmpegProbeException('FFmpeg transcoding is disabled by administrator');
        }

        $buffer = $this->readHeaderBuffer($inputStream, $headerBytes);
        if ($buffer === '') {
            throw new FfmpegProbeException('Unable to read media header for probing');
        }

        if ($this->commandRunner !== null) {
            $res = ($this->commandRunner)($this->buildFfprobeCommand('pipe:0'));
            return $this->parseFfprobeJsonOutput($res['stdout']);
        }

        $cmd = $this->buildFfprobeCommand('pipe:0');

        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ];

        $process = @proc_open($cmd, $descriptors, $pipes);
        if (!is_resource($process)) {
            throw new FfmpegProbeException('Failed to start ffprobe process');
        }

        @fwrite($pipes[0], $buffer);
        @fclose($pipes[0]);
        $stdout = (string) stream_get_contents($pipes[1]);
        @fclose($pipes[1]);
        @fclose($pipes[2]);
        @proc_close($process);

        if (trim($stdout) === '') {
            throw new FfmpegProbeException('Failed to probe media stream with ffprobe');
        }

        return $this->parseFfprobeJsonOutput($stdout);
    }

    /**
     * @param resource $inputStream
     */
    private function readHeaderBuffer($inputStream, int $headerBytes): string
    {
        $buffer = '';
        $maxBytes = max(65536, $headerBytes);
        try {
            while (strlen($buffer) < $maxBytes && !@feof($inputStream)) {
                $chunk = @fread($inputStream, min(65536, $maxBytes - strlen($buffer)));
                if ($chunk === false || $chunk === '') {
                    break;
                }
                $buffer .= $chunk;
            }
        } finally {
            if (is_resource($inputStream)) {
                @fclose($inputStream);
            }
        }

        return $buffer;
    }

    /**
     * @return list<string>
     */
    private function buildFfprobeCommand(string $target): array
    {
        return [
            $this->getFfprobeBinary(),
            '-v',
            'quiet',
            self::FFPROBE_ARG_PRINT_FORMAT,
            'json',
            self::FFPROBE_ARG_SHOW_FORMAT,
            self::FFPROBE_ARG_SHOW_STREAMS,
            $target,
        ];
    }

    /**
     * @return array{duration: float, videoCodec: ?string, audioCodec: ?string, canTranscode: bool}
     */
    private function parseFfprobeJsonOutput(string $jsonOutput): array
    {
        $decoded = json_decode($jsonOutput, true);
        if (!is_array($decoded)) {
            throw new FfmpegProbeException('Invalid ffprobe JSON output');
        }

        $duration = isset($decoded['format']['duration']) ? max(0.0, (float) $decoded['format']['duration']) : 0.0;
        $streams = isset($decoded['streams']) && is_array($decoded['streams']) ? $decoded['streams'] : [];
        [$videoCodec, $audioCodec, $duration] = $this->extractStreamMetadata($streams, $duration);

        return [
            'duration' => round($duration, 2),
            'videoCodec' => $videoCodec,
            'audioCodec' => $audioCodec,
            'canTranscode' => true,
        ];
    }

    /**
     * @param array<mixed> $streams
     * @return array{0: ?string, 1: ?string, 2: float}
     */
    private function extractStreamMetadata(array $streams, float $duration): array
    {
        $videoCodec = null;
        $audioCodec = null;

        foreach ($streams as $stream) {
            if (!is_array($stream)) {
                continue;
            }
            $type = (string) ($stream['codec_type'] ?? '');
            $codec = isset($stream['codec_name']) ? (string) $stream['codec_name'] : null;
            if ($type === 'video' && $videoCodec === null) {
                $videoCodec = $codec;
            } elseif ($type === 'audio' && $audioCodec === null) {
                $audioCodec = $codec;
            }
            if ($duration <= 0.0 && isset($stream['duration']) && is_numeric($stream['duration'])) {
                $duration = max($duration, (float) $stream['duration']);
            }
        }

        return [$videoCodec, $audioCodec, $duration];
    }

    /**
     * Builds the safe argument array for real-time fragmented MP4 (H.264/AAC) transcoding to stdout.
     *
     * @return list<string>
     */
    public function buildTranscodeCommand(string $inputPath, float $startSeconds = 0.0, ?string $videoCodec = null): array
    {
        $safeStart = max(0.0, round($startSeconds, 2));
        $cmd = [
            $this->getFfmpegBinary(),
            '-nostdin',
            '-hide_banner',
            '-loglevel',
            'error',
            '-fflags',
            '+discardcorrupt',
        ];

        if ($safeStart > 0.0) {
            $cmd[] = '-ss';
            $cmd[] = (string) $safeStart;
        }

        array_push(
            $cmd,
            '-i',
            $inputPath,
        );

        if ($safeStart > 0.0) {
            $cmd[] = '-avoid_negative_ts';
            $cmd[] = 'make_zero';
        }

        array_push(
            $cmd,
            '-map',
            '0:v:0',
            '-map',
            '0:a:0?',
            '-sn',
            '-dn'
        );

        if (strtolower((string) $videoCodec) === 'h264') {
            array_push($cmd, '-c:v', 'copy');
        } else {
            array_push($cmd, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
        }

        $threads = $this->resourceService->getFfmpegThreads();
        if ($threads > 0) {
            array_push($cmd, '-threads', (string) $threads);
        }

        array_push(
            $cmd,
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-ac',
            '2',
            '-movflags',
            'frag_keyframe+empty_moov+default_base_moof',
            '-f',
            'mp4',
            'pipe:1'
        );

        return $this->resourceService->wrapWithLowPriority($cmd);
    }

    /**
     * Streams a readable PHP stream resource through FFmpeg stdin and emits fragmented MP4 chunks to $writer.
     *
     * @param resource $inputStream
     * @param callable(string): void $writer
     * @param null|callable(): (resource|false) $streamReopener
     * @param array{videoCodec?: ?string, shouldAbort?: null|callable(): bool} $options
     */
    public function transcodeStreamToCallback($inputStream, float $startSeconds, callable $writer, ?int $fileSize = null, ?string $cacheKeyPrefix = null, ?callable $streamReopener = null, array $options = []): bool
    {
        $videoCodec = $options['videoCodec'] ?? null;
        $shouldAbort = $options['shouldAbort'] ?? null;
        if (
            $fileSize !== null
            && $fileSize > 0
            && is_resource($inputStream)
            && stream_get_meta_data($inputStream)['seekable']
        ) {
            $server = @stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
            if (is_resource($server)) {
                return $this->loopbackProxy->serve(
                    $inputStream,
                    $fileSize,
                    $server,
                    fn (string $url): array => $this->buildTranscodeCommand($url, $startSeconds, $videoCodec),
                    $writer,
                    [
                        'cacheKeyPrefix' => $cacheKeyPrefix,
                        'streamReopener' => $streamReopener,
                        'shouldAbort' => $shouldAbort,
                    ]
                );
            }
        }

        $cmd = $this->buildTranscodeCommand('pipe:0', $startSeconds, $videoCodec);
        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ];

        $process = @proc_open($cmd, $descriptors, $pipes);
        if (!is_resource($process)) {
            if (is_resource($inputStream)) {
                @fclose($inputStream);
            }
            return false;
        }

        stream_set_blocking($pipes[0], false);
        stream_set_blocking($pipes[1], false);
        stream_set_blocking($pipes[2], false);

        $completed = false;
        try {
            $completed = $this->pumpPipeTranscode($inputStream, $pipes, $writer, $shouldAbort);
        } finally {
            foreach ([0, 1, 2] as $idx) {
                if (isset($pipes[$idx]) && is_resource($pipes[$idx])) {
                    @fclose($pipes[$idx]);
                }
            }
            if (!$completed) {
                @proc_terminate($process);
            }
            $exitCode = @proc_close($process);
            if (is_resource($inputStream)) {
                @fclose($inputStream);
            }
        }
        return $completed && $exitCode === 0 && connection_aborted() === 0;
    }

    /**
     * @param resource $inputStream
     * @param array<int, resource> $pipes
     * @param callable(string): void $writer
     * @param null|callable(): bool $shouldAbort
     */
    private function pumpPipeTranscode($inputStream, array $pipes, callable $writer, ?callable $shouldAbort = null): bool
    {
        $inBuf = '';
        $eofIn = false;
        $lastAbortCheck = microtime(true);

        while (connection_aborted() === 0 && !$this->shouldAbortPipe($shouldAbort, $lastAbortCheck)) {
            [$inBuf, $eofIn] = $this->readNextInputBuffer($inputStream, $inBuf, $eofIn, $pipes[0]);

            $readPipes = $this->collectOpenReadPipes($pipes);
            $writePipes = ($inBuf !== '' && is_resource($pipes[0])) ? [$pipes[0]] : null;
            if ($readPipes === [] && $writePipes === null) {
                return true;
            }

            $exceptPipes = null;
            if (@stream_select($readPipes, $writePipes, $exceptPipes, 0, 50000) === false) {
                return false;
            }

            [$inBuf, $eofIn] = $this->flushFfmpegStdin($pipes[0], $inBuf, $eofIn, $writePipes);
            $this->drainFfmpegStdoutAndStderr($pipes, $readPipes, $writer);
        }
        return false;
    }

    private function shouldAbortPipe(?callable $shouldAbort, float &$lastAbortCheck): bool
    {
        if ($shouldAbort === null) {
            return false;
        }
        $now = microtime(true);
        if (($now - $lastAbortCheck) < 0.5) {
            return false;
        }
        $lastAbortCheck = $now;
        return (bool) $shouldAbort();
    }

    /**
     * @param resource $inputStream
     * @param mixed $stdinPipe
     * @return array{0: string, 1: bool}
     */
    private function readNextInputBuffer($inputStream, string $inBuf, bool $eofIn, $stdinPipe): array
    {
        if (!$eofIn && strlen($inBuf) < 131072) {
            $chunk = @fread($inputStream, 65536);
            if ($chunk === false || $chunk === '') {
                $eofIn = @feof($inputStream);
            } else {
                $inBuf .= $chunk;
            }
        }

        if ($eofIn && $inBuf === '' && is_resource($stdinPipe)) {
            @fclose($stdinPipe);
        }

        return [$inBuf, $eofIn];
    }

    /**
     * @param array<int, resource> $pipes
     * @return list<resource>
     */
    private function collectOpenReadPipes(array $pipes): array
    {
        $readPipes = [];
        foreach ([1, 2] as $idx) {
            if (isset($pipes[$idx]) && is_resource($pipes[$idx]) && !@feof($pipes[$idx])) {
                $readPipes[] = $pipes[$idx];
            }
        }
        return $readPipes;
    }

    /**
     * @param resource $stdinPipe
     * @param null|list<resource> $writePipes
     * @return array{0: string, 1: bool}
     */
    private function flushFfmpegStdin($stdinPipe, string $inBuf, bool $eofIn, ?array $writePipes): array
    {
        if ($writePipes !== null && in_array($stdinPipe, $writePipes, true)) {
            $written = @fwrite($stdinPipe, $inBuf);
            if ($written === false) {
                @fclose($stdinPipe);
                return ['', true];
            }
            if ($written > 0) {
                $inBuf = (string) substr($inBuf, $written);
            }
        }
        return [$inBuf, $eofIn];
    }

    /**
     * @param array<int, resource> $pipes
     * @param list<resource> $readPipes
     * @param callable(string): void $writer
     */
    private function drainFfmpegStdoutAndStderr(array $pipes, array $readPipes, callable $writer): void
    {
        if (isset($pipes[1]) && in_array($pipes[1], $readPipes, true)) {
            $outChunk = @fread($pipes[1], 65536);
            if ($outChunk !== false && $outChunk !== '') {
                $writer($outChunk);
            }
        }
        if (isset($pipes[2]) && in_array($pipes[2], $readPipes, true)) {
            @fread($pipes[2], 65536);
        }
    }

    /**
     * @param list<string> $cmd
     * @return array{exitCode: int, stdout: string, stderr: string}
     */
    private function runCommand(array $cmd): array
    {
        if ($this->commandRunner !== null) {
            return ($this->commandRunner)($cmd);
        }

        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ];

        $process = @proc_open($cmd, $descriptors, $pipes);
        if (!is_resource($process)) {
            return ['exitCode' => 1, 'stdout' => '', 'stderr' => 'Unable to start process'];
        }

        fclose($pipes[0]);
        $stdout = (string) stream_get_contents($pipes[1]);
        fclose($pipes[1]);
        $stderr = (string) stream_get_contents($pipes[2]);
        fclose($pipes[2]);
        $exitCode = proc_close($process);

        return [
            'exitCode' => $exitCode,
            'stdout' => $stdout,
            'stderr' => $stderr,
        ];
    }
}
