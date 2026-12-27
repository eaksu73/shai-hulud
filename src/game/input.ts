import { CAMERA_ZOOM_STEP } from './config.ts';
import type { GameState, InputState } from './types.ts';

export interface InputCallbacks {
  onToggleMode?: () => void;
  onTogglePause?: () => void;
  onToggleMute?: () => void;
  onZoomDelta?: (delta: number) => void;
  onUserGesture?: () => void;
}

export class InputManager {
  private element: HTMLElement;
  private callbacks: InputCallbacks;
  private keys = new Set<string>();
  private pointerX = 0;
  private pointerY = 0;
  private hasPointer = false;
  private pointerDown = false;
  private lastMode: 'pointer' | 'keyboard' = 'keyboard';
  private touchActive = false;
  private touchOriginX = 0;
  private touchOriginY = 0;

  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerUp: () => void;
  private boundWheel: (e: WheelEvent) => void;
  private boundBlur: () => void;

  constructor(element: HTMLElement, callbacks: InputCallbacks) {
    this.element = element;
    this.callbacks = callbacks;

    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundPointerMove = this.handlePointerMove.bind(this);
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundWheel = this.handleWheel.bind(this);
    this.boundBlur = this.handleBlur.bind(this);

    window.addEventListener('keydown', this.boundKeyDown, { passive: false });
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    this.element.addEventListener('pointermove', this.boundPointerMove);
    this.element.addEventListener('pointerdown', this.boundPointerDown);
    this.element.addEventListener('wheel', this.boundWheel, { passive: false });
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerUp);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.callbacks.onUserGesture?.();

    const code = e.code;
    if (code === 'Space' || code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Tab') {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === 'KeyV' || code === 'Tab') {
        this.callbacks.onToggleMode?.();
        return;
      }
      if (code === 'KeyP' || code === 'Escape') {
        this.callbacks.onTogglePause?.();
        return;
      }
      if (code === 'KeyM') {
        this.callbacks.onToggleMute?.();
        return;
      }
    }

    this.keys.add(code);
    if (code === 'KeyA' || code === 'KeyD' || code === 'ArrowLeft' || code === 'ArrowRight') {
      this.lastMode = 'keyboard';
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handlePointerMove(e: PointerEvent): void {
    this.pointerX = e.clientX;
    this.pointerY = e.clientY;
    this.hasPointer = true;
    this.lastMode = 'pointer';
  }

  private handlePointerDown(e: PointerEvent): void {
    this.callbacks.onUserGesture?.();
    if (e.button === 0) {
      this.pointerX = e.clientX;
      this.pointerY = e.clientY;
      this.hasPointer = true;
      this.lastMode = 'pointer';
      this.pointerDown = true;
      if (e.pointerType === 'touch') {
        this.touchActive = true;
        this.touchOriginX = e.clientX;
        this.touchOriginY = e.clientY;
      }
    }
  }

  private handlePointerUp(): void {
    this.pointerDown = false;
    this.touchActive = false;
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    if (e.deltaY === 0) return;
    const normalized = Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) / 100);
    this.callbacks.onZoomDelta?.(normalized * CAMERA_ZOOM_STEP);
  }

  private handleBlur(): void {
    this.keys.clear();
    this.pointerDown = false;
    this.touchActive = false;
  }

  public getInput(
    state: GameState,
    screenToWorldDirection: (clientX: number, clientY: number, state: GameState) => { dx: number; dz: number } | null,
  ): InputState {
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const turnAxis = (right ? 1 : 0) - (left ? 1 : 0);

    const keyBoost =
      this.keys.has('Space') ||
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.keys.has('KeyW') ||
      this.keys.has('ArrowUp');

    let steerWorldDir: { dx: number; dz: number } | null = null;
    if (turnAxis !== 0) {
      this.lastMode = 'keyboard';
    } else if (this.lastMode === 'pointer' && this.hasPointer) {
      if (this.touchActive) {
        const dx = this.pointerX - this.touchOriginX;
        const dz = this.pointerY - this.touchOriginY;
        if (dx * dx + dz * dz > 144) {
          steerWorldDir = { dx, dz };
        }
      } else {
        steerWorldDir = screenToWorldDirection(this.pointerX, this.pointerY, state);
      }
    }

    return {
      steerWorldDir,
      turnAxis,
      boost: keyBoost || (this.pointerDown && !this.touchActive),
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    this.element.removeEventListener('pointermove', this.boundPointerMove);
    this.element.removeEventListener('pointerdown', this.boundPointerDown);
    this.element.removeEventListener('wheel', this.boundWheel);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);
  }
}
