<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Tests\Unit\Service;

use OCA\FolderVideoPlayer\Service\FolderConfigService;
use OCA\FolderVideoPlayer\Service\ProgressService;
use OCA\FolderVideoPlayer\Service\SafeNodeResolver;
use OCA\FolderVideoPlayer\Service\SubtitleService;
use OCA\FolderVideoPlayer\Service\VideoCatalogService;
use OCP\Files\File;
use OCP\Files\Folder;
use PHPUnit\Framework\TestCase;

class VideoCatalogServiceTest extends TestCase
{
    public function testListFolderFiltersNonVideoAndHiddenFilesAndSearchesCaseInsensitively(): void
    {
        $roots = [['id' => 'rk1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global']];

        $folderService = $this->createMock(FolderConfigService::class);
        $folderService->method('getEffectiveRoots')->willReturn($roots);

        $subFolder = $this->createMock(Folder::class);
        $subFolder->method('isReadable')->willReturn(true);
        $subFolder->method('getName')->willReturn('SciFi');
        $subFolder->method('getMTime')->willReturn(1700000100);
        $subFolder->method('getDirectoryListing')->willReturn([]);

        $mp4File = $this->createMock(File::class);
        $mp4File->method('isReadable')->willReturn(true);
        $mp4File->method('getId')->willReturn(101);
        $mp4File->method('getName')->willReturn('Interstellar.mp4');
        $mp4File->method('getSize')->willReturn(104857600);
        $mp4File->method('getMTime')->willReturn(1700000500);

        $aviFile = $this->createMock(File::class);
        $aviFile->method('isReadable')->willReturn(true);
        $aviFile->method('getId')->willReturn(102);
        $aviFile->method('getName')->willReturn('ClassicFilm.avi');
        $aviFile->method('getSize')->willReturn(52428800);
        $aviFile->method('getMTime')->willReturn(1700000200);

        $pdfFile = $this->createMock(File::class);
        $pdfFile->method('isReadable')->willReturn(true);
        $pdfFile->method('getName')->willReturn('manual.pdf');

        $hiddenVideo = $this->createMock(File::class);
        $hiddenVideo->method('isReadable')->willReturn(true);
        $hiddenVideo->method('getName')->willReturn('.secret.mp4');

        $rootFolderNode = $this->createMock(Folder::class);
        $rootFolderNode->method('isReadable')->willReturn(true);
        $rootFolderNode->method('getDirectoryListing')->willReturn([
            $subFolder,
            $mp4File,
            $aviFile,
            $pdfFile,
            $hiddenVideo,
        ]);

        $resolver = $this->createMock(SafeNodeResolver::class);
        $resolver->method('resolveNodeInRoot')->willReturn([
            'root' => $roots[0],
            'rootFolder' => $rootFolderNode,
            'node' => $rootFolderNode,
            'relativePath' => '',
        ]);
        $resolver->method('resolveConfiguredRootFolder')->willReturn([
            'root' => $roots[0],
            'folder' => $rootFolderNode,
        ]);

        $progressService = $this->createMock(ProgressService::class);
        $progressService->method('getProgressMapForRoot')->willReturn([
            '/Interstellar.mp4' => [
                'rootId' => 'rk1',
                'relativePath' => '/Interstellar.mp4',
                'currentTime' => 600.0,
                'duration' => 1800.0,
                'progressRatio' => 0.3333,
                'completed' => false,
                'updatedAt' => 1700000600,
            ],
        ]);

        $catalogService = new VideoCatalogService(
            $folderService,
            $resolver,
            new SubtitleService(),
            $progressService
        );

        $listed = $catalogService->listFolder('alice', 'rk1', '', 'name_asc');
        $this->assertCount(1, $listed['folders']);
        $this->assertSame('SciFi', $listed['folders'][0]['name']);
        $this->assertCount(2, $listed['videos']);
        $this->assertSame('ClassicFilm.avi', $listed['videos'][0]['name']);
        $this->assertTrue($listed['videos'][0]['isLegacyFormat']);
        $this->assertSame('Interstellar.mp4', $listed['videos'][1]['name']);
        $this->assertFalse($listed['videos'][1]['isLegacyFormat']);
        $this->assertNotNull($listed['videos'][1]['progress']);

        // Search case-insensitively
        $search = $catalogService->searchVideos('alice', 'interSTELLAR', 'date_desc');
        $this->assertCount(1, $search['videos']);
        $this->assertSame('Interstellar.mp4', $search['videos'][0]['name']);

        // Empty query returns empty results
        $emptySearch = $catalogService->searchVideos('alice', '   ');
        $this->assertSame([], $emptySearch['videos']);
        $this->assertSame('video/mp4', $catalogService->getMimeTypeForFilename('clip.mp4'));
        $this->assertSame('application/octet-stream', $catalogService->getMimeTypeForFilename('clip.unknown'));

        // Cache hit updates progress from progressService
        $cache = $this->createMock(\OCP\ICache::class);
        $cache->method('get')->willReturn([
            'root' => ['id' => 'rk1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global'],
            'currentPath' => '/',
            'breadcrumbs' => [],
            'folders' => [],
            'videos' => [['relativePath' => '/Interstellar.mp4', 'progress' => null]],
        ]);
        $cacheFactory = $this->createMock(\OCP\ICacheFactory::class);
        $cacheFactory->method('createDistributed')->willReturn($cache);
        $cachedCatalog = new VideoCatalogService($folderService, $resolver, new SubtitleService(), $progressService, $cacheFactory);
        $hit = $cachedCatalog->listFolder('alice', 'rk1', '', 'name_asc', false);
        $this->assertCount(1, $hit['videos']);

        // Non-folder target throws NotFoundException
        $fileResolver = $this->createMock(SafeNodeResolver::class);
        $fileResolver->method('resolveNodeInRoot')->willReturn([
            'root' => ['id' => 'rk1', 'path' => '/Movies', 'label' => 'Movies', 'scope' => 'global'],
            'rootFolder' => $this->createMock(Folder::class),
            'node' => $this->createMock(File::class),
            'relativePath' => '/Interstellar.mp4',
        ]);
        $badCatalog = new VideoCatalogService($folderService, $fileResolver, new SubtitleService(), $progressService);
        $this->expectException(\OCP\Files\NotFoundException::class);
        $badCatalog->listFolder('alice', 'rk1', '/Interstellar.mp4');
    }

    public function testDvdVobTitlesAreSupportedWhileMenuFilesAreHidden(): void
    {
        $catalogService = new VideoCatalogService(
            $this->createMock(FolderConfigService::class),
            $this->createMock(SafeNodeResolver::class),
            new SubtitleService(),
            $this->createMock(ProgressService::class)
        );

        foreach (['VTS_01_1.VOB', 'vts_12_9.vob', 'VTS_01_10.VOB', 'Holiday.vob'] as $title) {
            $this->assertTrue($catalogService->isSupportedVideoFilename($title), $title);
            $this->assertTrue($catalogService->requiresTranscodeFallback($title), $title);
            $this->assertSame('video/dvd', $catalogService->getMimeTypeForFilename($title), $title);
        }
        foreach (['VIDEO_TS.VOB', 'video_ts.vob', 'VTS_01_0.VOB', 'VTS_01_0.IFO', 'VTS_01_0.BUP'] as $nonTitle) {
            $this->assertFalse($catalogService->isSupportedVideoFilename($nonTitle), $nonTitle);
        }
    }
}
