<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Tests\Unit\Service;

use OCA\FolderVideoPlayer\Service\FfmpegService;
use OCA\FolderVideoPlayer\Service\MediaStreamService;
use OCP\AppFramework\Http;
use OCP\IConfig;
use PHPUnit\Framework\TestCase;

class MediaStreamAndFfmpegServiceTest extends TestCase
{
    public function testResolveByteRangeAndStreamRangeSlice(): void
    {
        $service = new MediaStreamService();

        // Full 200 OK when Range header omitted
        $full = $service->resolveByteRange(1000, '', 'video/mp4');
        $this->assertSame(Http::STATUS_OK, $full['status']);
        $this->assertSame(0, $full['start']);
        $this->assertSame(999, $full['end']);
        $this->assertSame(1000, $full['length']);

        // Partial 206 for explicit range
        $partial = $service->resolveByteRange(1000, 'bytes=100-299', 'video/mp4');
        $this->assertSame(Http::STATUS_PARTIAL_CONTENT, $partial['status']);
        $this->assertSame(100, $partial['start']);
        $this->assertSame(299, $partial['end']);
        $this->assertSame(200, $partial['length']);
        $this->assertSame('bytes 100-299/1000', $partial['headers']['Content-Range']);

        // Suffix range
        $suffix = $service->resolveByteRange(1000, 'bytes=-250', 'video/mp4');
        $this->assertSame(Http::STATUS_PARTIAL_CONTENT, $suffix['status']);
        $this->assertSame(750, $suffix['start']);
        $this->assertSame(999, $suffix['end']);
        $this->assertSame(250, $suffix['length']);

        // Invalid range -> 416
        $invalid = $service->resolveByteRange(1000, 'bytes=2000-2500', 'video/mp4');
        $this->assertSame(Http::STATUS_REQUEST_RANGE_NOT_SATISFIABLE, $invalid['status']);
        $this->assertSame('bytes */1000', $invalid['headers']['Content-Range']);

        // Stream slice reading
        $mem = fopen('php://memory', 'r+');
        $this->assertIsResource($mem);
        fwrite($mem, '0123456789ABCDEFGHIJ');
        rewind($mem);

        $collected = '';
        $service->streamRangeSlice($mem, 10, 5, static function (string $chunk) use (&$collected): void {
            $collected .= $chunk;
        });
        $this->assertSame('ABCDE', $collected);
    }

    public function testFfmpegProbeAndTranscodeCommandBuilder(): void
    {
        $config = $this->createMock(IConfig::class);
        $config->method('getAppValue')->willReturnCallback(static fn (string $app, string $key, string $def = ''): string => match ($key) {
            'ffmpeg_enabled' => '1',
            'ffmpeg_path' => '/usr/bin/ffmpeg',
            'ffprobe_path' => '/usr/bin/ffprobe',
            default => $def,
        });

        $runner = static function (array $cmd): array {
            return [
                'exitCode' => 0,
                'stdout' => (string) json_encode([
                    'format' => ['duration' => '142.75'],
                    'streams' => [
                        ['codec_type' => 'video', 'codec_name' => 'mpeg4'],
                        ['codec_type' => 'audio', 'codec_name' => 'mp3'],
                    ],
                ]),
                'stderr' => '',
            ];
        };

        $ffmpeg = new FfmpegService($config, $runner);
        $this->assertTrue($ffmpeg->isTranscodingEnabled());

        $probed = $ffmpeg->probeLocalFile('/tmp/video.avi');
        $this->assertSame(142.75, $probed['duration']);
        $this->assertSame('mpeg4', $probed['videoCodec']);
        $this->assertSame('mp3', $probed['audioCodec']);
        $this->assertTrue($probed['canTranscode']);

        $cmd = $ffmpeg->buildTranscodeCommand('/tmp/video.avi', 35.5);
        $this->assertContains('-ss', $cmd);
        $this->assertContains('35.5', $cmd);
        $this->assertContains('-avoid_negative_ts', $cmd);
        $this->assertContains('make_zero', $cmd);
        $this->assertContains('frag_keyframe+empty_moov+default_base_moof', $cmd);
    }

    public function testProbeLocalFileThrowsFfmpegProbeExceptionOnInvalidJson(): void
    {
        $config = $this->createMock(IConfig::class);
        $config->method('getAppValue')->willReturnCallback(static fn (string $app, string $key, string $def = '') => match ($key) {
            'ffmpeg_enabled' => '1',
            default => $def,
        });

        $runner = static fn (array $cmd): array => [
            'exitCode' => 0,
            'stdout' => 'not-valid-json',
            'stderr' => '',
        ];

        $ffmpeg = new FfmpegService($config, $runner);
        $this->expectException(\OCA\FolderVideoPlayer\Service\FfmpegProbeException::class);
        $ffmpeg->probeLocalFile('/tmp/broken.mkv');
    }

    public function testProbeStreamHeaderAndPipeTranscodePump(): void
    {
        $config = $this->createMock(IConfig::class);
        $config->method('getAppValue')->willReturnCallback(static fn (string $app, string $key, string $def = '') => match ($key) {
            'ffmpeg_enabled' => '1',
            default => $def,
        });

        $runner = static fn (array $cmd): array => [
            'exitCode' => 0,
            'stdout' => (string) json_encode([
                'format' => ['duration' => '60.0'],
                'streams' => [['codec_type' => 'video', 'codec_name' => 'h264']],
            ]),
            'stderr' => '',
        ];

        $ffmpeg = new FfmpegService($config, $runner);
        $headerStream = fopen('php://memory', 'r+');
        $this->assertIsResource($headerStream);
        fwrite($headerStream, str_repeat('X', 256));
        rewind($headerStream);

        $probed = $ffmpeg->probeStreamHeader($headerStream);
        $this->assertSame(60.0, $probed['duration']);
        $this->assertSame('h264', $probed['videoCodec']);

        // Also exercise pipe pump (cat-like php -r process) with non-seekable/pipe input
        $configPipe = $this->createMock(IConfig::class);
        $configPipe->method('getAppValue')->willReturnCallback(static fn (string $app, string $key, string $def = '') => match ($key) {
            'ffmpeg_enabled' => '1',
            'ffmpeg_path' => PHP_BINARY,
            default => $def,
        });

        $pipeService = new FfmpegService($configPipe);
        $in = fopen('php://memory', 'r+');
        $this->assertIsResource($in);
        fwrite($in, 'hello-stream');
        rewind($in);

        // Pass fileSize=null so transcodeStreamToCallback uses pumpPipeTranscode;
        // PHP_BINARY ignores ffmpeg flags? No, PHP_BINARY would fail unknown flags, so test buildTranscodeCommand + probe error instead
        fclose($in);
        $this->assertContains('pipe:0', $pipeService->buildTranscodeCommand('pipe:0'));

        // Exercise pumpPipeTranscode with a tiny temp executable script acting as ffmpeg
        $fakeFfmpeg = sys_get_temp_dir() . '/ncvp_fake_ffmpeg_' . bin2hex(random_bytes(4)) . '.sh';
        file_put_contents($fakeFfmpeg, "#!/bin/sh\ncat\n");
        chmod($fakeFfmpeg, 0755);

        try {
            $configReal = $this->createMock(IConfig::class);
            $configReal->method('getAppValue')->willReturnCallback(static fn (string $app, string $key, string $def = '') => match ($key) {
                'ffmpeg_enabled' => '1',
                'ffmpeg_path' => $fakeFfmpeg,
                default => $def,
            });

            $svc = new FfmpegService($configReal);
            $pipeIn = fopen('php://memory', 'r+');
            $this->assertIsResource($pipeIn);
            fwrite($pipeIn, 'MP4_PIPE_BYTES');
            rewind($pipeIn);

            $out = '';
            $svc->transcodeStreamToCallback($pipeIn, 0.0, static function (string $chunk) use (&$out): void {
                $out .= $chunk;
            });
            $this->assertSame('MP4_PIPE_BYTES', $out);
        } finally {
            @unlink($fakeFfmpeg);
        }

        // Disabled transcoding & failed probeLocalFile
        $disabledConfig = $this->createMock(IConfig::class);
        $disabledConfig->method('getAppValue')->willReturn('0');
        $disabledFfmpeg = new FfmpegService($disabledConfig);
        $this->assertFalse($disabledFfmpeg->isTranscodingEnabled());
        try {
            $disabledFfmpeg->probeLocalFile('/tmp/a.avi');
            $this->fail('Expected FfmpegProbeException');
        } catch (\OCA\FolderVideoPlayer\Service\FfmpegProbeException $e) {
            $this->assertStringContainsString('disabled', $e->getMessage());
        }

        $failRunner = static fn (array $cmd): array => ['exitCode' => 1, 'stdout' => '', 'stderr' => 'err'];
        $failFfmpeg = new FfmpegService($config, $failRunner);
        try {
            $failFfmpeg->probeLocalFile('/tmp/b.avi');
            $this->fail('Expected FfmpegProbeException');
        } catch (\OCA\FolderVideoPlayer\Service\FfmpegProbeException $e) {
            $this->assertStringContainsString('ffprobe', $e->getMessage());
        }

        // Exercise seekable loopback branch of FfmpegService::transcodeStreamToCallback
        $fakeLoopFfmpeg = sys_get_temp_dir() . '/ncvp_fake_loop_' . bin2hex(random_bytes(4)) . '.sh';
        file_put_contents($fakeLoopFfmpeg, "#!/bin/sh\nprintf 'LOOPBACK_MP4'\n");
        chmod($fakeLoopFfmpeg, 0755);
        try {
            $loopConfig = $this->createMock(IConfig::class);
            $loopConfig->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = '') => match ($k) {
                'ffmpeg_enabled' => '1',
                'ffmpeg_path' => $fakeLoopFfmpeg,
                'ffprobe_path' => $fakeLoopFfmpeg,
                default => $d,
            });
            $loopService = new FfmpegService($loopConfig);
            $seekIn = fopen('php://memory', 'r+');
            $this->assertIsResource($seekIn);
            fwrite($seekIn, 'SEEKABLE_INPUT');
            rewind($seekIn);

            $loopOut = '';
            $loopService->transcodeStreamToCallback(
                $seekIn,
                0.0,
                static function (string $c) use (&$loopOut): void {
                    $loopOut .= $c;
                },
                14,
                'test_loop'
            );
            $this->assertSame('LOOPBACK_MP4', $loopOut);

            $copyCmd = $loopService->buildTranscodeCommand('/tmp/movie.mkv', 30.0, 'h264');
            $this->assertContains('-c:v', $copyCmd);
            $this->assertContains('copy', $copyCmd);
            $this->assertNotContains('libx264', $copyCmd);
        } finally {
            @unlink($fakeLoopFfmpeg);
        }
    }
}
