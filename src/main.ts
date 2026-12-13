import { Game } from './game/Game';

const game = new Game(document.getElementById('app')!);
game.init().catch((err) => {
  console.error(err);
  const t = document.getElementById('load-text');
  if (t) t.textContent = `Failed to load: ${err instanceof Error ? err.message : String(err)}`;
});

// dev-only handle for debugging in the console
if (import.meta.env.DEV) {
  (window as unknown as { __game: Game }).__game = game;
  void import('./dev/qa').then((m) => m.installQa(game as unknown as Record<string, unknown>));
}
