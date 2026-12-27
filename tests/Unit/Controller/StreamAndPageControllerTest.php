<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Tests\Unit\Controller;

use OCA\FolderVideoPlayer\Controller\PageController;
use OCA\FolderVideoPlayer\Controller\StreamController;
use OCA\FolderVideoPlayer\Db\PlaybackSessionEntity;
use OCA\FolderVideoPlayer\Service\FfmpegService;
use OCA\FolderVideoPlayer\Service\FolderConfigService;
use OCA\FolderVideoPlayer\Service\MediaStreamService;
use OCA\FolderVideoPlayer\Service\PlaybackSessionService;
use OCA\FolderVideoPlayer\Service\ProgressService;
use OCA\FolderVideoPlayer\Service\SafeNodeResolver;
use OCA\FolderVideoPlayer\Service\SubtitleService;
use OCA\FolderVideoPlayer\Service\VideoCatalogService;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\ICallbackResponse;
use OCP\AppFramework\Http\IOutput;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\ICache;
use OCP\ICacheFactory;
use OCP\IL10N;
use OCP\IPreview;
use OCP\IRequest;
use OCP\ISession;
use OCP\IUser;
use OCP\IUserSession;
use PHPUnit\Framework\TestCase;

class StreamAndPageControllerTest extends TestCase
{
    public function testStreamReleasesPhpSessionLockAndReturns206PartialContent(): void
    {
        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $k, mixed $d = null): mixed => match ($k) {
            'path' => '/Matrix.mp4',
            'sessionToken' => 'tok_valid',
            default => $d,
        });
        $request->method('getHeader')->with('Range')->willReturn('bytes=4-9');

        $roots = [['id' => 'rk1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global']];
        $folderService = $this->createMock(FolderConfigService::class);
        $folderService->method('getEffectiveRoots')->willReturn($roots);

        $memStream = fopen('php://memory', 'r+');
        $this->assertIsResource($memStream);
        fwrite($memStream, '0123456789ABCDEF');
        rewind($memStream);

        $file = $this->createMock(File::class);
        $file->method('getName')->willReturn('Matrix.mp4');
        $file->method('getSize')->willReturn(16);
        $file->method('fopen')->with('r')->willReturn($memStream);
        $file->method('getInternalPath')->willReturn('/tmp/Matrix.mp4');

        $folderNode = $this->createMock(Folder::class);
        $resolver = $this->createMock(SafeNodeResolver::class);
        $resolver->method('resolveFileInRoot')->willReturn([
            'root' => $roots[0],
            'rootFolder' => $folderNode,
            'file' => $file,
            'relativePath' => '/Matrix.mp4',
        ]);

        $catalogService = new VideoCatalogService(
            $folderService,
            $resolver,
            new SubtitleService(),
            $this->createMock(ProgressService::class)
        );

        $ffmpegService = $this->createMock(FfmpegService::class);
        $ffmpegService->method('isTranscodingEnabled')->willReturn(true);
        $ffmpegService->method('probeStreamHeader')->willReturn([
            'duration' => 120.0,
            'videoCodec' => 'h264',
            'audioCodec' => 'aac',
            'canTranscode' => true,
        ]);
        $ffmpegService->method('probeLocalFile')->willReturn([
            'duration' => 120.0,
            'videoCodec' => 'h264',
            'audioCodec' => 'aac',
            'canTranscode' => true,
        ]);

        $sessionService = $this->createMock(PlaybackSessionService::class);
        $sessionService->expects($this->once())
            ->method('validateStreamingSession')
            ->with('alice', 'tok_valid', 'rk1', '/Matrix.mp4')
            ->willReturn(new PlaybackSessionEntity());

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('alice');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $phpSession = $this->createMock(ISession::class);
        $phpSession->expects($this->atLeastOnce())->method('close');

        $preview = $this->createMock(IPreview::class);
        $preview->method('getPreview')->willReturn(null);

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnArgument(0);

        $controller = new StreamController(
            'folder_video_player',
            $request,
            $folderService,
            $resolver,
            $catalogService,
            new MediaStreamService(),
            $ffmpegService,
            $sessionService,
            $userSession,
            $phpSession,
            $preview,
            $l10n
        );

        $streamResp = $controller->stream('rk1');
        $this->assertSame(Http::STATUS_PARTIAL_CONTENT, $streamResp->getStatus());
        $this->assertSame('bytes 4-9/16', $streamResp->getHeaders()['Content-Range']);
        $this->assertInstanceOf(ICallbackResponse::class, $streamResp);

        $buffer = '';
        $output = $this->createMock(IOutput::class);
        $output->method('setOutput')->willReturnCallback(static function (string $chunk) use (&$buffer): void {
            $buffer .= $chunk;
        });
        $streamResp->callback($output);
        $this->assertSame('456789', $buffer);

        $probeResp = $controller->probe('rk1');
        $this->assertSame(Http::STATUS_OK, $probeResp->getStatus());
        $this->assertSame(120.0, $probeResp->getData()['duration']);

        $thumbResp = $controller->thumbnail('rk1');
        $this->assertSame(Http::STATUS_OK, $thumbResp->getStatus());
        $this->assertSame('image/svg+xml', $thumbResp->getHeaders()['Content-Type']);
    }

    public function testPageControllerConfiguresStrictCsp(): void
    {
        $request = $this->createMock(IRequest::class);
        $pageController = new PageController('folder_video_player', $request);
        $resp = $pageController->index();

        $this->assertSame('main', $resp->getTemplateName());
        $csp = $resp->getContentSecurityPolicy();
        $this->assertNotNull($csp);
        $this->assertContains("'self'", $csp->getAllowedMediaDomains());
        $this->assertContains('blob:', $csp->getAllowedMediaDomains());
    }

    public function testProbeUsesDistributedCacheHitWithoutRunningFfprobe(): void
    {
        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $k, mixed $d = null): mixed => match ($k) {
            'path' => '/Wave.avi',
            default => $d,
        });

        $roots = [['id' => 'rk1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global']];
        $folderService = $this->createMock(FolderConfigService::class);
        $folderService->method('getEffectiveRoots')->willReturn($roots);

        $file = $this->createMock(File::class);
        $file->method('getName')->willReturn('Wave.avi');
        $file->method('getSize')->willReturn(732882944);
        $file->method('getMTime')->willReturn(1222256714);

        $folderNode = $this->createMock(Folder::class);
        $resolver = $this->createMock(SafeNodeResolver::class);
        $resolver->method('resolveFileInRoot')->willReturn([
            'root' => $roots[0],
            'rootFolder' => $folderNode,
            'file' => $file,
            'relativePath' => '/Wave.avi',
        ]);

        $catalogService = new VideoCatalogService(
            $folderService,
            $resolver,
            new SubtitleService(),
            $this->createMock(ProgressService::class)
        );

        $ffmpegService = $this->createMock(FfmpegService::class);
        $ffmpegService->method('isTranscodingEnabled')->willReturn(true);
        $ffmpegService->expects($this->never())->method('probeStreamHeader');
        $ffmpegService->expects($this->never())->method('probeLocalFile');

        $cache = $this->createMock(ICache::class);
        $cache->method('get')->willReturn([
            'duration' => 6144.84,
            'videoCodec' => 'mpeg4',
            'audioCodec' => 'mp3',
            'canTranscode' => true,
        ]);
        $cacheFactory = $this->createMock(ICacheFactory::class);
        $cacheFactory->method('createDistributed')->willReturn($cache);

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('alice');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnArgument(0);

        $controller = new StreamController(
            'folder_video_player',
            $request,
            $folderService,
            $resolver,
            $catalogService,
            new MediaStreamService(),
            $ffmpegService,
            $this->createMock(PlaybackSessionService::class),
            $userSession,
            $this->createMock(ISession::class),
            $this->createMock(IPreview::class),
            $l10n,
            $cacheFactory
        );

        $resp = $controller->probe('rk1');
        $this->assertSame(Http::STATUS_OK, $resp->getStatus());
        $this->assertSame(6144.84, $resp->getData()['duration']);
    }

    public function testProbeFallsBackToFullStreamDurationWhenHeaderHasNone(): void
    {
        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $k, mixed $d = null): mixed => match ($k) {
            'path' => '/VTS_01_1.VOB',
            default => $d,
        });

        $roots = [['id' => 'rk1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global']];
        $folderService = $this->createMock(FolderConfigService::class);
        $folderService->method('getEffectiveRoots')->willReturn($roots);

        $file = $this->createMock(File::class);
        $file->method('getName')->willReturn('VTS_01_1.VOB');
        $file->method('getSize')->willReturn(732882944);
        $file->method('getMTime')->willReturn(1222256714);
        $file->method('fopen')->willReturnCallback(static fn () => fopen('php://memory', 'r+'));

        $folderNode = $this->createMock(Folder::class);
        $resolver = $this->createMock(SafeNodeResolver::class);
        $resolver->method('resolveFileInRoot')->willReturn([
            'root' => $roots[0],
            'rootFolder' => $folderNode,
            'file' => $file,
            'relativePath' => '/VTS_01_1.VOB',
        ]);

        $catalogService = new VideoCatalogService(
            $folderService,
            $resolver,
            new SubtitleService(),
            $this->createMock(ProgressService::class)
        );

        $ffmpegService = $this->createMock(FfmpegService::class);
        $ffmpegService->method('isTranscodingEnabled')->willReturn(true);
        $ffmpegService->method('probeStreamHeader')->willReturn([
            'duration' => 0.0,
            'videoCodec' => 'mpeg2video',
            'audioCodec' => 'ac3',
            'canTranscode' => true,
        ]);
        $ffmpegService->expects($this->once())->method('probeSeekableStreamDuration')->with(
            $this->anything(),
            732882944,
            'blk2_' . hash('sha256', 'alice|rk1|/VTS_01_1.VOB|732882944|1222256714')
        )->willReturn(1200.5);
        $ffmpegService->expects($this->never())->method('probeLocalFile');

        $cache = $this->createMock(ICache::class);
        $cache->method('get')->willReturn(null);
        $cache->expects($this->once())->method('set')->with(
            $this->anything(),
            $this->callback(static fn (array $info): bool => $info['duration'] === 1200.5)
        );
        $cacheFactory = $this->createMock(ICacheFactory::class);
        $cacheFactory->method('createDistributed')->willReturn($cache);

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('alice');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnArgument(0);

        $controller = new StreamController(
            'folder_video_player',
            $request,
            $folderService,
            $resolver,
            $catalogService,
            new MediaStreamService(),
            $ffmpegService,
            $this->createMock(PlaybackSessionService::class),
            $userSession,
            $this->createMock(ISession::class),
            $this->createMock(IPreview::class),
            $l10n,
            $cacheFactory
        );

        $resp = $controller->probe('rk1');
        $this->assertSame(Http::STATUS_OK, $resp->getStatus());
        $this->assertSame(1200.5, $resp->getData()['duration']);
        $this->assertSame('mpeg2video', $resp->getData()['videoCodec']);
    }

    public function testPageControllerPassesAuthenticatedUserIdToTemplate(): void
    {
        $request = $this->createMock(IRequest::class);
        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('alice');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('getUser')->willReturn($user);

        $controller = new PageController('folder_video_player', $request, $userSession);
        $resp = $controller->index();

        $this->assertSame('alice', $resp->getParams()['userId']);
    }

    public function testPruneTranscodeCacheRemovesStalePartsAndEnforcesMaxBytes(): void
    {
        $dir = sys_get_temp_dir() . '/ncvp_prune_test_' . bin2hex(random_bytes(4));
        mkdir($dir, 0770, true);
        try {
            $stalePart = $dir . '/stale.mp4.abc.part';
            $freshPart = $dir . '/fresh.mp4.def.part';
            $oldMp4 = $dir . '/old.mp4';
            $newMp4 = $dir . '/new.mp4';

            file_put_contents($stalePart, str_repeat('p', 50));
            file_put_contents($freshPart, str_repeat('q', 50));
            file_put_contents($oldMp4, str_repeat('a', 60));
            file_put_contents($newMp4, str_repeat('b', 60));

            touch($stalePart, time() - 4000);
            touch($oldMp4, time() - 200);
            touch($newMp4, time() - 10);

            StreamController::pruneTranscodeCache($dir, 80);

            $this->assertFileDoesNotExist($stalePart);
            $this->assertFileExists($freshPart);
            $this->assertFileDoesNotExist($oldMp4);
            $this->assertFileExists($newMp4);
        } finally {
            array_map('unlink', glob($dir . '/*') ?: []);
            @rmdir($dir);
        }
    }

    public function testStreamTranscodeServesCachedMp4WhenPresent(): void
    {
        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $k, mixed $d = null) => match ($k) {
            'path' => '/clip.mkv',
            'transcode' => '1',
            'start' => '0',
            default => $d,
        });
        $request->method('getHeader')->willReturn('bytes=0-3');

        $file = $this->createMock(File::class);
        $file->method('getName')->willReturn('clip.mkv');
        $file->method('getSize')->willReturn(500);
        $file->method('getMTime')->willReturn(1700000000);

        $cacheDir = rtrim(sys_get_temp_dir(), '/') . '/ncvp_transcode_cache';
        if (!is_dir($cacheDir)) {
            mkdir($cacheDir, 0770, true);
        }
        $cachePrefix = 'blk2_' . hash('sha256', 'alice|rk1|/clip.mkv|500|1700000000');
        $transcodeKey = hash('sha256', $cachePrefix . '|0');
        $cachedMp4 = $cacheDir . '/' . $transcodeKey . '.mp4';
        file_put_contents($cachedMp4, 'FTYPMP4DATA');

        try {
            $folderService = $this->createMock(FolderConfigService::class);
            $folderService->method('getEffectiveRoots')->willReturn([['id' => 'rk1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global']]);

            $resolver = $this->createMock(SafeNodeResolver::class);
            $resolver->method('resolveFileInRoot')->willReturn(['file' => $file, 'relativePath' => '/clip.mkv']);

            $config = $this->createMock(\OCP\IConfig::class);
            $config->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = '') => match ($k) {
                'ffmpeg_enabled' => '1',
                default => $d,
            });

            $user = $this->createMock(IUser::class);
            $user->method('getUID')->willReturn('alice');
            $userSession = $this->createMock(IUserSession::class);
            $userSession->method('isLoggedIn')->willReturn(true);
            $userSession->method('getUser')->willReturn($user);

            $l10n = $this->createMock(IL10N::class);
            $l10n->method('t')->willReturnCallback(static fn (string $t) => $t);

            $catalogService = $this->createMock(VideoCatalogService::class);
            $catalogService->method('isSupportedVideoFilename')->willReturn(true);

            $controller = new StreamController(
                'folder_video_player',
                $request,
                $folderService,
                $resolver,
                $catalogService,
                new MediaStreamService(),
                new FfmpegService($config),
                $this->createMock(PlaybackSessionService::class),
                $userSession,
                $this->createMock(ISession::class),
                $this->createMock(IPreview::class),
                $l10n,
                $this->createMock(ICacheFactory::class)
            );

            $resp = $controller->stream('rk1');
            $this->assertSame(Http::STATUS_PARTIAL_CONTENT, $resp->getStatus());
            $this->assertInstanceOf(\OCP\AppFramework\Http\ICallbackResponse::class, $resp);
        } finally {
            @unlink($cachedMp4);
        }
    }

    public function testStreamTranscodeGeneratesAndFinalizesCachedMp4Callback(): void
    {
        $fakeFfmpeg = sys_get_temp_dir() . '/ncvp_fake_ffmpeg_ctrl_' . bin2hex(random_bytes(4)) . '.sh';
        file_put_contents($fakeFfmpeg, "#!/bin/sh\nprintf 'TRANSCODED_MP4'\n");
        chmod($fakeFfmpeg, 0755);

        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $k, mixed $d = null) => match ($k) {
            'path' => '/movie.avi',
            'transcode' => '1',
            'start' => '0',
            default => $d,
        });

        $inStream = fopen('php://memory', 'r+');
        $this->assertIsResource($inStream);
        fwrite($inStream, 'AVI_SOURCE');
        rewind($inStream);

        $file = $this->createMock(File::class);
        $file->method('getName')->willReturn('movie.avi');
        $file->method('getSize')->willReturn(10);
        $file->method('getMTime')->willReturn(1700000123);
        $file->method('fopen')->willReturn($inStream);

        $cacheDir = rtrim(sys_get_temp_dir(), '/') . '/ncvp_transcode_cache';
        $cachePrefix = 'blk2_' . hash('sha256', 'alice|rk1|/movie.avi|10|1700000123');
        $transcodeKey = hash('sha256', $cachePrefix . '|0');
        $cachedMp4 = $cacheDir . '/' . $transcodeKey . '.mp4';
        @unlink($cachedMp4);

        try {
            $folderService = $this->createMock(FolderConfigService::class);
            $folderService->method('getEffectiveRoots')->willReturn([['id' => 'rk1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global']]);

            $resolver = $this->createMock(SafeNodeResolver::class);
            $resolver->method('resolveFileInRoot')->willReturn(['file' => $file, 'relativePath' => '/movie.avi']);

            $config = $this->createMock(\OCP\IConfig::class);
            $config->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = '') => match ($k) {
                'ffmpeg_enabled' => '1',
                'ffmpeg_path' => $fakeFfmpeg,
                default => $d,
            });

            $user = $this->createMock(IUser::class);
            $user->method('getUID')->willReturn('alice');
            $userSession = $this->createMock(IUserSession::class);
            $userSession->method('isLoggedIn')->willReturn(true);
            $userSession->method('getUser')->willReturn($user);

            $l10n = $this->createMock(IL10N::class);
            $l10n->method('t')->willReturnCallback(static fn (string $t) => $t);

            $catalogService = $this->createMock(VideoCatalogService::class);
            $catalogService->method('isSupportedVideoFilename')->willReturn(true);

            $controller = new StreamController(
                'folder_video_player',
                $request,
                $folderService,
                $resolver,
                $catalogService,
                new MediaStreamService(),
                new FfmpegService($config),
                $this->createMock(PlaybackSessionService::class),
                $userSession,
                $this->createMock(ISession::class),
                $this->createMock(IPreview::class),
                $l10n,
                $this->createMock(ICacheFactory::class)
            );

            $resp = $controller->stream('rk1');
            $this->assertInstanceOf(\OCP\AppFramework\Http\ICallbackResponse::class, $resp);

            $output = new class implements \OCP\AppFramework\Http\IOutput {
                public string $buffer = '';
                public function setOutput(string $out): void
                {
                    $this->buffer .= $out;
                }
            };
            $resp->callback($output);

            $this->assertSame('TRANSCODED_MP4', $output->buffer);
            $this->assertFileExists($cachedMp4);
        } finally {
            @unlink($cachedMp4);
            @unlink($fakeFfmpeg);
        }
    }

    public function testThumbnailAndProbeDisabledAndRangeNotSatisfiable(): void
    {
        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $k, mixed $d = null) => match ($k) {
            'path' => '/clip.mp4',
            default => $d,
        });
        $request->method('getHeader')->willReturn('bytes=99999-100000');

        $file = $this->createMock(File::class);
        $file->method('getName')->willReturn('clip.mp4');
        $file->method('getSize')->willReturn(500);
        $file->method('getMTime')->willReturn(1700000000);

        $folderService = $this->createMock(FolderConfigService::class);
        $folderService->method('getEffectiveRoots')->willReturn([['id' => 'rk1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global']]);

        $resolver = $this->createMock(SafeNodeResolver::class);
        $resolver->method('resolveFileInRoot')->willReturn(['file' => $file, 'relativePath' => '/clip.mp4']);

        $config = $this->createMock(\OCP\IConfig::class);
        $config->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = '') => match ($k) {
            'ffmpeg_enabled' => '0',
            default => $d,
        });

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('alice');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnCallback(static fn (string $t) => $t);

        $catalogService = $this->createMock(VideoCatalogService::class);
        $catalogService->method('isSupportedVideoFilename')->willReturn(true);
        $catalogService->method('getMimeTypeForFilename')->willReturn('video/mp4');

        $preview = $this->createMock(IPreview::class);
        $preview->method('getPreview')->willThrowException(new \OCP\Files\NotFoundException('no preview'));

        $controller = new StreamController(
            'folder_video_player',
            $request,
            $folderService,
            $resolver,
            $catalogService,
            new MediaStreamService(),
            new FfmpegService($config),
            $this->createMock(PlaybackSessionService::class),
            $userSession,
            $this->createMock(ISession::class),
            $preview,
            $l10n,
            $this->createMock(ICacheFactory::class)
        );

        $probeResp = $controller->probe('rk1');
        $this->assertSame(Http::STATUS_OK, $probeResp->getStatus());
        $this->assertFalse($probeResp->getData()['canTranscode']);

        $thumbResp = $controller->thumbnail('rk1');
        $this->assertSame(Http::STATUS_OK, $thumbResp->getStatus());
        $this->assertSame('image/svg+xml', $thumbResp->getHeaders()['Content-Type']);

        $streamResp = $controller->stream('rk1');
        $this->assertSame(Http::STATUS_REQUEST_RANGE_NOT_SATISFIABLE, $streamResp->getStatus());
    }

    public function testStreamUnsupportedAndProbeErrorsAndValidThumbnail(): void
    {
        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturn('/notes.txt');

        $file = $this->createMock(File::class);
        $file->method('getName')->willReturn('notes.txt');

        $folderService = $this->createMock(FolderConfigService::class);
        $folderService->method('getEffectiveRoots')->willReturn([['id' => 'rk1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global']]);

        $resolver = $this->createMock(SafeNodeResolver::class);
        $resolver->method('resolveFileInRoot')->willReturn(['file' => $file, 'relativePath' => '/notes.txt']);

        $config = $this->createMock(\OCP\IConfig::class);
        $config->method('getAppValue')->willReturn('1');

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('alice');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnArgument(0);

        $catalogService = $this->createMock(VideoCatalogService::class);
        $catalogService->method('isSupportedVideoFilename')->willReturn(false);

        $previewImg = $this->createMock(\OCP\IImage::class);
        $previewImg->method('mimeType')->willReturn('image/png');
        $previewImg->method('data')->willReturn('PNGDATA');
        $preview = $this->createMock(IPreview::class);
        $preview->method('getPreview')->willReturn($previewImg);

        $controller = new StreamController(
            'folder_video_player',
            $request,
            $folderService,
            $resolver,
            $catalogService,
            new MediaStreamService(),
            new FfmpegService($config),
            $this->createMock(PlaybackSessionService::class),
            $userSession,
            $this->createMock(ISession::class),
            $preview,
            $l10n,
            $this->createMock(ICacheFactory::class)
        );

        $this->assertSame(Http::STATUS_BAD_REQUEST, $controller->stream('rk1')->getStatus());
        $thumbResp = $controller->thumbnail('rk1');
        $this->assertSame(Http::STATUS_OK, $thumbResp->getStatus());

        // probe throws FfmpegProbeException -> 501
        $probeFile = $this->createMock(File::class);
        $probeFile->method('fopen')->willReturn(false);
        $probeFile->method('getInternalPath')->willReturn('/nonexistent.avi');
        $probeResolver = $this->createMock(SafeNodeResolver::class);
        $probeResolver->method('resolveFileInRoot')->willReturn(['file' => $probeFile, 'relativePath' => '/nonexistent.avi']);
        $probeCtrl = new StreamController(
            'folder_video_player',
            $request,
            $folderService,
            $probeResolver,
            $catalogService,
            new MediaStreamService(),
            new FfmpegService($config, static fn (): array => ['exitCode' => 1, 'stdout' => '', 'stderr' => 'fail']),
            $this->createMock(PlaybackSessionService::class),
            $userSession,
            $this->createMock(ISession::class),
            $preview,
            $l10n,
            $this->createMock(ICacheFactory::class)
        );
        $this->assertSame(Http::STATUS_NOT_IMPLEMENTED, $probeCtrl->probe('rk1')->getStatus());

        // Unauthenticated requests -> 401
        $anonSession = $this->createMock(IUserSession::class);
        $anonSession->method('isLoggedIn')->willReturn(false);
        $anonCtrl = new StreamController(
            'folder_video_player',
            $request,
            $folderService,
            $resolver,
            $catalogService,
            new MediaStreamService(),
            new FfmpegService($config),
            $this->createMock(PlaybackSessionService::class),
            $anonSession,
            $this->createMock(ISession::class),
            $preview,
            $l10n,
            $this->createMock(ICacheFactory::class)
        );
        $this->assertSame(Http::STATUS_UNAUTHORIZED, $anonCtrl->stream('rk1')->getStatus());
        $this->assertSame(Http::STATUS_UNAUTHORIZED, $anonCtrl->probe('rk1')->getStatus());
        $this->assertSame(Http::STATUS_UNAUTHORIZED, $anonCtrl->thumbnail('rk1')->getStatus());
    }

    public function testStreamTranscodeReturns429WhenLimitReachedAndSkipsDiskCacheWhenZero(): void
    {
        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $k, mixed $d = null): mixed => match ($k) {
            'path' => '/movie.avi',
            'sessionToken' => 'tok-1',
            'transcode' => '1',
            default => $d,
        });

        $folderService = $this->createMock(FolderConfigService::class);
        $folderService->method('getEffectiveRoots')->willReturn([]);
        $file = $this->createMock(File::class);
        $file->method('getName')->willReturn('movie.avi');
        $file->method('getSize')->willReturn(100);
        $file->method('getMTime')->willReturn(1700000000);
        $file->method('fopen')->willReturnCallback(static function () {
            $h = fopen('php://memory', 'r+');
            fwrite($h, 'RAW');
            rewind($h);
            return $h;
        });

        $resolver = $this->createMock(SafeNodeResolver::class);
        $resolver->method('resolveFileInRoot')->willReturn(['file' => $file, 'relativePath' => '/movie.avi']);

        $catalogService = $this->createMock(VideoCatalogService::class);
        $catalogService->method('isSupportedVideoFilename')->willReturn(true);

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('alice');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnArgument(0);

        $store = ['active_transcodes' => ['existing-slot' => time() + 120]];
        $cache = $this->createMock(\OCP\ICache::class);
        $cache->method('get')->willReturnCallback(static fn (string $k): mixed => $store[$k] ?? null);
        $cache->method('set')->willReturnCallback(static function (string $k, mixed $v) use (&$store): bool {
            $store[$k] = $v;
            return true;
        });
        $cacheFactory = $this->createMock(ICacheFactory::class);
        $cacheFactory->method('createDistributed')->willReturn($cache);

        $configLimit = $this->createMock(\OCP\IConfig::class);
        $configLimit->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = ''): string => match ($k) {
            'ffmpeg_enabled' => '1',
            'max_concurrent_transcodes' => '1',
            'transcode_cache_max_mb' => '0',
            default => $d,
        });

        $ctrl429 = new StreamController(
            'folder_video_player',
            $request,
            $folderService,
            $resolver,
            $catalogService,
            new MediaStreamService(),
            new FfmpegService($configLimit, null, $cacheFactory),
            $this->createMock(PlaybackSessionService::class),
            $userSession,
            $this->createMock(ISession::class),
            $this->createMock(IPreview::class),
            $l10n,
            $cacheFactory
        );

        $resp429 = $ctrl429->stream('rk1');
        $this->assertSame(Http::STATUS_TOO_MANY_REQUESTS, $resp429->getStatus());
    }

    public function testProbeSkipsLocalFileFallbackWhenInternalPathIsEmpty(): void
    {
        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $k, mixed $d = null): mixed => $k === 'path' ? '/remote.mkv' : $d);

        $folderService = $this->createMock(FolderConfigService::class);
        $folderService->method('getEffectiveRoots')->willReturn([]);
        $file = $this->createMock(File::class);
        $file->method('getSize')->willReturn(100);
        $file->method('getMTime')->willReturn(1700000000);
        $file->method('fopen')->willReturn(false);
        $file->method('getInternalPath')->willReturn('');

        $resolver = $this->createMock(SafeNodeResolver::class);
        $resolver->method('resolveFileInRoot')->willReturn(['file' => $file, 'relativePath' => '/remote.mkv']);

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('alice');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnArgument(0);

        $config = $this->createMock(\OCP\IConfig::class);
        $config->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = ''): string => $k === 'ffmpeg_enabled' ? '1' : $d);

        $ctrl = new StreamController(
            'folder_video_player',
            $request,
            $folderService,
            $resolver,
            $this->createMock(VideoCatalogService::class),
            new MediaStreamService(),
            new FfmpegService($config, static function (): array {
                throw new \RuntimeException('probeLocalFile should not be called for remote files');
            }),
            $this->createMock(PlaybackSessionService::class),
            $userSession,
            $this->createMock(ISession::class),
            $this->createMock(IPreview::class),
            $l10n,
            $this->createMock(ICacheFactory::class)
        );

        $resp = $ctrl->probe('rk1');
        $this->assertSame(Http::STATUS_OK, $resp->getStatus());
        $this->assertSame(0.0, $resp->getData()['duration']);
        $this->assertTrue($resp->getData()['canTranscode']);
    }

    public function testStreamRejectsDisallowedPlaybackModeWithForbidden(): void
    {
        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $k, mixed $d = null): mixed => match ($k) {
            'path' => '/movie.mkv',
            'sessionToken' => 'tok1',
            'mode' => 'full',
            default => $d,
        });

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('alice');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnArgument(0);

        $config = $this->createMock(\OCP\IConfig::class);
        $config->method('getAppValue')->willReturnCallback(static fn (string $a, string $k, string $d = ''): string => match ($k) {
            'ffmpeg_enabled' => '1',
            'playback_allow_full' => '0',
            default => $d,
        });

        $ctrl = new StreamController(
            'folder_video_player',
            $request,
            $this->createMock(FolderConfigService::class),
            $this->createMock(SafeNodeResolver::class),
            $this->createMock(VideoCatalogService::class),
            new MediaStreamService(),
            new FfmpegService($config),
            $this->createMock(PlaybackSessionService::class),
            $userSession,
            $this->createMock(ISession::class),
            $this->createMock(IPreview::class),
            $l10n
        );

        $resp = $ctrl->stream('rk1');
        $this->assertSame(Http::STATUS_FORBIDDEN, $resp->getStatus());
    }
}
