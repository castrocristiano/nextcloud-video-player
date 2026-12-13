<?php

declare(strict_types=1);

namespace OCA\FolderVideoPlayer\Tests\Unit\AppInfo;

use OCA\FolderVideoPlayer\AppInfo\Application;
use OCA\FolderVideoPlayer\Listener\UserLoggedOutListener;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IRegistrationContext;
use OCP\IContainer;
use OCP\IL10N;
use OCP\INavigationManager;
use OCP\IServerContainer;
use OCP\IURLGenerator;
use OCP\L10N\IFactory;
use OCP\User\Events\UserLoggedOutEvent;
use PHPUnit\Framework\TestCase;

class ApplicationTest extends TestCase
{
    public function testRegisterBindsL10nServiceAndLogoutListener(): void
    {
        $app = new Application();
        $capturedServiceFactory = null;

        $registrationContext = $this->createMock(IRegistrationContext::class);
        $registrationContext->expects($this->once())
            ->method('registerService')
            ->with(IL10N::class, $this->isType('callable'))
            ->willReturnCallback(static function (string $name, \Closure $closure) use (&$capturedServiceFactory): void {
                $capturedServiceFactory = $closure;
            });
        $registrationContext->expects($this->once())
            ->method('registerEventListener')
            ->with(UserLoggedOutEvent::class, UserLoggedOutListener::class);

        $app->register($registrationContext);
        $this->assertSame('folder_video_player', $app->getAppName());
        $this->assertIsCallable($capturedServiceFactory);

        $l10n = $this->createMock(IL10N::class);
        $factory = $this->createMock(IFactory::class);
        $factory->method('get')->with('folder_video_player')->willReturn($l10n);
        $container = $this->createMock(IContainer::class);
        $container->method('get')->with(IFactory::class)->willReturn($factory);

        $this->assertSame($l10n, $capturedServiceFactory($container));
    }

    public function testBootRegistersLocalizedNavigationEntry(): void
    {
        $app = new Application();

        $capturedClosure = null;
        $navManager = $this->createMock(INavigationManager::class);
        $navManager->expects($this->once())
            ->method('add')
            ->willReturnCallback(static function (callable $closure) use (&$capturedClosure): void {
                $capturedClosure = $closure;
            });

        $urlGen = $this->createMock(IURLGenerator::class);
        $urlGen->method('linkToRoute')
            ->with('folder_video_player.page.index')
            ->willReturn('/apps/folder_video_player/');
        $urlGen->method('imagePath')
            ->with('folder_video_player', 'app.svg')
            ->willReturn('/apps/folder_video_player/img/app.svg');

        $l10n = $this->createMock(IL10N::class);
        $l10n->method('t')
            ->with('Video Player')
            ->willReturn('Player de Vídeo');

        $l10nFactory = $this->createMock(IFactory::class);
        $l10nFactory->method('get')
            ->with('folder_video_player')
            ->willReturn($l10n);

        $container = $this->createMock(IServerContainer::class);
        $container->method('get')
            ->willReturnCallback(static fn (string $id): object => match ($id) {
                INavigationManager::class => $navManager,
                IURLGenerator::class => $urlGen,
                IFactory::class => $l10nFactory,
                default => throw new \RuntimeException("Unexpected service {$id}"),
            });

        $bootContext = $this->createMock(IBootContext::class);
        $bootContext->method('getServerContainer')->willReturn($container);

        $app->boot($bootContext);
        $this->assertIsCallable($capturedClosure);

        $entry = $capturedClosure();
        $this->assertSame('folder_video_player', $entry['id']);
        $this->assertSame('/apps/folder_video_player/', $entry['href']);
        $this->assertSame('/apps/folder_video_player/img/app.svg', $entry['icon']);
        $this->assertSame('Player de Vídeo', $entry['name']);
    }

    public function testSpanishL10nCatalogParityAndValidPlaceholders(): void
    {
        $root = dirname(__DIR__, 3);
        $ptRaw = file_get_contents($root . '/l10n/pt_BR.json');
        $esRaw = file_get_contents($root . '/l10n/es.json');
        $esJs = file_get_contents($root . '/l10n/es.js');

        $this->assertIsString($ptRaw);
        $this->assertIsString($esRaw);
        $this->assertIsString($esJs);

        /** @var array{translations: array<string, string|list<string>>, pluralForm: string} $ptData */
        $ptData = json_decode($ptRaw, true, 512, JSON_THROW_ON_ERROR);
        /** @var array{translations: array<string, string|list<string>>, pluralForm: string} $esData */
        $esData = json_decode($esRaw, true, 512, JSON_THROW_ON_ERROR);

        $this->assertSame('nplurals=2; plural=(n != 1);', $esData['pluralForm']);
        $this->assertSame(array_keys($ptData['translations']), array_keys($esData['translations']));

        foreach ($esData['translations'] as $key => $value) {
            if (is_array($value)) {
                $this->assertCount(2, $value);
                $this->assertNotSame('', trim($value[0]));
                $this->assertNotSame('', trim($value[1]));
            } else {
                $this->assertNotSame('', trim($value));
                preg_match_all('/\{(\w+)\}/', $key, $expectedVars);
                preg_match_all('/\{(\w+)\}/', $value, $actualVars);
                $this->assertSame($expectedVars[1], $actualVars[1], "Placeholder mismatch for key: {$key}");
            }
            $this->assertStringContainsString((string) json_encode($key, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $esJs);
        }
    }
}
