<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Tests\Unit\Service;

use OCA\FolderVideoPlayer\Service\LoopbackRangeProxy;
use OCP\ICache;
use OCP\ICacheFactory;
use PHPUnit\Framework\TestCase;

class LoopbackRangeProxyTest extends TestCase
{
    public function testPrepareHttpResponseHandlesValidRangeFullAndForbidden(): void
    {
        $proxy = new LoopbackRangeProxy();

        $sock = fopen('php://memory', 'r+');
        $this->assertIsResource($sock);

        try {
            $forbiddenClient = [
                'sock' => $sock,
                'req' => "GET /wrong HTTP/1.1\r\n\r\n",
                'buf' => '',
                'pos' => 0,
                'rem' => 0,
                'ready' => false,
            ];
            $proxy->prepareHttpResponse($forbiddenClient, 'tok123', 1000);
            $this->assertStringStartsWith('HTTP/1.1 403 Forbidden', $forbiddenClient['buf']);
            $this->assertSame(0, $forbiddenClient['rem']);

            $rangeClient = [
                'sock' => $sock,
                'req' => "GET /tok123 HTTP/1.1\r\nRange: bytes=100-299\r\n\r\n",
                'buf' => '',
                'pos' => 0,
                'rem' => 0,
                'ready' => false,
            ];
            $proxy->prepareHttpResponse($rangeClient, 'tok123', 1000);
            $this->assertStringContainsString('HTTP/1.1 206 Partial Content', $rangeClient['buf']);
            $this->assertStringContainsString('Content-Range: bytes 100-299/1000', $rangeClient['buf']);
            $this->assertSame(100, $rangeClient['pos']);
            $this->assertSame(200, $rangeClient['rem']);

            $fullClient = [
                'sock' => $sock,
                'req' => "GET /tok123 HTTP/1.1\r\n\r\n",
                'buf' => '',
                'pos' => 0,
                'rem' => 0,
                'ready' => false,
            ];
            $proxy->prepareHttpResponse($fullClient, 'tok123', 1000);
            $this->assertStringContainsString('HTTP/1.1 200 OK', $fullClient['buf']);
            $this->assertSame(0, $fullClient['pos']);
            $this->assertSame(1000, $fullClient['rem']);
        } finally {
            fclose($sock);
        }
    }

    public function testReadCachedSeekableChunkUsesDistributedAndMemoryCache(): void
    {
        $cache = $this->createMock(ICache::class);
        $cache->expects($this->once())
            ->method('get')
            ->with('pref_0')
            ->willReturn(null);
        $cache->expects($this->once())
            ->method('set')
            ->with('pref_0', '0123456789ABCDEF', 3600);

        $proxy = new LoopbackRangeProxy($this->createMock(ICacheFactory::class));
        $stream = fopen('php://memory', 'r+');
        $this->assertIsResource($stream);
        fwrite($stream, '0123456789ABCDEF');
        rewind($stream);

        try {
            $memBlocks = [];
            $first = $proxy->readCachedSeekableChunk($stream, 2, 4, 16, $memBlocks, $cache, 'pref');
            $this->assertSame('2345', $first);
            $this->assertArrayHasKey(0, $memBlocks);

            // Second read hits $memBlocks directly without calling $cache->get again
            $second = $proxy->readCachedSeekableChunk($stream, 10, 4, 16, $memBlocks, $cache, 'pref');
            $this->assertSame('ABCD', $second);

            // Out-of-bounds offset returns empty string
            $this->assertSame('', $proxy->readCachedSeekableChunk($stream, 20, 4, 16, $memBlocks, $cache, 'pref'));
        } finally {
            fclose($stream);
        }
    }

    public function testServeStreamsRangeSliceOverLoopbackTcp(): void
    {
        $server = @stream_socket_server('tcp://127.0.0.1:0');
        if (!is_resource($server)) {
            $this->markTestSkipped('Local TCP socket binding not available');
        }

        $input = fopen('php://memory', 'r+');
        $this->assertIsResource($input);
        fwrite($input, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
        rewind($input);

        $proxy = new LoopbackRangeProxy();
        $received = '';

        $proxy->serve(
            $input,
            26,
            $server,
            static fn (string $url): array => [
                PHP_BINARY,
                '-r',
                '$ctx = stream_context_create(["http" => ["header" => "Range: bytes=2-7\r\n"]]); echo file_get_contents($argv[1], false, $ctx);',
                $url,
            ],
            static function (string $chunk) use (&$received): void {
                $received .= $chunk;
            },
            ['cacheKeyPrefix' => 'test_prefix']
        );

        $this->assertSame('CDEFGH', $received);
    }

    public function testServeReopensStreamWhenInitialHandleFailsAfterEof(): void
    {
        $server = @stream_socket_server('tcp://127.0.0.1:0');
        if (!is_resource($server)) {
            $this->markTestSkipped('Local TCP socket binding not available');
        }

        // Initial stream is already at EOF (simulates user-space stream wrapper stuck at eof=1)
        $exhausted = fopen('php://memory', 'r+');
        $this->assertIsResource($exhausted);
        while (!feof($exhausted)) {
            fread($exhausted, 8192);
        }

        $reopenCount = 0;
        $reopener = static function () use (&$reopenCount) {
            $reopenCount++;
            $fresh = fopen('php://memory', 'r+');
            if (is_resource($fresh)) {
                fwrite($fresh, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
                rewind($fresh);
            }
            return $fresh;
        };

        $proxy = new LoopbackRangeProxy();
        $received = '';

        $proxy->serve(
            $exhausted,
            26,
            $server,
            static fn (string $url): array => [
                PHP_BINARY,
                '-r',
                '$ctx = stream_context_create(["http" => ["header" => "Range: bytes=2-7\r\n"]]); echo file_get_contents($argv[1], false, $ctx);',
                $url,
            ],
            static function (string $chunk) use (&$received): void {
                $received .= $chunk;
            },
            [
                'cacheKeyPrefix' => 'reopen_prefix',
                'streamReopener' => $reopener,
            ]
        );

        $this->assertSame(1, $reopenCount);
        $this->assertSame('CDEFGH', $received);
    }
}
