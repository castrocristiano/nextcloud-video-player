<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Controller;

use InvalidArgumentException;
use OCA\FolderVideoPlayer\AppInfo\Application;
use OCA\FolderVideoPlayer\Service\FfmpegService;
use OCA\FolderVideoPlayer\Service\FolderConfigService;
use OCA\FolderVideoPlayer\Service\ProgressService;
use OCA\FolderVideoPlayer\Service\SafeNodeResolver;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\DataResponse;
use OCP\Files\NotFoundException;
use OCP\Files\NotPermittedException;
use OCP\IL10N;
use OCP\IRequest;
use OCP\IUserSession;

class ConfigController extends Controller
{
    public function __construct(
        string $appName,
        IRequest $request,
        private FolderConfigService $folderConfigService,
        private FfmpegService $ffmpegService,
        private IUserSession $userSession,
        private IL10N $l10n,
        private ?ProgressService $progressService = null,
        private ?SafeNodeResolver $safeNodeResolver = null
    ) {
        parent::__construct($appName, $request);
    }

    /**
     * @NoAdminRequired
     * @NoCSRFRequired
     */
    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function listRoots(): DataResponse
    {
        $userId = $this->requireAuthenticatedUserId();
        if ($userId instanceof DataResponse) {
            return $userId;
        }

        $effectiveRoots = $this->folderConfigService->getEffectiveRoots($userId);
        $lastWatched = null;
        if ($this->progressService !== null && $this->safeNodeResolver !== null) {
            $lastWatched = $this->progressService->getLastWatchedVideo(
                $userId,
                $effectiveRoots,
                $this->safeNodeResolver
            );
        }

        return new DataResponse([
            'roots' => $effectiveRoots,
            'lastWatched' => $lastWatched,
            'browseBase' => [
                'enabled' => true,
                'label' => $this->l10n->t('Nextcloud Files'),
            ],
            'capabilities' => [
                'ffmpegEnabled' => $this->ffmpegService->isTranscodingEnabled(),
            ],
            'meta' => [
                'appId' => Application::APP_ID,
                'version' => Application::APP_VERSION,
                'userId' => $userId,
            ],
        ]);
    }

    /**
     * @NoAdminRequired
     */
    #[NoAdminRequired]
    public function addUserRoots(): DataResponse
    {
        $userId = $this->requireAuthenticatedUserId();
        $response = $userId instanceof DataResponse ? $userId : null;

        $paths = $this->request->getParam('paths', []);
        if ($response === null && !is_array($paths)) {
            $response = $this->errorResponse($this->l10n->t('Invalid paths list'), Http::STATUS_BAD_REQUEST);
        }

        if ($response === null) {
            try {
                $stringPaths = array_values(array_map('strval', $paths));
                $roots = $this->folderConfigService->addUserFolders($userId, $stringPaths);
                $response = new DataResponse(['roots' => $roots], Http::STATUS_CREATED);
            } catch (InvalidArgumentException|NotPermittedException|NotFoundException $e) {
                $response = $this->mapDomainException($e);
            }
        }

        return $response;
    }

    /**
     * @NoAdminRequired
     */
    #[NoAdminRequired]
    public function removeUserRoot(string $rootId): DataResponse
    {
        $userId = $this->requireAuthenticatedUserId();
        $response = $userId instanceof DataResponse ? $userId : null;

        if ($response === null) {
            try {
                $roots = $this->folderConfigService->removeUserFolder($userId, $rootId);
                $response = new DataResponse(['roots' => $roots]);
            } catch (InvalidArgumentException|NotPermittedException|NotFoundException $e) {
                $response = $this->mapDomainException($e);
            }
        }

        return $response;
    }

    /**
     * @NoAdminRequired
     * @NoCSRFRequired
     */
    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function browseUserFolders(): DataResponse
    {
        $userId = $this->requireAuthenticatedUserId();
        $response = $userId instanceof DataResponse ? $userId : null;

        if ($response === null) {
            $path = (string) $this->request->getParam('path', '');
            try {
                $listing = $this->folderConfigService->browseUserDirectories($userId, $path);
                $response = new DataResponse($listing);
            } catch (InvalidArgumentException|NotPermittedException|NotFoundException $e) {
                $response = $this->mapDomainException($e);
            }
        }

        return $response;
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
}
