import './styles/main.css';
import { GameEngine } from './game/gameEngine.ts';
import { HudController } from './ui/hudController.ts';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
if (!canvas) {
  throw new Error('Could not find #game-canvas element');
}

let hud: HudController;
const engine = new GameEngine(canvas, (snapshot) => {
  if (hud) hud.render(snapshot);
});
hud = new HudController(engine);

// Expose lightweight debug hook for automated inspection if needed
(window as unknown as { __RIM_BREAKER__?: { engine: GameEngine } }).__RIM_BREAKER__ = { engine };
