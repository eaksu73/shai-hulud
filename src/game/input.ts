import { CAMERA_ZOOM_STEP } from './config.ts';
import {
  computePinchZoomDelta,
  stepFloatingJoystick,
  TOUCH_JOYSTICK_DEADZONE,
  TOUCH_JOYSTICK_MAX_RADIUS,
} from './mobile.ts';
import type { GameState, InputState } from './types.ts';

export interface TouchJoystickVisual {
  visible: boolean;
  originX: number;
  originY: number;
  knobX: number;
  knobY: number;
}

export interface InputCallbacks {
  onToggleMode?: () => void;
  onTogglePause?: () => void;
  onToggleMute?: () => void;
  onZoomDelta?: (delta: number) => void;
  onTouchJoystickChange?: (state: TouchJoystickVisual) => void;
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
  private lastMode: 'mouse' | 'touch' | 'keyboard' = 'keyboard';
  private lastTouchTime = -1000;

  private activeTouches = new Map<number, { x: number; y: number }>();
  private steerPointerId: number | null = null;
  private pinchLastDist: number | null = null;
  private touchActive = false;
  private touchOriginX = 0;
  private touchOriginY = 0;
  private touchCurrX = 0;
  private touchCurrY = 0;
  private touchBoostActive = false;

  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundElementPointerMove: (e: PointerEvent) => void;
  private boundWindowPointerMove: (e: PointerEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundTouchPrevent: (e: TouchEvent) => void;
  private boundWheel: (e: WheelEvent) => void;
  private boundBlur: () => void;
  private boundVisibilityChange: () => void;

  constructor(element: HTMLElement, callbacks: InputCallbacks) {
    this.element = element;
    this.callbacks = callbacks;

    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundElementPointerMove = this.handleElementPointerMove.bind(this);
    this.boundWindowPointerMove = this.handleWindowPointerMove.bind(this);
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundTouchPrevent = this.handleTouchPrevent.bind(this);
    this.boundWheel = this.handleWheel.bind(this);
    this.boundBlur = this.handleBlur.bind(this);
    this.boundVisibilityChange = this.handleVisibilityChange.bind(this);

    // Pre-mark touch devices once so the first steering touch never triggers a mid-game style recalc
    if (
      typeof document !== 'undefined' &&
      document.body &&
      !document.body.classList.contains?.('touch-device') &&
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0))
    ) {
      document.body.classList.add('touch-device');
    }

    window.addEventListener('keydown', this.boundKeyDown, { passive: false });
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    document.addEventListener('visibilitychange', this.boundVisibilityChange);
    // Non-passive touchstart/touchmove preventDefault tells iOS Safari to skip scroll/zoom/callout gesture delay
    this.element.addEventListener('touchstart', this.boundTouchPrevent, { passive: false });
    this.element.addEventListener('touchmove', this.boundTouchPrevent, { passive: false });
    this.element.addEventListener('pointermove', this.boundElementPointerMove);
    window.addEventListener('pointermove', this.boundWindowPointerMove);
    this.element.addEventListener('pointerdown', this.boundPointerDown);
    this.element.addEventListener('wheel', this.boundWheel, { passive: false });
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerUp);
  }

  private handleTouchPrevent(e: TouchEvent): void {
    if (e.cancelable) e.preventDefault();
  }

  public setTouchBoost(active: boolean): void {
    this.touchBoostActive = active;
  }

  private getPinchDistance(): number | null {
    if (this.activeTouches.size < 2) return null;
    const it = this.activeTouches.values();
    const a = it.next().value;
    const b = it.next().value;
    if (!a || !b) return null;
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  private emitJoystick(visible: boolean): void {
    this.callbacks.onTouchJoystickChange?.({
      visible,
      originX: this.touchOriginX,
      originY: this.touchOriginY,
      knobX: this.touchCurrX,
      knobY: this.touchCurrY,
    });
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.callbacks.onUserGesture?.();

    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Tab'
    ) {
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

  private handleElementPointerMove(e: PointerEvent): void {
    if (e.pointerType === 'touch') return;
    if (performance.now() - this.lastTouchTime < 600) return;
    this.pointerX = e.clientX;
    this.pointerY = e.clientY;
    this.hasPointer = true;
    this.lastMode = 'mouse';
  }

  private handleWindowPointerMove(e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    if (!this.activeTouches.has(e.pointerId)) return;

    this.lastTouchTime = performance.now();
    this.lastMode = 'touch';
    this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activeTouches.size >= 2) {
      const currDist = this.getPinchDistance();
      if (currDist !== null) {
        if (this.pinchLastDist !== null) {
          const delta = computePinchZoomDelta(this.pinchLastDist, currDist);
          if (delta !== 0) {
            this.callbacks.onZoomDelta?.(delta);
          }
        }
        this.pinchLastDist = currDist;
      }
      return;
    }

    if (e.pointerId === this.steerPointerId) {
      const stepped = stepFloatingJoystick(
        this.touchOriginX,
        this.touchOriginY,
        e.clientX,
        e.clientY,
        TOUCH_JOYSTICK_MAX_RADIUS,
      );
      this.touchOriginX = stepped.originX;
      this.touchOriginY = stepped.originY;
      this.touchCurrX = e.clientX;
      this.touchCurrY = e.clientY;
      this.emitJoystick(true);
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    this.callbacks.onUserGesture?.();

    if (e.pointerType === 'touch') {
      if (typeof document !== 'undefined' && document.body && !document.body.classList.contains?.('touch-device')) {
        document.body.classList.add('touch-device');
      }
      try {
        this.element.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore browsers/synthetic events that reject pointer capture
      }
      this.lastTouchTime = performance.now();
      this.lastMode = 'touch';
      this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activeTouches.size === 1) {
        this.steerPointerId = e.pointerId;
        this.touchActive = true;
        this.touchOriginX = e.clientX;
        this.touchOriginY = e.clientY;
        this.touchCurrX = e.clientX;
        this.touchCurrY = e.clientY;
        this.pinchLastDist = null;
        this.emitJoystick(true);
      } else {
        // Pause steering during multi-touch pinch so zooming never jerks the worm
        this.touchActive = false;
        this.emitJoystick(false);
        this.pinchLastDist = this.getPinchDistance();
      }
      return;
    }

    if (performance.now() - this.lastTouchTime < 600) return;

    if (e.button === 0) {
      this.pointerX = e.clientX;
      this.pointerY = e.clientY;
      this.hasPointer = true;
      this.lastMode = 'mouse';
      this.pointerDown = true;
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.pointerType === 'touch') {
      this.lastTouchTime = performance.now();
      this.lastMode = 'touch';
      if (!this.activeTouches.has(e.pointerId)) return;
      this.activeTouches.delete(e.pointerId);

      if (this.activeTouches.size < 2) {
        this.pinchLastDist = null;
      }

      if (this.activeTouches.size === 1) {
        const nextEntry = this.activeTouches.entries().next().value;
        if (nextEntry) {
          const [id, pt] = nextEntry;
          this.steerPointerId = id;
          this.touchActive = true;
          this.touchOriginX = pt.x;
          this.touchOriginY = pt.y;
          this.touchCurrX = pt.x;
          this.touchCurrY = pt.y;
          this.emitJoystick(true);
        }
      } else if (this.activeTouches.size === 0) {
        this.steerPointerId = null;
        this.touchActive = false;
        this.emitJoystick(false);
      }
      return;
    }

    this.pointerDown = false;
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    if (e.deltaY === 0) return;
    const normalized = Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) / 100);
    this.callbacks.onZoomDelta?.(normalized * CAMERA_ZOOM_STEP);
  }

  private resetAllInputs(): void {
    this.keys.clear();
    this.pointerDown = false;
    this.touchActive = false;
    this.touchBoostActive = false;
    this.activeTouches.clear();
    this.steerPointerId = null;
    this.pinchLastDist = null;
    this.emitJoystick(false);
  }

  private handleBlur(): void {
    this.resetAllInputs();
  }

  private handleVisibilityChange(): void {
    if (document.hidden) {
      this.resetAllInputs();
    }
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
    } else if (this.touchActive) {
      const dx = this.touchCurrX - this.touchOriginX;
      const dz = this.touchCurrY - this.touchOriginY;
      if (dx * dx + dz * dz > TOUCH_JOYSTICK_DEADZONE * TOUCH_JOYSTICK_DEADZONE) {
        steerWorldDir = { dx, dz };
      }
    } else if (this.lastMode === 'mouse' && this.hasPointer && this.activeTouches.size === 0) {
      steerWorldDir = screenToWorldDirection(this.pointerX, this.pointerY, state);
    }

    return {
      steerWorldDir,
      turnAxis,
      boost: keyBoost || this.touchBoostActive || (this.pointerDown && !this.touchActive),
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    document.removeEventListener('visibilitychange', this.boundVisibilityChange);
    this.element.removeEventListener('touchstart', this.boundTouchPrevent);
    this.element.removeEventListener('touchmove', this.boundTouchPrevent);
    this.element.removeEventListener('pointermove', this.boundElementPointerMove);
    window.removeEventListener('pointermove', this.boundWindowPointerMove);
    this.element.removeEventListener('pointerdown', this.boundPointerDown);
    this.element.removeEventListener('wheel', this.boundWheel);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);
  }
}
