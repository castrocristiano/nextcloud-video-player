<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\BackgroundJob;

use OCA\FolderVideoPlayer\Service\PlaybackSessionService;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\BackgroundJob\TimedJob;

class SessionCleanupJob extends TimedJob
{
    public const INTERVAL_SECONDS = 900; // 15 minutes

    public function __construct(
        ITimeFactory $time,
        private PlaybackSessionService $sessionService
    ) {
        parent::__construct($time);
        $this->setInterval(self::INTERVAL_SECONDS);
    }

    public function run(mixed $argument): void
    {
        $this->sessionService->cleanupExpiredSessions();
    }
}
