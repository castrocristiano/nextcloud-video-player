<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Controller;

use InvalidArgumentException;
use OCA\FolderVideoPlayer\Service\FolderConfigService;
use OCA\FolderVideoPlayer\Service\SafeNodeResolver;
use OCA\FolderVideoPlayer\Service\SubtitleService;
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
use OCP\IL10N;
use OCP\IRequest;
use OCP\IUserSession;

class CatalogController extends Controller
{
    public function __construct(
        string $appName,
        IRequest $request,
        private VideoCatalogService $catalogService,
        private FolderConfigService $folderConfigService,
        private SafeNodeResolver $safeNodeResolver,
        private SubtitleService $subtitleService,
        private IUserSession $userSession,
        private IL10N $l10n
    ) {
        parent::__construct($appName, $request);
    }

    /**
     * @NoAdminRequired
     * @NoCSRFRequired
     */
    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function listFolder(): DataResponse
    {
        $userId = $this->requireAuthenticatedUserId();
        $response = $userId instanceof DataResponse ? $userId : null;

        if ($response === null) {
            $rootId = (string) $this->request->getParam('rootId', '');
            $path = (string) $this->request->getParam('path', '');
            $sortBy = (string) $this->request->getParam('sort', 'name_asc');
            $forceRefresh = filter_var($this->request->getParam('refresh', false), FILTER_VALIDATE_BOOLEAN);

            try {
                $data = $this->catalogService->listFolder($userId, $rootId, $path, $sortBy, $forceRefresh);
                $response = new DataResponse($data);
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
    public function search(): DataResponse
    {
        $userId = $this->requireAuthenticatedUserId();
        $response = $userId instanceof DataResponse ? $userId : null;

        if ($response === null) {
            $query = (string) $this->request->getParam('q', '');
            $sortBy = (string) $this->request->getParam('sort', 'name_asc');
            $rootId = (string) $this->request->getParam('rootId', '');

            try {
                $data = $this->catalogService->searchVideos(
                    $userId,
                    $query,
                    $sortBy,
                    $rootId !== '' ? $rootId : null
                );
                $response = new DataResponse($data);
            } catch (InvalidArgumentException $e) {
                $response = $this->errorResponse($this->l10n->t($e->getMessage()), Http::STATUS_BAD_REQUEST);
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
    public function serveSubtitle(string $rootId): Response
    {
        $userId = $this->requireAuthenticatedUserId();
        $response = $userId instanceof DataResponse ? $userId : null;

        if ($response === null) {
            $path = (string) $this->request->getParam('path', '');
            $offsetSeconds = max(0.0, (float) $this->request->getParam('offset', 0));
            $syncDelaySeconds = (float) $this->request->getParam('delay', 0);
            $totalShiftSeconds = $syncDelaySeconds - $offsetSeconds;

            try {
                $effectiveRoots = $this->folderConfigService->getEffectiveRoots($userId);
                $vttContent = $this->subtitleService->getWebVttForPath(
                    $userId,
                    $rootId,
                    $path,
                    $effectiveRoots,
                    $this->safeNodeResolver
                );
                if (abs($totalShiftSeconds) >= 0.001) {
                    $vttContent = $this->subtitleService->shiftWebVttTimestamps($vttContent, $totalShiftSeconds);
                }

                $response = new class($vttContent) extends Response implements ICallbackResponse {
                    public function __construct(private string $body)
                    {
                        $this->setStatus(Http::STATUS_OK);
                        $this->addHeader('Content-Type', 'text/vtt; charset=utf-8');
                        $this->addHeader('Cache-Control', 'no-store');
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
