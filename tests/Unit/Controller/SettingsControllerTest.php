<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Tests\Unit\Controller;

use OCA\FolderVideoPlayer\Controller\SettingsController;
use OCA\FolderVideoPlayer\Service\FolderConfigService;
use OCA\FolderVideoPlayer\Settings\AdminSection;
use OCA\FolderVideoPlayer\Settings\AdminSettings;
use OCP\AppFramework\Http;
use OCP\IConfig;
use OCP\IGroupManager;
use OCP\IL10N;
use OCP\IRequest;
use OCP\IURLGenerator;
use OCP\IUser;
use OCP\IUserSession;
use PHPUnit\Framework\TestCase;

class SettingsControllerTest extends TestCase
{
    public function testNonAdminRejectedWithForbidden(): void
    {
        $request = $this->createMock(IRequest::class);
        $folderService = $this->createMock(FolderConfigService::class);
        $config = $this->createMock(IConfig::class);

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('alice');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $groupManager = $this->createMock(IGroupManager::class);
        $groupManager->method('isAdmin')->with('alice')->willReturn(false);

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnArgument(0);

        $controller = new SettingsController(
            'folder_video_player',
            $request,
            $folderService,
            $config,
            $userSession,
            $groupManager,
            $l10n
        );

        $resp = $controller->saveSettings();
        $this->assertSame(Http::STATUS_FORBIDDEN, $resp->getStatus());
        $this->assertSame(Http::STATUS_FORBIDDEN, $controller->getSettings()->getStatus());
    }

    public function testAdminSavesAndGetsSettingsAndRendersAdminForms(): void
    {
        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $k, mixed $d = null): mixed => match ($k) {
            'globalFolders' => [['path' => '/Movies', 'label' => 'Movies']],
            'ffmpegEnabled' => true,
            'ffmpegPath' => '/usr/bin/ffmpeg',
            'ffprobePath' => '/usr/bin/ffprobe',
            'sessionTtlSeconds' => 240,
            'maxConcurrentSessions' => 3,
            default => $d,
        });

        $folderService = $this->createMock(FolderConfigService::class);
        $folderService->method('saveGlobalFolders')
            ->willReturn([['id' => 'g1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global']]);
        $folderService->method('getGlobalConfiguredFolders')
            ->willReturn([['id' => 'g1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global']]);

        $config = $this->createMock(IConfig::class);
        $config->method('getAppValue')->willReturnCallback(static fn (string $app, string $key, string $def = ''): string => match ($key) {
            'ffmpeg_enabled' => '1',
            'session_ttl_seconds' => '240',
            'max_concurrent_sessions' => '3',
            default => $def,
        });

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('admin');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $groupManager = $this->createMock(IGroupManager::class);
        $groupManager->method('isAdmin')->with('admin')->willReturn(true);

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnArgument(0);

        $controller = new SettingsController(
            'folder_video_player',
            $request,
            $folderService,
            $config,
            $userSession,
            $groupManager,
            $l10n
        );

        $saveResp = $controller->saveSettings();
        $this->assertSame(Http::STATUS_OK, $saveResp->getStatus());
        $data = $saveResp->getData();
        $this->assertTrue($data['ffmpegEnabled']);
        $this->assertSame(240, $data['sessionTtlSeconds']);
        $this->assertSame(3, $data['maxConcurrentSessions']);
        $this->assertSame(2, $data['ffmpegThreads']);
        $this->assertSame(2, $data['maxConcurrentTranscodes']);
        $this->assertSame(512, $data['transcodeCacheMaxMb']);
        $this->assertTrue($data['ffmpegLowPriority']);

        $getResp = $controller->getSettings();
        $this->assertSame(Http::STATUS_OK, $getResp->getStatus());
        $getData = $getResp->getData();
        $this->assertArrayHasKey('ffmpegThreads', $getData);
        $this->assertArrayHasKey('maxConcurrentTranscodes', $getData);
        $this->assertArrayHasKey('transcodeCacheMaxMb', $getData);
        $this->assertArrayHasKey('ffmpegLowPriority', $getData);

        $urlGen = $this->createMock(IURLGenerator::class);
        $urlGen->method('imagePath')->willReturn('/img/app.svg');
        $section = new AdminSection($l10n, $urlGen);
        $this->assertSame('folder_video_player', $section->getID());
        $this->assertSame('Video Player', $section->getName());
        $this->assertSame(75, $section->getPriority());
        $this->assertSame('/img/app.svg', $section->getIcon());

        $adminSettings = new AdminSettings($folderService, $config);
        $form = $adminSettings->getForm();
        $this->assertSame('admin', $form->getTemplateName());
        $this->assertSame('folder_video_player', $adminSettings->getSection());
        $this->assertSame(50, $adminSettings->getPriority());
    }

    public function testSavePlaybackPoliciesPersistsAndEnforcesAdmin(): void
    {
        $store = [];
        $config = $this->createMock(IConfig::class);
        $config->method('setAppValue')->willReturnCallback(static function (string $app, string $key, string $val) use (&$store): void {
            $store[$key] = $val;
        });
        $config->method('getAppValue')->willReturnCallback(static function (string $app, string $key, string $def = '') use (&$store): string {
            return $store[$key] ?? $def;
        });

        $request = $this->createMock(IRequest::class);
        $request->method('getParam')->willReturnCallback(static fn (string $key, mixed $default = null): mixed => match ($key) {
            'globalFolders' => [],
            'playbackAutoEnabled' => true,
            'playbackAllowDirect' => true,
            'playbackAllowRemux' => true,
            'playbackAllowClientDecode' => true,
            'playbackAllowAudioOnly' => true,
            'playbackAllowVideoOnly' => false,
            'playbackAllowFull' => false,
            'hwAccelMode' => 'vaapi',
            default => $default,
        });

        $folderService = $this->createMock(FolderConfigService::class);
        $folderService->method('saveGlobalFolders')->willReturn([]);
        $folderService->method('getGlobalConfiguredFolders')->willReturn([]);

        $user = $this->createMock(IUser::class);
        $user->method('getUID')->willReturn('admin');
        $userSession = $this->createMock(IUserSession::class);
        $userSession->method('isLoggedIn')->willReturn(true);
        $userSession->method('getUser')->willReturn($user);

        $groupManager = $this->createMock(IGroupManager::class);
        $groupManager->method('isAdmin')->willReturnCallback(static fn (string $uid): bool => $uid === 'admin');

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')->willReturnArgument(0);

        $controller = new SettingsController(
            'folder_video_player',
            $request,
            $folderService,
            $config,
            $userSession,
            $groupManager,
            $l10n
        );

        $saveResp = $controller->saveSettings();
        $this->assertSame(Http::STATUS_OK, $saveResp->getStatus());
        $data = $saveResp->getData();
        $this->assertTrue($data['playbackAllowClientDecode']);
        $this->assertFalse($data['playbackAllowVideoOnly']);
        $this->assertFalse($data['playbackAllowFull']);
        $this->assertSame('vaapi', $data['hwAccelMode']);

        $resourceSvc = new \OCA\FolderVideoPlayer\Service\TranscodeResourceService($config);
        $this->assertTrue($resourceSvc->isPlaybackModeAllowed('remux'));
        $this->assertTrue($resourceSvc->isPlaybackModeAllowed('client_decode'));
        $this->assertFalse($resourceSvc->isPlaybackModeAllowed('video_only'));
        $this->assertFalse($resourceSvc->isPlaybackModeAllowed('full'));
        $this->assertSame('vaapi', $resourceSvc->getHwAccelMode());

        // Non-admin cannot save policies
        $regularUser = $this->createMock(IUser::class);
        $regularUser->method('getUID')->willReturn('bob');
        $nonAdminSession = $this->createMock(IUserSession::class);
        $nonAdminSession->method('isLoggedIn')->willReturn(true);
        $nonAdminSession->method('getUser')->willReturn($regularUser);

        $nonAdminController = new SettingsController(
            'folder_video_player',
            $request,
            $folderService,
            $config,
            $nonAdminSession,
            $groupManager,
            $l10n
        );
        $forbiddenResp = $nonAdminController->saveSettings();
        $this->assertSame(Http::STATUS_FORBIDDEN, $forbiddenResp->getStatus());
    }
}
