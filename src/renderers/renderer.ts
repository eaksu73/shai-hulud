import type { GameEvent, GameState } from '../game/types.ts';

export interface IGameRenderer {
  mount(container: HTMLElement): void;
  setActive(active: boolean): void;
  resize(width: number, height: number): void;
  setZoom(zoomFactor: number): void;
  render(state: GameState, dt: number): void;
  handleEvents(events: GameEvent[], state: GameState): void;
  screenToWorldDirection(
    clientX: number,
    clientY: number,
    state: GameState,
  ): { dx: number; dz: number } | null;
  dispose(): void;
}
