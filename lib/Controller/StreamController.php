<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Controller;

use InvalidArgumentException;
use OCA\FolderVideoPlayer\Service\FfmpegService;
use OCA\FolderVideoPlayer\Service\FolderConfigService;
use OCA\FolderVideoPlayer\Service\MediaStreamService;
use OCA\FolderVideoPlayer\Service\PlaybackSessionService;
use OCA\FolderVideoPlayer\Service\SafeNodeResolver;
use OCA\FolderVideoPlayer\Service\VideoCatalogService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\Http\ICallbackResponse;
use OCP\AppFramework\Http\IOutput;
use OCP\AppFramework\Http\Response;
use OCP\Files\NotFoundException;
use OCP\Files\NotPermittedException;
use OCP\ICacheFactory;
use OCP\IL10N;
use OCP\IPreview;
use OCP\IRequest;
use OCP\ISession;
use OCP\IUserSession;
use RuntimeException;

class StreamController extends Controller
{
    public const DEFAULT_PLACEHOLDER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#181b20"/><circle cx="160" cy="90" r="34" fill="#0082c9" opacity="0.88"/><polygon points="150,73 180,90 150,107" fill="#ffffff"/></svg>';

    public function __construct(
        string $appName,
        IRequest $request,
        private FolderConfigService $folderConfigService,
        private SafeNodeResolver $safeNodeResolver,
        private VideoCatalogService $catalogService,
        private MediaStreamService $mediaStreamService,
        private FfmpegService $ffmpegService,
        private PlaybackSessionService $sessionService,
        private IUserSession $userSession,
        private ISession $phpSession,
        private IPreview $previewManager,
        private IL10N $l10n,
        private ?ICacheFactory $cacheFactory = null
    ) {
        parent::__construct($appName, $request);
    }

    /**
     * @NoAdminRequired
     * @NoCSRFRequired
     */
    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function stream(string $rootId): Response
    {
        $userId = $this->requireAuthenticatedUserId();
        $response = $userId instanceof DataResponse ? $userId : null;

        if ($response === null) {
            $mode = strtolower(trim((string) $this->request->getParam('mode', 'auto')));
            $modeError = $this->ffmpegService->getResourceService()->validateStreamMode($mode);
            if ($modeError !== null) {
                return $this->errorResponse($this->l10n->t($modeError['message']), $modeError['status']);
            }

            $path = (string) $this->request->getParam('path', '');
            $sessionToken = (string) $this->request->getParam('sessionToken', '');
            $transcodeRequested = filter_var($this->request->getParam('transcode', false), FILTER_VALIDATE_BOOLEAN);
            $rawAudioIdx = $this->request->getParam('audioStreamIndex', null);
            $audioStreamIndex = is_numeric($rawAudioIdx) ? max(0, (int) $rawAudioIdx) : null;
            $startSeconds = max(0.0, (float) $this->request->getParam('start', 0));

            try {
                $this->sessionService->validateStreamingSession($userId, $sessionToken, $rootId, $path);
                $effectiveRoots = $this->folderConfigService->getEffectiveRoots($userId);
                $resolved = $this->safeNodeResolver->resolveFileInRoot($userId, $rootId, $path, $effectiveRoots);
                $file = $resolved['file'];

                if (!$this->catalogService->isSupportedVideoFilename($file->getName())) {
                    $response = $this->errorResponse($this->l10n->t('Unsupported video file format'), Http::STATUS_BAD_REQUEST);
                } else {
                    // Release the PHP session lock BEFORE opening/streaming the file so concurrent requests stay responsive
                    $this->phpSession->close();
                    $shouldFfmpeg = $this->ffmpegService->getResourceService()->shouldUseFfmpegForRequest(
                        $mode,
                        $transcodeRequested,
                        $this->ffmpegService->isTranscodingEnabled()
                    );
                    $response = $shouldFfmpeg
                        ? $this->buildTranscodedStreamResponse($userId, $rootId, $resolved['relativePath'], $file, [
                            'startSeconds' => $startSeconds,
                            'sessionToken' => $sessionToken,
                            'mode' => $mode,
                            'audioStreamIndex' => $audioStreamIndex,
                        ])
                        : $this->buildDirectStreamResponse($file);
                }
            } catch (InvalidArgumentException|NotPermittedException|NotFoundException $e) {
                $response = $this->mapDomainException($e);
            }
        }

        return $response;
    }

    /**
     * @param array{startSeconds: float, sessionToken: string, mode: string, audioStreamIndex: ?int} $streamOptions
     */
    private function buildTranscodedStreamResponse(
        string $userId,
        string $rootId,
        string $relativePath,
        \OCP\Files\File $file,
        array $streamOptions
    ): Response {
        $startSeconds = $streamOptions['startSeconds'];
        $sessionToken = $streamOptions['sessionToken'];
        $mode = $streamOptions['mode'];
        $audioStreamIndex = $streamOptions['audioStreamIndex'];
        $fileSize = (int) $file->getSize();
        $mtime = (int) $file->getMTime();
        $cachePrefix = $this->buildBlockCachePrefix($userId, $rootId, $relativePath, $file);
        $cacheDir = rtrim(sys_get_temp_dir(), '/') . '/ncvp_transcode_cache';
        $cacheSuffix = ($mode !== 'auto' ? '|' . $mode : '')
            . ($audioStreamIndex !== null ? '|a' . $audioStreamIndex : '');
        $transcodeKey = hash('sha256', $cachePrefix . $cacheSuffix . '|' . (int) round($startSeconds));
        $cachedMp4 = $cacheDir . '/' . $transcodeKey . '.mp4';
        $resourceService = $this->ffmpegService->getResourceService();
        $cacheMaxMb = $resourceService->getTranscodeCacheMaxMb();

        $response = $cacheMaxMb > 0 ? $this->tryCachedTranscodeResponse($cachedMp4) : null;
        if ($response !== null) {
            return $response;
        }

        $requestId = bin2hex(random_bytes(8));
        $slotAcquired = $resourceService->acquireTranscodeSlot($requestId);
        $stream = $slotAcquired ? $file->fopen('r') : false;
        if (!is_resource($stream)) {
            if ($slotAcquired) {
                $resourceService->releaseTranscodeSlot($requestId);
            }
            $message = $slotAcquired ? 'Unable to open video file stream' : 'Concurrent transcoding limit reached';
            $status = $slotAcquired ? Http::STATUS_INTERNAL_SERVER_ERROR : Http::STATUS_TOO_MANY_REQUESTS;
            return $this->errorResponse($this->l10n->t($message), $status);
        }

        $probeKey = sprintf('probe_v2_%s_%s_%d_%d', $rootId, hash('sha256', $relativePath), $fileSize, $mtime);
        $videoCodec = $resourceService->resolveCachedVideoCodec(
            $probeKey,
            fn (): ?array => $this->probeFromStreamHeader($file)
        );

        $sessionService = $this->sessionService;
        if ($sessionToken !== '') {
            $sessionService->registerActiveStream($sessionToken, $requestId);
        }

        return $this->createTranscodedCallbackResponse(
            $stream,
            $file,
            [
                'startSeconds' => $startSeconds,
                'fileSize' => $fileSize,
                'cachePrefix' => $cachePrefix,
                'cacheDir' => $cacheDir,
                'cachedMp4' => $cachedMp4,
                'cacheMaxBytes' => $cacheMaxMb * 1024 * 1024,
                'videoCodec' => $videoCodec,
                'mode' => $mode,
                'audioStreamIndex' => $audioStreamIndex,
                'requestId' => $requestId,
                'shouldAbort' => $sessionToken !== ''
                    ? static fn (): bool => $sessionService->shouldAbortStream($sessionToken, $requestId)
                    : null,
            ]
        );
    }

    /**
     * @param resource $stream
     * @param array{startSeconds: float, fileSize: int, cachePrefix: string, cacheDir: string, cachedMp4: string, cacheMaxBytes: int, videoCodec: ?string, mode: string, audioStreamIndex: ?int, requestId: string, shouldAbort: ?callable(): bool} $options
     */
    private function createTranscodedCallbackResponse(
        $stream,
        \OCP\Files\File $file,
        array $options
    ): Response {
        $ffmpegService = $this->ffmpegService;
        return new class(
            $stream,
            $options['startSeconds'],
            $ffmpegService,
            $options['fileSize'],
            $options['cachePrefix'],
            $options['cacheDir'],
            $options['cachedMp4'],
            $file,
            $options['cacheMaxBytes'],
            $options['videoCodec'],
            $options['mode'],
            $options['audioStreamIndex'],
            $options['requestId'],
            $options['shouldAbort']
        ) extends Response implements ICallbackResponse {
            private bool $writeFailed = false;
            /** @var null|callable(): bool */
            private $shouldAbort;

            /**
             * @param resource $stream
             * @param null|callable(): bool $shouldAbort
             */
            public function __construct(
                private $stream,
                private float $startSeconds,
                private FfmpegService $ffmpegService,
                private int $fileSize,
                private string $cachePrefix,
                private string $cacheDir,
                private string $cachedMp4,
                private \OCP\Files\File $file,
                private int $cacheMaxBytes = 536870912,
                private ?string $videoCodec = null,
                private string $mode = 'auto',
                private ?int $audioStreamIndex = null,
                private string $requestId = '',
                ?callable $shouldAbort = null
            ) {
                $this->shouldAbort = $shouldAbort;
                $this->setStatus(Http::STATUS_OK);
                $this->addHeader('Content-Type', 'video/mp4');
                $this->addHeader('Cache-Control', 'no-store');
                $this->addHeader('X-Content-Type-Options', 'nosniff');
            }

            public function callback(IOutput $output): void
            {
                @set_time_limit(0);
                [$partMp4, $partHandle] = $this->cacheMaxBytes > 0 ? $this->openPartCacheFile() : ['', false];
                $this->writeFailed = false;
                $transcodeSucceeded = false;

                $file = $this->file;
                try {
                    $transcodeSucceeded = $this->ffmpegService->transcodeStreamToCallback(
                        $this->stream,
                        $this->startSeconds,
                        fn (string $chunk) => $this->emitChunk($output, $partHandle, $chunk),
                        $this->fileSize,
                        $this->cachePrefix,
                        static fn () => $file->fopen('r'),
                        [
                            'videoCodec' => $this->videoCodec,
                            'mode' => $this->mode,
                            'audioStreamIndex' => $this->audioStreamIndex,
                            'shouldAbort' => $this->shouldAbort,
                        ]
                    );
                } finally {
                    $this->cleanupAfterTranscode($partMp4, $partHandle, $transcodeSucceeded);
                }
            }

            /**
             * @param resource|false $partHandle
             */
            private function emitChunk(IOutput $output, $partHandle, string $chunk): void
            {
                if (is_resource($partHandle) && !$this->writeFailed && @fwrite($partHandle, $chunk) === false) {
                    $this->writeFailed = true;
                }
                $output->setOutput($chunk);
                if (ob_get_level() > 0) {
                    @ob_flush();
                }
                @flush();
            }

            /**
             * @param resource|false $partHandle
             */
            private function cleanupAfterTranscode(string $partMp4, $partHandle, bool $transcodeSucceeded): void
            {
                $this->ffmpegService->getResourceService()->releaseTranscodeSlot($this->requestId);
                if (is_resource($partHandle)) {
                    @fclose($partHandle);
                }
                if ($partMp4 !== '') {
                    $this->finalizeCachedPartFile($partMp4, $transcodeSucceeded);
                }
            }

            /**
             * @return array{0: string, 1: resource|false}
             */
            private function openPartCacheFile(): array
            {
                if (!is_dir($this->cacheDir)) {
                    @mkdir($this->cacheDir, 0770, true);
                }
                $partMp4 = $this->cachedMp4 . '.' . bin2hex(random_bytes(6)) . '.part';
                return [$partMp4, @fopen($partMp4, 'wb')];
            }

            private function finalizeCachedPartFile(string $partMp4, bool $transcodeSucceeded): void
            {
                $this->ffmpegService->getResourceService()->finalizeCachedPart(
                    $partMp4,
                    $this->cachedMp4,
                    $this->cacheDir,
                    $this->cacheMaxBytes,
                    $transcodeSucceeded && !$this->writeFailed
                );
            }
        };
    }

    private function tryCachedTranscodeResponse(string $cachedMp4): ?Response
    {
        $response = null;
        $cachedSize = is_file($cachedMp4) ? @filesize($cachedMp4) : false;
        if (is_int($cachedSize) && $cachedSize > 0) {
            if (!self::hasMediaFragmentAtom($cachedMp4)) {
                @unlink($cachedMp4);
                return null;
            }
            @touch($cachedMp4);
            $rangeInfo = $this->mediaStreamService->resolveByteRange(
                $cachedSize,
                $this->request->getHeader('Range'),
                'video/mp4'
            );
            if ($rangeInfo['status'] === Http::STATUS_REQUEST_RANGE_NOT_SATISFIABLE) {
                $response = $this->buildRangeUnsatisfiableResponse($rangeInfo);
            } else {
                $cachedStream = @fopen($cachedMp4, 'rb');
                $response = is_resource($cachedStream) ? $this->buildRangeStreamResponse($cachedStream, $rangeInfo) : null;
            }
        }
        return $response;
    }

    private function buildDirectStreamResponse(\OCP\Files\File $file): Response
    {
        $mimeType = $this->catalogService->getMimeTypeForFilename($file->getName());
        $rangeHeader = $this->request->getHeader('Range');
        $rangeInfo = $this->mediaStreamService->resolveByteRange($file->getSize(), $rangeHeader, $mimeType);

        if ($rangeInfo['status'] === Http::STATUS_REQUEST_RANGE_NOT_SATISFIABLE) {
            return $this->buildRangeUnsatisfiableResponse($rangeInfo);
        }

        $stream = $file->fopen('r');
        if (!is_resource($stream)) {
            return $this->errorResponse($this->l10n->t('Unable to open video file stream'), Http::STATUS_INTERNAL_SERVER_ERROR);
        }

        return $this->buildRangeStreamResponse($stream, $rangeInfo);
    }

    /**
     * @NoAdminRequired
     * @NoCSRFRequired
     */
    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function probe(string $rootId): DataResponse
    {
        $userId = $this->requireAuthenticatedUserId();
        $response = $userId instanceof DataResponse ? $userId : null;

        if ($response === null) {
            $path = (string) $this->request->getParam('path', '');
            try {
                $effectiveRoots = $this->folderConfigService->getEffectiveRoots($userId);
                $resolved = $this->safeNodeResolver->resolveFileInRoot($userId, $rootId, $path, $effectiveRoots);
                $response = new DataResponse($this->resolveProbePayload($userId, $rootId, $resolved['relativePath'], $resolved['file']));
            } catch (InvalidArgumentException|NotPermittedException|NotFoundException $e) {
                $response = $this->mapDomainException($e);
            } catch (RuntimeException $e) {
                $response = $this->errorResponse($this->l10n->t($e->getMessage()), Http::STATUS_NOT_IMPLEMENTED);
            }
        }

        return $response;
    }

    /**
     * @return array<string, mixed>
     */
    private function resolveProbePayload(string $userId, string $rootId, string $relativePath, \OCP\Files\File $file): array
    {
        if (!$this->ffmpegService->isTranscodingEnabled()) {
            return [
                'duration' => 0.0,
                'videoCodec' => null,
                'audioCodec' => null,
                'canTranscode' => false,
            ];
        }

        $this->phpSession->close();

        $cache = $this->cacheFactory?->createDistributed('folder_video_player_probe');
        $cacheKey = sprintf('probe_v2_%s_%s_%d_%d', $rootId, hash('sha256', $relativePath), $file->getSize(), $file->getMTime());
        $cached = $cache?->get($cacheKey);
        if (is_array($cached) && isset($cached['duration']) && array_key_exists('videoCodec', $cached)) {
            return $cached;
        }

        $info = $this->probeFromStreamHeader($file);
        if ($info === null) {
            $internalPath = $file->getInternalPath();
            if ($internalPath !== '' && !str_contains($internalPath, '://')) {
                $info = $this->ffmpegService->probeLocalFile($internalPath);
            } else {
                $info = [
                    'duration' => 0.0,
                    'videoCodec' => null,
                    'audioCodec' => null,
                    'canTranscode' => true,
                ];
            }
        }
        if ((float) ($info['duration'] ?? 0.0) <= 0.0) {
            $info['duration'] = $this->probeDurationFromFullStream(
                $file,
                $this->buildBlockCachePrefix($userId, $rootId, $relativePath, $file)
            );
        }
        $cache?->set($cacheKey, $info, 86400);
        return $info;
    }

    /**
     * Key prefix shared by the duration probe and the transcode to reuse cached head/tail blocks.
     */
    private function buildBlockCachePrefix(string $userId, string $rootId, string $relativePath, \OCP\Files\File $file): string
    {
        return 'blk2_' . hash(
            'sha256',
            $userId . '|' . $rootId . '|' . $relativePath . '|' . (int) $file->getSize() . '|' . (int) $file->getMTime()
        );
    }

    private function probeDurationFromFullStream(\OCP\Files\File $file, string $cacheKeyPrefix): float
    {
        $stream = $file->fopen('r');
        if (!is_resource($stream)) {
            return 0.0;
        }
        return $this->ffmpegService->probeSeekableStreamDuration(
            $stream,
            (int) $file->getSize(),
            $cacheKeyPrefix,
            static fn () => $file->fopen('r')
        );
    }

    /**
     * @return ?array<string, mixed>
     */
    private function probeFromStreamHeader(\OCP\Files\File $file): ?array
    {
        $stream = $file->fopen('r');
        if (!is_resource($stream)) {
            return null;
        }
        try {
            $info = $this->ffmpegService->probeStreamHeader($stream);
            if (($info['duration'] ?? 0.0) > 0.0 || $info['videoCodec'] !== null || $info['audioCodec'] !== null) {
                return $info;
            }
        } catch (RuntimeException) {
            // Fall back to probeLocalFile
        }
        return null;
    }

    /**
     * @NoAdminRequired
     * @NoCSRFRequired
     */
    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function thumbnail(string $rootId): Response
    {
        $userId = $this->requireAuthenticatedUserId();
        $response = $userId instanceof DataResponse ? $userId : null;

        if ($response === null) {
            $path = (string) $this->request->getParam('path', '');
            try {
                $effectiveRoots = $this->folderConfigService->getEffectiveRoots($userId);
                $resolved = $this->safeNodeResolver->resolveFileInRoot($userId, $rootId, $path, $effectiveRoots);
                $response = $this->buildThumbnailResponse($resolved['file']);
            } catch (InvalidArgumentException|NotPermittedException|NotFoundException $e) {
                $response = $this->mapDomainException($e);
            }
        }

        return $response;
    }

    private function buildThumbnailResponse(\OCP\Files\File $file): Response
    {
        try {
            $preview = $this->previewManager->getPreview($file, 320, 180, true);
            if ($preview !== null && $preview->valid()) {
                return $this->buildBinaryResponse($preview->data(), $preview->mimeType(), 'private, max-age=3600');
            }
        } catch (\Throwable) {
            // Fall back to clean SVG placeholder without writing to media folders
        }

        return $this->buildBinaryResponse(self::DEFAULT_PLACEHOLDER_SVG, 'image/svg+xml', 'private, max-age=300');
    }

    private function mapDomainException(InvalidArgumentException|NotPermittedException|NotFoundException $e): DataResponse
    {
        $status = match (true) {
            $e instanceof NotPermittedException => Http::STATUS_FORBIDDEN,
            $e instanceof NotFoundException => Http::STATUS_NOT_FOUND,
            default => Http::STATUS_BAD_REQUEST,
        };
        return $this->errorResponse($this->l10n->t($e->getMessage()), $status);
    }

    private function buildBinaryResponse(string $body, string $contentType, string $cacheControl): Response
    {
        return new class($body, $contentType, $cacheControl) extends Response implements ICallbackResponse {
            public function __construct(
                private string $body,
                string $contentType,
                string $cacheControl
            ) {
                $this->setStatus(Http::STATUS_OK);
                $this->addHeader('Content-Type', $contentType);
                $this->addHeader('Cache-Control', $cacheControl);
            }

            public function render(): string
            {
                return $this->body;
            }

            public function callback(IOutput $output): void
            {
                $output->setOutput($this->body);
            }
        };
    }

    private function requireAuthenticatedUserId(): string|DataResponse
    {
        if (!$this->userSession->isLoggedIn() || $this->userSession->getUser() === null) {
            return $this->errorResponse($this->l10n->t('Authentication required'), Http::STATUS_UNAUTHORIZED);
        }

        return $this->userSession->getUser()->getUID();
    }

    private function errorResponse(string $message, int $status): DataResponse
    {
        return new DataResponse([
            'error' => [
                'message' => $message,
            ],
        ], $status);
    }

    /**
     * @param array{status: int, start: int, end: int, length: int, headers: array<string, string>} $rangeInfo
     */
    private function buildRangeUnsatisfiableResponse(array $rangeInfo): Response
    {
        $resp = new Response();
        $resp->setStatus(Http::STATUS_REQUEST_RANGE_NOT_SATISFIABLE);
        foreach ($rangeInfo['headers'] as $name => $val) {
            $resp->addHeader($name, $val);
        }
        return $resp;
    }

    /**
     * @param resource $stream
     * @param array{status: int, start: int, end: int, length: int, headers: array<string, string>} $rangeInfo
     */
    private function buildRangeStreamResponse($stream, array $rangeInfo): Response
    {
        $mediaService = $this->mediaStreamService;
        $response = new class($stream, $rangeInfo, $mediaService) extends Response implements ICallbackResponse {
            /**
             * @param resource $stream
             * @param array{status: int, start: int, end: int, length: int, headers: array<string, string>} $rangeInfo
             */
            public function __construct(
                private $stream,
                private array $rangeInfo,
                private MediaStreamService $mediaStreamService
            ) {
            }

            public function callback(IOutput $output): void
            {
                $this->mediaStreamService->streamRangeSlice(
                    $this->stream,
                    $this->rangeInfo['start'],
                    $this->rangeInfo['length'],
                    static function (string $chunk) use ($output): void {
                        $output->setOutput($chunk);
                        if (ob_get_level() > 0) {
                            @ob_flush();
                        }
                        @flush();
                    }
                );
            }
        };

        $response->setStatus($rangeInfo['status']);
        foreach ($rangeInfo['headers'] as $header => $value) {
            $response->addHeader($header, $value);
        }

        return $response;
    }

    public static function hasMediaFragmentAtom(string $mp4Path): bool
    {
        $handle = @fopen($mp4Path, 'rb');
        $head = false;
        if (is_resource($handle)) {
            $head = @fread($handle, 262144);
            @fclose($handle);
        }
        if (!is_string($head) || $head === '') {
            return false;
        }
        return (strlen($head) >= 8 && substr($head, 4, 4) === 'ftyp')
            ? str_contains($head, 'moof')
            : true;
    }

    public static function pruneTranscodeCache(string $cacheDir, int $maxBytes = 2147483648): void
    {
        $files = @glob($cacheDir . '/*');
        if (!is_array($files)) {
            return;
        }

        [$entries, $totalSize] = self::collectTranscodeCacheEntries($files, time());
        if ($totalSize <= $maxBytes) {
            return;
        }

        usort($entries, static fn (array $a, array $b): int => $a['mtime'] <=> $b['mtime']);
        foreach ($entries as $entry) {
            if ($totalSize <= $maxBytes) {
                break;
            }
            if (@unlink($entry['path'])) {
                $totalSize -= $entry['size'];
            }
        }
    }

    /**
     * @param list<string> $files
     * @return array{0: list<array{path: string, size: int, mtime: int}>, 1: int}
     */
    private static function collectTranscodeCacheEntries(array $files, int $now): array
    {
        $entries = [];
        $totalSize = 0;

        foreach ($files as $path) {
            if (!is_file($path)) {
                continue;
            }
            $mtime = (int) (@filemtime($path) ?: 0);
            if (str_ends_with($path, '.part')) {
                if (($now - $mtime) > 3600) {
                    @unlink($path);
                }
                continue;
            }
            $size = (int) (@filesize($path) ?: 0);
            $entries[] = ['path' => $path, 'size' => $size, 'mtime' => $mtime];
            $totalSize += $size;
        }

        return [$entries, $totalSize];
    }
}
