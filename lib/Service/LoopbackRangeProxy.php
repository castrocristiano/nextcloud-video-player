<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Service;

use OCP\ICache;
use OCP\ICacheFactory;

/**
 * Ephemeral 127.0.0.1 HTTP Range proxy for streaming seekable Nextcloud resources
 * to FFmpeg without buffering the entire media file in memory or on disk.
 */
class LoopbackRangeProxy
{
    public const BLOCK_SIZE = 65536; // 64 KB (matches SFTP packet size for fast seek probes)
    private const MEM_MAX_BLOCKS = 256; // 16 MB in-memory block cache
    private const HEAD_CACHE_BYTES = 524288; // 512 KB header
    private const TAIL_CACHE_BYTES = 2097152; // 2 MB tail/index
    private const BLOCK_CACHE_TTL = 3600;

    public function __construct(
        private ?ICacheFactory $cacheFactory = null
    ) {
    }

    /**
     * @param resource $inputStream
     * @param resource $server
     * @param callable(string): list<string> $commandBuilder
     * @param callable(string): void $writer
     * @param array{cacheKeyPrefix?: ?string, streamReopener?: null|callable(): (resource|false), shouldAbort?: null|callable(): bool} $options
     */
    public function serve(
        $inputStream,
        int $fileSize,
        $server,
        callable $commandBuilder,
        callable $writer,
        array $options = []
    ): bool {
        $cacheKeyPrefix = $options['cacheKeyPrefix'] ?? null;
        $streamReopener = $options['streamReopener'] ?? null;
        $shouldAbort = $options['shouldAbort'] ?? null;
        $address = @stream_socket_get_name($server, false);
        if (!is_string($address) || $address === '') {
            @fclose($server);
            @fclose($inputStream);
            return false;
        }

        $blockCache = $this->initDistributedBlockCache($cacheKeyPrefix);
        /** @var array<int, string> $memBlocks */
        $memBlocks = [];

        @stream_set_blocking($server, false);
        $token = bin2hex(random_bytes(16));
        $loopbackUrl = sprintf('%s://%s/%s', 'http', $address, $token); // NOSONAR: local 127.0.0.1 ephemeral FFmpeg proxy
        $cmd = $commandBuilder($loopbackUrl);
        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ];

        $process = @proc_open($cmd, $descriptors, $pipes);
        if (!is_resource($process)) {
            @fclose($server);
            @fclose($inputStream);
            return false;
        }

        @fclose($pipes[0]);
        @stream_set_blocking($pipes[1], false);
        @stream_set_blocking($pipes[2], false);

        /** @var array<int, array{sock: resource, req: string, buf: string, pos: int, rem: int, ready: bool}> $clients */
        $clients = [];

        /** @var array{inputStream: resource, fileSize: int, token: string, server: resource, pipes: array<int, resource>, blockCache: ?ICache, cacheKeyPrefix: ?string, streamReopener: ?callable} $loopContext */
        $loopContext = [
            'inputStream' => $inputStream,
            'fileSize' => $fileSize,
            'token' => $token,
            'server' => $server,
            'pipes' => $pipes,
            'blockCache' => $blockCache,
            'cacheKeyPrefix' => $cacheKeyPrefix,
            'streamReopener' => $streamReopener,
        ];

        $completed = false;
        try {
            $completed = $this->runLoopbackEventLoop($loopContext, $clients, $memBlocks, $writer, $shouldAbort);
        } finally {
            foreach ($clients as $c) {
                if (is_resource($c['sock'])) {
                    @fclose($c['sock']);
                }
            }
            foreach ([1, 2] as $idx) {
                if (isset($pipes[$idx]) && is_resource($pipes[$idx])) {
                    @fclose($pipes[$idx]);
                }
            }
            if (!$completed) {
                @proc_terminate($process);
            }
            $exitCode = @proc_close($process);
            @fclose($server);
            if (is_resource($loopContext['inputStream'])) {
                @fclose($loopContext['inputStream']);
            }
        }
        return $completed && $exitCode === 0 && connection_aborted() === 0;
    }

    /**
     * @param array{sock: resource, req: string, buf: string, pos: int, rem: int, ready: bool} $client
     */
    public function prepareHttpResponse(array &$client, string $expectedToken, int $fileSize): void
    {
        $requestLines = explode("\r\n", $client['req']);
        $firstLine = $requestLines[0] ?? '';
        $parts = explode(' ', $firstLine);
        $path = $parts[1] ?? '';

        if (!hash_equals('/' . $expectedToken, $path)) {
            $client['buf'] = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            $client['rem'] = 0;
            $client['ready'] = true;
            $client['req'] = '';
            return;
        }

        $start = 0;
        $end = $fileSize - 1;
        $hasRange = false;

        if (preg_match('/^Range:\s*bytes=(\d+)-(\d*)/im', $client['req'], $matches) === 1) {
            $hasRange = true;
            $start = max(0, min($fileSize - 1, (int) $matches[1]));
            if ($matches[2] !== '') {
                $end = max($start, min($fileSize - 1, (int) $matches[2]));
            }
        }

        $length = max(0, $end - $start + 1);
        $statusLine = $hasRange ? 'HTTP/1.1 206 Partial Content' : 'HTTP/1.1 200 OK';
        $headers = $statusLine . "\r\n"
            . "Content-Length: {$length}\r\n"
            . "Accept-Ranges: bytes\r\n";
        if ($hasRange) {
            $headers .= "Content-Range: bytes {$start}-{$end}/{$fileSize}\r\n";
        }
        $headers .= "Connection: close\r\n\r\n";

        $client['buf'] = $headers;
        $client['pos'] = $start;
        $client['rem'] = $length;
        $client['ready'] = true;
        $client['req'] = '';
    }

    /**
     * Reads a chunk at the given offset using an in-memory 256 KB block cache and distributed
     * Nextcloud cache for header/tail index regions to avoid repeated SFTP round-trips.
     *
     * @param resource $inputStream
     * @param array<int, string> $memBlocks
     */
    public function readCachedSeekableChunk(
        $inputStream,
        int $offset,
        int $length,
        int $fileSize,
        array &$memBlocks,
        ?ICache $blockCache,
        ?string $cacheKeyPrefix
    ): string {
        if ($offset >= $fileSize || $length <= 0) {
            return '';
        }

        $blockIdx = intdiv($offset, self::BLOCK_SIZE);
        $blockStart = $blockIdx * self::BLOCK_SIZE;
        $inBlockOffset = $offset - $blockStart;

        if (!isset($memBlocks[$blockIdx])) {
            $blockData = $this->loadSeekableBlock(
                $inputStream,
                $blockIdx,
                $blockStart,
                $fileSize,
                $blockCache,
                $cacheKeyPrefix
            );
            if ($blockData === null) {
                return '';
            }
            $this->storeMemBlock($memBlocks, $blockIdx, $blockData);
        }

        $data = $memBlocks[$blockIdx];
        return $inBlockOffset < strlen($data) ? (string) substr($data, $inBlockOffset, $length) : '';
    }

    private function initDistributedBlockCache(?string $cacheKeyPrefix): ?ICache
    {
        if ($cacheKeyPrefix === null || $this->cacheFactory === null) {
            return null;
        }
        try {
            return $this->cacheFactory->createDistributed('ncvp_media_blocks');
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * @param array{inputStream: resource, fileSize: int, token: string, server: resource, pipes: array<int, resource>, blockCache: ?ICache, cacheKeyPrefix: ?string, streamReopener: ?callable} $ctx
     * @param array<int, array{sock: resource, req: string, buf: string, pos: int, rem: int, ready: bool}> $clients
     * @param array<int, string> $memBlocks
     * @param callable(string): void $writer
     * @param null|callable(): bool $shouldAbort
     */
    private function runLoopbackEventLoop(array &$ctx, array &$clients, array &$memBlocks, callable $writer, ?callable $shouldAbort = null): bool
    {
        $server = $ctx['server'];
        $pipes = $ctx['pipes'];
        $lastAbortCheck = microtime(true);
        $completed = false;

        while (connection_aborted() === 0 && !$this->shouldAbortLoopback($shouldAbort, $lastAbortCheck)) {
            $read = $this->collectLoopbackReadHandles($server, $pipes);
            $write = $this->collectClientWriteSockets($clients, $read);

            if ($this->isLoopbackStreamDone($read, $write, $server, $pipes)) {
                $completed = true;
                break;
            }

            $writeParam = $write !== [] ? $write : null;
            $except = null;
            if (@stream_select($read, $writeParam, $except, 0, 50000) === false) {
                break;
            }

            $this->acceptLoopbackClient($server, $read, $clients);
            $this->serviceLoopbackClients($ctx, $clients, $read, $writeParam, $memBlocks);
            $this->drainPipes($pipes, $read, $writer);
        }
        return $completed;
    }

    /**
     * @param resource $server
     * @param array<int, resource> $pipes
     * @return list<resource>
     */
    private function collectLoopbackReadHandles($server, array $pipes): array
    {
        $read = [$server];
        foreach ([1, 2] as $idx) {
            if (isset($pipes[$idx]) && is_resource($pipes[$idx]) && !@feof($pipes[$idx])) {
                $read[] = $pipes[$idx];
            }
        }
        return $read;
    }

    /**
     * @param list<resource> $read
     * @param list<resource> $write
     * @param resource $server
     * @param array<int, resource> $pipes
     */
    private function isLoopbackStreamDone(array $read, array $write, $server, array $pipes): bool
    {
        if ($read !== [$server] || $write !== []) {
            return false;
        }
        return !is_resource($pipes[1]) || @feof($pipes[1]);
    }

    private function shouldAbortLoopback(?callable $shouldAbort, float &$lastAbortCheck): bool
    {
        if ($shouldAbort === null) {
            return false;
        }
        $now = microtime(true);
        if (($now - $lastAbortCheck) < 0.5) {
            return false;
        }
        $lastAbortCheck = $now;
        return (bool) $shouldAbort();
    }

    /**
     * @param array<int, resource> $pipes
     * @param list<resource> $read
     * @param callable(string): void $writer
     */
    private function drainPipes(array $pipes, array $read, callable $writer): void
    {
        if (isset($pipes[1]) && in_array($pipes[1], $read, true)) {
            $outChunk = @fread($pipes[1], 65536);
            if ($outChunk !== false && $outChunk !== '') {
                $writer($outChunk);
            }
        }
        if (isset($pipes[2]) && in_array($pipes[2], $read, true)) {
            @fread($pipes[2], 65536);
        }
    }

    /**
     * @param array<int, array{sock: resource, req: string, buf: string, pos: int, rem: int, ready: bool}> $clients
     * @param list<resource> $read
     * @return list<resource>
     */
    private function collectClientWriteSockets(array $clients, array &$read): array
    {
        $write = [];
        foreach ($clients as $c) {
            if ($c['buf'] !== '' || $c['rem'] > 0) {
                $write[] = $c['sock'];
            } elseif (!$c['ready']) {
                $read[] = $c['sock'];
            }
        }
        return $write;
    }

    /**
     * @param resource $server
     * @param list<resource> $read
     * @param array<int, array{sock: resource, req: string, buf: string, pos: int, rem: int, ready: bool}> $clients
     */
    private function acceptLoopbackClient($server, array $read, array &$clients): void
    {
        if (!in_array($server, $read, true)) {
            return;
        }
        $clientSock = @stream_socket_accept($server, 0);
        if (is_resource($clientSock)) {
            @stream_set_blocking($clientSock, false);
            $clients[(int) $clientSock] = [
                'sock' => $clientSock,
                'req' => '',
                'buf' => '',
                'pos' => 0,
                'rem' => 0,
                'ready' => false,
            ];
        }
    }

    /**
     * @param array{inputStream: resource, fileSize: int, token: string, server: resource, pipes: array<int, resource>, blockCache: ?ICache, cacheKeyPrefix: ?string, streamReopener: ?callable} $ctx
     * @param array<int, array{sock: resource, req: string, buf: string, pos: int, rem: int, ready: bool}> $clients
     * @param list<resource> $read
     * @param null|list<resource> $writeParam
     * @param array<int, string> $memBlocks
     */
    private function serviceLoopbackClients(array &$ctx, array &$clients, array $read, ?array $writeParam, array &$memBlocks): void
    {
        foreach ($clients as $cid => &$c) {
            if (!$this->readLoopbackClientRequest($c, $read, $ctx['token'], $ctx['fileSize'])) {
                @fclose($c['sock']);
                unset($clients[$cid]);
                continue;
            }

            if ($writeParam !== null && in_array($c['sock'], $writeParam, true)) {
                $keepOpen = $this->writeLoopbackClientResponse($ctx, $c, $memBlocks);
                if (!$keepOpen) {
                    @fclose($c['sock']);
                    unset($clients[$cid]);
                }
            }
        }
        unset($c);
    }

    /**
     * @param array{sock: resource, req: string, buf: string, pos: int, rem: int, ready: bool} $client
     * @param list<resource> $read
     */
    private function readLoopbackClientRequest(array &$client, array $read, string $token, int $fileSize): bool
    {
        if (!in_array($client['sock'], $read, true)) {
            return true;
        }
        $data = @fread($client['sock'], 8192);
        if ($data === false || $data === '') {
            return false;
        }
        $client['req'] .= $data;
        if (str_contains($client['req'], "\r\n\r\n")) {
            $this->prepareHttpResponse($client, $token, $fileSize);
        }
        return true;
    }

    /**
     * @param array{inputStream: resource, fileSize: int, token: string, server: resource, pipes: array<int, resource>, blockCache: ?ICache, cacheKeyPrefix: ?string, streamReopener: ?callable} $ctx
     * @param array{sock: resource, req: string, buf: string, pos: int, rem: int, ready: bool} $client
     * @param array<int, string> $memBlocks
     */
    private function writeLoopbackClientResponse(array &$ctx, array &$client, array &$memBlocks): bool
    {
        if ($client['buf'] === '' && $client['rem'] > 0) {
            $chunk = $this->readChunkForContext(
                $ctx,
                $client['pos'],
                min(131072, $client['rem']),
                $memBlocks
            );
            if ($chunk === '') {
                $client['rem'] = 0;
            } else {
                $client['buf'] = $chunk;
                $client['pos'] += strlen($chunk);
                $client['rem'] -= strlen($chunk);
            }
        }

        if ($client['buf'] !== '') {
            $written = @fwrite($client['sock'], $client['buf']);
            if ($written === false) {
                return false;
            }
            if ($written > 0) {
                $client['buf'] = (string) substr($client['buf'], $written);
            }
        }

        return !($client['buf'] === '' && $client['rem'] <= 0);
    }

    /**
     * @param array{inputStream: resource, fileSize: int, token: string, server: resource, pipes: array<int, resource>, blockCache: ?ICache, cacheKeyPrefix: ?string, streamReopener: ?callable} $ctx
     * @param array<int, string> $memBlocks
     */
    private function readChunkForContext(array &$ctx, int $offset, int $length, array &$memBlocks): string
    {
        $chunk = $this->readCachedSeekableChunk(
            $ctx['inputStream'],
            $offset,
            $length,
            $ctx['fileSize'],
            $memBlocks,
            $ctx['blockCache'],
            $ctx['cacheKeyPrefix']
        );

        $reopener = $ctx['streamReopener'] ?? null;
        if ($chunk === '' && $offset < $ctx['fileSize'] && $length > 0 && is_callable($reopener)) {
            if (is_resource($ctx['inputStream'])) {
                @fclose($ctx['inputStream']);
            }
            $reopened = $reopener();
            if (is_resource($reopened)) {
                $ctx['inputStream'] = $reopened;
                $chunk = $this->readCachedSeekableChunk(
                    $ctx['inputStream'],
                    $offset,
                    $length,
                    $ctx['fileSize'],
                    $memBlocks,
                    $ctx['blockCache'],
                    $ctx['cacheKeyPrefix']
                );
            }
        }

        return $chunk;
    }

    /**
     * @param resource $inputStream
     */
    private function loadSeekableBlock(
        $inputStream,
        int $blockIdx,
        int $blockStart,
        int $fileSize,
        ?ICache $blockCache,
        ?string $cacheKeyPrefix
    ): ?string {
        $isHeaderOrTail = $blockStart < self::HEAD_CACHE_BYTES
            || $blockStart >= max(0, $fileSize - self::TAIL_CACHE_BYTES);
        $distKey = ($blockCache !== null && $cacheKeyPrefix !== null && $isHeaderOrTail)
            ? $cacheKeyPrefix . '_' . $blockIdx
            : null;

        if ($distKey !== null) {
            $cached = $blockCache->get($distKey);
            if (is_string($cached) && $cached !== '') {
                return $cached;
            }
        }

        @fseek($inputStream, $blockStart);
        $toRead = min(self::BLOCK_SIZE, $fileSize - $blockStart);
        $readData = $this->readExactStreamBytes($inputStream, $toRead);
        if ($readData === '') {
            return null;
        }
        if ($distKey !== null) {
            $blockCache->set($distKey, $readData, self::BLOCK_CACHE_TTL);
        }
        return $readData;
    }

    /**
     * @param resource $inputStream
     */
    private function readExactStreamBytes($inputStream, int $toRead): string
    {
        $readData = '';
        while (strlen($readData) < $toRead) {
            $part = @fread($inputStream, $toRead - strlen($readData));
            if ($part === false || $part === '') {
                break;
            }
            $readData .= $part;
        }
        return $readData;
    }

    /**
     * @param array<int, string> $memBlocks
     */
    private function storeMemBlock(array &$memBlocks, int $blockIdx, string $blockData): void
    {
        if (count($memBlocks) >= self::MEM_MAX_BLOCKS) {
            $firstKey = array_key_first($memBlocks);
            if ($firstKey !== null) {
                unset($memBlocks[$firstKey]);
            }
        }
        $memBlocks[$blockIdx] = $blockData;
    }
}
