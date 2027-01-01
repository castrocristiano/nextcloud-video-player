<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Controller;

use InvalidArgumentException;
use OCA\FolderVideoPlayer\AppInfo\Application;
use OCA\FolderVideoPlayer\Service\FolderConfigService;
use OCA\FolderVideoPlayer\Service\TranscodeResourceService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\DataResponse;
use OCP\IConfig;
use OCP\IGroupManager;
use OCP\IL10N;
use OCP\IRequest;
use OCP\IUserSession;

class SettingsController extends Controller
{
    public function __construct(
        string $appName,
        IRequest $request,
        private FolderConfigService $folderConfigService,
        private IConfig $config,
        private IUserSession $userSession,
        private IGroupManager $groupManager,
        private IL10N $l10n
    ) {
        parent::__construct($appName, $request);
    }

    /**
     * @NoCSRFRequired
     */
    #[NoCSRFRequired]
    public function getSettings(): DataResponse
    {
        $adminCheck = $this->requireAdminUser();
        if ($adminCheck instanceof DataResponse) {
            return $adminCheck;
        }

        $policies = (new TranscodeResourceService($this->config))->getPlaybackPolicies();

        return new DataResponse(array_merge([
            'globalFolders' => $this->folderConfigService->getGlobalConfiguredFolders(),
            'ffmpegEnabled' => $this->config->getAppValue(Application::APP_ID, 'ffmpeg_enabled', '0') === '1',
            'ffmpegPath' => $this->config->getAppValue(Application::APP_ID, 'ffmpeg_path', 'ffmpeg'),
            'ffprobePath' => $this->config->getAppValue(Application::APP_ID, 'ffprobe_path', 'ffprobe'),
            'ffmpegThreads' => max(0, min(16, (int) $this->config->getAppValue(Application::APP_ID, 'ffmpeg_threads', '2'))),
            'maxConcurrentTranscodes' => max(0, min(32, (int) $this->config->getAppValue(Application::APP_ID, 'max_concurrent_transcodes', '2'))),
            'transcodeCacheMaxMb' => max(0, min(10240, (int) $this->config->getAppValue(Application::APP_ID, 'transcode_cache_max_mb', '512'))),
            'ffmpegLowPriority' => $this->config->getAppValue(Application::APP_ID, 'ffmpeg_low_priority', '1') === '1',
            'sessionTtlSeconds' => max(30, (int) $this->config->getAppValue(Application::APP_ID, 'session_ttl_seconds', '180')),
            'maxConcurrentSessions' => max(0, (int) $this->config->getAppValue(Application::APP_ID, 'max_concurrent_sessions', '0')),
        ], $policies));
    }

    public function saveSettings(): DataResponse
    {
        $adminCheck = $this->requireAdminUser();
        $response = $adminCheck instanceof DataResponse ? $adminCheck : null;

        $rawFolders = $this->request->getParam('globalFolders', []);
        if ($response === null && !is_array($rawFolders)) {
            $response = $this->errorResponse($this->l10n->t('Invalid global folders payload'), Http::STATUS_BAD_REQUEST);
        }

        if ($response === null && is_string($adminCheck)) {
            try {
                $response = $this->persistAndBuildSettingsResponse($adminCheck, $rawFolders);
            } catch (InvalidArgumentException $e) {
                $response = $this->errorResponse($this->l10n->t($e->getMessage()), Http::STATUS_BAD_REQUEST);
            }
        }

        return $response ?? $this->errorResponse($this->l10n->t('Invalid request'), Http::STATUS_BAD_REQUEST);
    }

    /**
     * @param array<mixed> $rawFolders
     */
    private function persistAndBuildSettingsResponse(string $adminUid, array $rawFolders): DataResponse
    {
        $savedFolders = $this->folderConfigService->saveGlobalFolders($adminUid, $rawFolders);
        $ffmpegEnabled = filter_var($this->request->getParam('ffmpegEnabled', false), FILTER_VALIDATE_BOOLEAN);
        $ffmpegPath = trim((string) $this->request->getParam('ffmpegPath', 'ffmpeg'));
        $ffprobePath = trim((string) $this->request->getParam('ffprobePath', 'ffprobe'));
        $ffmpegThreads = max(0, min(16, (int) $this->request->getParam('ffmpegThreads', 2)));
        $maxConcurrentTranscodes = max(0, min(32, (int) $this->request->getParam('maxConcurrentTranscodes', 2)));
        $transcodeCacheMaxMb = max(0, min(10240, (int) $this->request->getParam('transcodeCacheMaxMb', 512)));
        $ffmpegLowPriority = filter_var($this->request->getParam('ffmpegLowPriority', true), FILTER_VALIDATE_BOOLEAN);
        $sessionTtl = max(30, min(86400, (int) $this->request->getParam('sessionTtlSeconds', 180)));
        $maxConcurrent = max(0, min(100, (int) $this->request->getParam('maxConcurrentSessions', 0)));

        $resolvedFfmpegPath = $ffmpegPath !== '' ? $ffmpegPath : 'ffmpeg';
        $resolvedFfprobePath = $ffprobePath !== '' ? $ffprobePath : 'ffprobe';

        $this->config->setAppValue(Application::APP_ID, 'ffmpeg_enabled', $ffmpegEnabled ? '1' : '0');
        $this->config->setAppValue(Application::APP_ID, 'ffmpeg_path', $resolvedFfmpegPath);
        $this->config->setAppValue(Application::APP_ID, 'ffprobe_path', $resolvedFfprobePath);
        $this->config->setAppValue(Application::APP_ID, 'ffmpeg_threads', (string) $ffmpegThreads);
        $this->config->setAppValue(Application::APP_ID, 'max_concurrent_transcodes', (string) $maxConcurrentTranscodes);
        $this->config->setAppValue(Application::APP_ID, 'transcode_cache_max_mb', (string) $transcodeCacheMaxMb);
        $this->config->setAppValue(Application::APP_ID, 'ffmpeg_low_priority', $ffmpegLowPriority ? '1' : '0');
        $this->config->setAppValue(Application::APP_ID, 'session_ttl_seconds', (string) $sessionTtl);
        $this->config->setAppValue(Application::APP_ID, 'max_concurrent_sessions', (string) $maxConcurrent);

        $savedPolicies = (new TranscodeResourceService($this->config))->savePlaybackPolicies([
            'playbackAutoEnabled' => $this->request->getParam('playbackAutoEnabled', true),
            'playbackAllowDirect' => $this->request->getParam('playbackAllowDirect', true),
            'playbackAllowRemux' => $this->request->getParam('playbackAllowRemux', true),
            'playbackAllowClientDecode' => $this->request->getParam('playbackAllowClientDecode', false),
            'playbackAllowAudioOnly' => $this->request->getParam('playbackAllowAudioOnly', true),
            'playbackAllowVideoOnly' => $this->request->getParam('playbackAllowVideoOnly', true),
            'playbackAllowFull' => $this->request->getParam('playbackAllowFull', true),
            'hwAccelMode' => $this->request->getParam('hwAccelMode', 'none'),
        ]);

        return new DataResponse(array_merge([
            'globalFolders' => $savedFolders,
            'ffmpegEnabled' => $ffmpegEnabled,
            'ffmpegPath' => $resolvedFfmpegPath,
            'ffprobePath' => $resolvedFfprobePath,
            'ffmpegThreads' => $ffmpegThreads,
            'maxConcurrentTranscodes' => $maxConcurrentTranscodes,
            'transcodeCacheMaxMb' => $transcodeCacheMaxMb,
            'ffmpegLowPriority' => $ffmpegLowPriority,
            'sessionTtlSeconds' => $sessionTtl,
            'maxConcurrentSessions' => $maxConcurrent,
        ], $savedPolicies));
    }

    private function requireAdminUser(): string|DataResponse
    {
        if (!$this->userSession->isLoggedIn() || $this->userSession->getUser() === null) {
            return $this->errorResponse($this->l10n->t('Authentication required'), Http::STATUS_UNAUTHORIZED);
        }

        $uid = $this->userSession->getUser()->getUID();
        if (!$this->groupManager->isAdmin($uid)) {
            return $this->errorResponse($this->l10n->t('Administrator privileges required'), Http::STATUS_FORBIDDEN);
        }

        return $uid;
    }

    private function errorResponse(string $message, int $status): DataResponse
    {
        return new DataResponse([
            'error' => [
                'message' => $message,
            ],
        ], $status);
    }
}
