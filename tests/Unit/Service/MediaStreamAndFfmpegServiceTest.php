<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Tests\Unit\Service;

use OCA\FolderVideoPlayer\Service\FfmpegService;
use OCA\FolderVideoPlayer\Service\LoopbackRangeProxy;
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

    public function testStreamRangeSliceStopsWhenShouldAbortReturnsTrue(): void
    {
        $service = new MediaStreamService();
        $mem = fopen('php://memory', 'r+');
        $this->assertIsResource($mem);
        fwrite($mem, str_repeat('A', 200000));
        rewind($mem);

        $calls = 0;
        $aborted = false;
        $collected = '';
        $service->streamRangeSlice($mem, 0, 200000, static function (string $chunk) use (&$collected, &$calls, &$aborted): void {
            $calls++;
            $aborted = true;
            $collected .= $chunk;
        }, static function () use (&$aborted): bool {
            return $aborted;
        });

        $this->assertSame(1, $calls);
        $this->assertSame(MediaStreamService::CHUNK_SIZE, strlen($collected));
    }

    public function testFfmpegResourceLimitsThreadsPriorityAndSlotConcurrency(): void
    {
        $config = $this->createMock(IConfig::class);
        $config->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = ''): string => match ($k) {
            'ffmpeg_enabled' => '1',
            'ffmpeg_threads' => '3',
            'max_concurrent_transcodes' => '1',
            'transcode_cache_max_mb' => '256',
            'ffmpeg_low_priority' => '0',
            default => $d,
        });

        /** @var array<string, mixed> $store */
        $store = [];
        $cache = $this->createMock(\OCP\ICache::class);
        $cache->method('get')->willReturnCallback(static function (string $k) use (&$store): mixed {
            return $store[$k] ?? null;
        });
        $cache->method('set')->willReturnCallback(static function (string $k, mixed $v) use (&$store): bool {
            $store[$k] = $v;
            return true;
        });
        $cacheFactory = $this->createMock(\OCP\ICacheFactory::class);
        $cacheFactory->method('createDistributed')->willReturn($cache);

        $ffmpeg = new FfmpegService($config, null, $cacheFactory);
        $resSvc = $ffmpeg->getResourceService();
        $this->assertSame(3, $resSvc->getFfmpegThreads());
        $this->assertSame(1, $resSvc->getMaxConcurrentTranscodes());
        $this->assertSame(256, $resSvc->getTranscodeCacheMaxMb());
        $this->assertFalse($resSvc->isLowPriorityEnabled());

        $cmd = $ffmpeg->buildTranscodeCommand('/tmp/video.mkv', 0.0, 'hevc');
        $threadsIdx = array_search('-threads', $cmd, true);
        $this->assertIsInt($threadsIdx);
        $this->assertSame('3', $cmd[$threadsIdx + 1]);

        $this->assertTrue($resSvc->acquireTranscodeSlot('req-1'));
        $this->assertFalse($resSvc->acquireTranscodeSlot('req-2'));
        $resSvc->releaseTranscodeSlot('req-1');
        $this->assertTrue($resSvc->acquireTranscodeSlot('req-2'));
    }

    public function testPipeTranscodeAbortsWhenShouldAbortBecomesTrue(): void
    {
        $fakeFfmpeg = sys_get_temp_dir() . '/ncvp_fake_slow_' . bin2hex(random_bytes(4)) . '.sh';
        file_put_contents($fakeFfmpeg, "#!/bin/sh\nsleep 2\nprintf 'LATE'\n");
        chmod($fakeFfmpeg, 0755);

        try {
            $config = $this->createMock(IConfig::class);
            $config->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = ''): string => match ($k) {
                'ffmpeg_enabled' => '1',
                'ffmpeg_path' => $fakeFfmpeg,
                'ffmpeg_low_priority' => '0',
                default => $d,
            });

            $svc = new FfmpegService($config);
            $pipeIn = fopen('php://memory', 'r+');
            $this->assertIsResource($pipeIn);
            fwrite($pipeIn, 'INPUT');
            rewind($pipeIn);

            $out = '';
            $completed = $svc->transcodeStreamToCallback(
                $pipeIn,
                0.0,
                static function (string $c) use (&$out): void {
                    $out .= $c;
                },
                null,
                null,
                null,
                ['shouldAbort' => static fn (): bool => true]
            );

            $this->assertFalse($completed);
            $this->assertSame('', $out);
        } finally {
            @unlink($fakeFfmpeg);
        }
    }

    public function testFfprobeExtractsRichContainerAndMultiStreamMetadata(): void
    {
        $config = $this->createMock(IConfig::class);
        $config->method('getAppValue')->willReturnCallback(static fn (string $app, string $key, string $def = ''): string => match ($key) {
            'ffmpeg_enabled' => '1',
            default => $def,
        });

        $runner = static fn (array $cmd): array => [
            'exitCode' => 0,
            'stdout' => (string) json_encode([
                'format' => [
                    'format_name' => 'matroska,webm',
                    'duration' => '120.5',
                    'bit_rate' => '4500000',
                ],
                'streams' => [
                    [
                        'index' => 0,
                        'codec_type' => 'video',
                        'codec_name' => 'h264',
                        'profile' => 'High',
                        'level' => 41,
                        'width' => 1920,
                        'height' => 1080,
                        'avg_frame_rate' => '24000/1001',
                        'pix_fmt' => 'yuv420p',
                    ],
                    [
                        'index' => 1,
                        'codec_type' => 'audio',
                        'codec_name' => 'dts',
                        'channels' => 6,
                        'channel_layout' => '5.1(side)',
                        'sample_rate' => '48000',
                        'tags' => ['language' => 'eng', 'title' => 'English DTS'],
                    ],
                    [
                        'index' => 2,
                        'codec_type' => 'audio',
                        'codec_name' => 'aac',
                        'channels' => 2,
                        'channel_layout' => 'stereo',
                        'sample_rate' => '48000',
                        'tags' => ['language' => 'por', 'title' => 'Portuguese'],
                    ],
                    [
                        'index' => 3,
                        'codec_type' => 'subtitle',
                        'codec_name' => 'subrip',
                        'tags' => ['language' => 'por', 'title' => 'PT-BR'],
                    ],
                ],
            ]),
            'stderr' => '',
        ];

        $ffmpeg = new FfmpegService($config, $runner);
        $probed = $ffmpeg->probeLocalFile('/tmp/sample.mkv');

        $this->assertSame('matroska,webm', $probed['container']);
        $this->assertSame(4500000, $probed['bitrate']);
        $this->assertSame('h264', $probed['videoCodec']);
        $this->assertSame('dts', $probed['audioCodec']);
        $this->assertCount(1, $probed['videoStreams']);
        $this->assertSame(1920, $probed['videoStreams'][0]['width']);
        $this->assertSame(1080, $probed['videoStreams'][0]['height']);
        $this->assertSame(23.98, $probed['videoStreams'][0]['fps']);
        $this->assertSame('High', $probed['videoStreams'][0]['profile']);
        $this->assertSame(41, $probed['videoStreams'][0]['level']);
        $this->assertCount(2, $probed['audioStreams']);
        $this->assertSame('dts', $probed['audioStreams'][0]['codec']);
        $this->assertSame(6, $probed['audioStreams'][0]['channels']);
        $this->assertSame('eng', $probed['audioStreams'][0]['language']);
        $this->assertSame('aac', $probed['audioStreams'][1]['codec']);
        $this->assertCount(1, $probed['subtitleStreams']);
        $this->assertSame('subrip', $probed['subtitleStreams'][0]['codec']);
    }

    public function testBuildTranscodeCommandSupportsSelectiveModesAndAudioStream(): void
    {
        $config = $this->createMock(IConfig::class);
        $config->method('getAppValue')->willReturnCallback(static fn (string $app, string $key, string $def = ''): string => match ($key) {
            'ffmpeg_enabled' => '1',
            'ffmpeg_low_priority' => '0',
            'hw_accel_mode' => 'none',
            default => $def,
        });

        $ffmpeg = new FfmpegService($config);

        // Remux: copy video and copy audio, map audio stream 2
        $remuxCmd = $ffmpeg->buildTranscodeCommand('/tmp/movie.mkv', 0.0, 'h264', 'remux', 2);
        $this->assertContains('0:2?', $remuxCmd);
        $this->assertSame('copy', $remuxCmd[array_search('-c:v', $remuxCmd, true) + 1]);
        $this->assertSame('copy', $remuxCmd[array_search('-c:a', $remuxCmd, true) + 1]);
        $this->assertNotContains('libx264', $remuxCmd);

        // Audio-only: copy video, transcode audio to aac
        $audioOnlyCmd = $ffmpeg->buildTranscodeCommand('/tmp/movie.mkv', 0.0, 'hevc', 'audio_only');
        $this->assertSame('copy', $audioOnlyCmd[array_search('-c:v', $audioOnlyCmd, true) + 1]);
        $this->assertSame('aac', $audioOnlyCmd[array_search('-c:a', $audioOnlyCmd, true) + 1]);

        // Video-only: transcode video to libx264, copy audio
        $videoOnlyCmd = $ffmpeg->buildTranscodeCommand('/tmp/movie.avi', 0.0, 'mpeg4', 'video_only');
        $this->assertSame('libx264', $videoOnlyCmd[array_search('-c:v', $videoOnlyCmd, true) + 1]);
        $this->assertSame('copy', $videoOnlyCmd[array_search('-c:a', $videoOnlyCmd, true) + 1]);

        // Full: transcode both video and audio
        $fullCmd = $ffmpeg->buildTranscodeCommand('/tmp/movie.avi', 0.0, 'h264', 'full');
        $this->assertSame('libx264', $fullCmd[array_search('-c:v', $fullCmd, true) + 1]);
        $this->assertSame('aac', $fullCmd[array_search('-c:a', $fullCmd, true) + 1]);
    }

    public function testHardwareAccelerationFallbackToSoftwareLogsWarning(): void
    {
        $fakeFfmpeg = sys_get_temp_dir() . '/ncvp_fake_hw_fallback_' . bin2hex(random_bytes(4)) . '.sh';
        file_put_contents(
            $fakeFfmpeg,
            "#!/bin/sh\n"
            . "case \"\$*\" in\n"
            . "  *h264_nvenc*) exit 1 ;;\n"
            . "  *) printf 'SW_MP4'; exit 0 ;;\n"
            . "esac\n"
        );
        chmod($fakeFfmpeg, 0755);

        try {
            $config = $this->createMock(IConfig::class);
            $config->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = ''): string => match ($k) {
                'ffmpeg_enabled' => '1',
                'ffmpeg_path' => $fakeFfmpeg,
                'ffmpeg_low_priority' => '0',
                'hw_accel_mode' => 'nvenc',
                default => $d,
            });

            $logger = $this->createMock(\Psr\Log\LoggerInterface::class);
            $logger->expects($this->once())
                ->method('warning')
                ->with($this->stringContains('Hardware acceleration'), $this->arrayHasKey('hwMode'));

            $svc = new FfmpegService($config, null, null, null, null, $logger);
            $openStream = static function () {
                $s = fopen('php://memory', 'r+');
                assert(is_resource($s));
                fwrite($s, 'DATA');
                rewind($s);
                return $s;
            };

            $out = '';
            $ok = $svc->transcodeStreamToCallback(
                $openStream(),
                0.0,
                static function (string $c) use (&$out): void {
                    $out .= $c;
                },
                null,
                null,
                $openStream,
                ['mode' => 'full']
            );

            $this->assertTrue($ok);
            $this->assertSame('SW_MP4', $out);
        } finally {
            @unlink($fakeFfmpeg);
        }
    }

    /**
     * @return array{0: float, 1: bool} Probed duration and whether the input stream was closed
     */
    private function probeDurationWithFakeFfprobe(string $scriptBody, string $enabled = '1', int $fileSize = 14): array
    {
        $fakeFfprobe = sys_get_temp_dir() . '/ncvp_fake_probe_' . bin2hex(random_bytes(4)) . '.sh';
        file_put_contents($fakeFfprobe, "#!/bin/sh\n" . $scriptBody . "\n");
        chmod($fakeFfprobe, 0755);
        try {
            $config = $this->createMock(IConfig::class);
            $config->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = '') => match ($k) {
                'ffmpeg_enabled' => $enabled,
                'ffprobe_path' => $fakeFfprobe,
                default => $d,
            });
            $stream = fopen('php://memory', 'r+');
            $this->assertIsResource($stream);
            fwrite($stream, 'SEEKABLE_INPUT');
            rewind($stream);
            $duration = (new FfmpegService($config))->probeSeekableStreamDuration($stream, $fileSize);
            return [$duration, !is_resource($stream)];
        } finally {
            @unlink($fakeFfprobe);
        }
    }

    public function testProbeSeekableStreamDurationReadsWholeStreamThroughLoopback(): void
    {
        $this->assertSame(
            [1234.5, true],
            $this->probeDurationWithFakeFfprobe("printf '{\"format\":{\"duration\":\"1234.5\"},\"streams\":[]}'")
        );
    }

    public function testProbeSeekableStreamDurationReturnsZeroWhenUnavailable(): void
    {
        $valid = "printf '{\"format\":{\"duration\":\"10\"}}'";
        $this->assertSame([0.0, true], $this->probeDurationWithFakeFfprobe($valid, '0'));
        $this->assertSame([0.0, true], $this->probeDurationWithFakeFfprobe($valid, '1', 0));
        $this->assertSame([0.0, true], $this->probeDurationWithFakeFfprobe('exit 1'));
        $this->assertSame([0.0, true], $this->probeDurationWithFakeFfprobe("printf 'not json'"));
    }

    public function testProbeSeekableStreamDurationSharesBlockCachePrefix(): void
    {
        $config = $this->createMock(IConfig::class);
        $config->method('getAppValue')->willReturnCallback(
            static fn (string $a, string $k, string $d = '') => $k === 'ffmpeg_enabled' ? '1' : $d
        );
        $proxy = $this->createMock(LoopbackRangeProxy::class);
        $proxy->expects($this->once())->method('serve')->willReturnCallback(
            function ($input, int $size, $server, callable $builder, callable $writer, array $options): bool {
                $this->assertSame('blk2_shared', $options['cacheKeyPrefix']);
                $writer('{"format":{"duration":"42.5"}}');
                fclose($server);
                fclose($input);
                return true;
            }
        );
        $stream = fopen('php://memory', 'r+');
        $this->assertIsResource($stream);

        $service = new FfmpegService($config, null, null, $proxy);
        $this->assertSame(42.5, $service->probeSeekableStreamDuration($stream, 14, 'blk2_shared'));
    }
}
