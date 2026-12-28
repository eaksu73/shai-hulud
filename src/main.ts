import { SoundEngine } from './game/audio.ts';
import {
  CAMERA_ZOOM_DEFAULT,
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  CAMERA_ZOOM_STEP,
  FIXED_DT,
} from './game/config.ts';
import { InputManager } from './game/input.ts';
import { GameSimulation } from './game/simulation.ts';
import type { RenderMode } from './game/types.ts';
import type { IGameRenderer } from './renderers/renderer.ts';
import { Renderer2D } from './renderers/renderer2d.ts';
import { Renderer3D } from './renderers/renderer3d.ts';
import { HudController } from './ui/hud.ts';

function bootstrap(): void {
  const stage = document.getElementById('stage');
  if (!stage) throw new Error('#stage element not found');

  let activeMode: RenderMode = '3d';
  let zoomFactor = CAMERA_ZOOM_DEFAULT;
  const sim = new GameSimulation({ initialMode: activeMode, selfCollision: false, muted: false });
  const sound = new SoundEngine();

  const renderer2d = new Renderer2D();
  let renderer3d: Renderer3D | null = null;

  try {
    renderer3d = new Renderer3D();
    renderer3d.mount(stage);
  } catch (err) {
    console.warn('WebGL 3D renderer unavailable, falling back to 2D mode:', err);
    activeMode = '2d';
    sim.updateSettings({ initialMode: '2d' });
  }

  renderer2d.mount(stage);

  const getActiveRenderer = (): IGameRenderer => {
    if (activeMode === '3d' && renderer3d) return renderer3d;
    return renderer2d;
  };

  const applyZoom = (next: number): void => {
    zoomFactor = Math.max(CAMERA_ZOOM_MIN, Math.min(CAMERA_ZOOM_MAX, next));
    renderer2d.setZoom(zoomFactor);
    renderer3d?.setZoom(zoomFactor);
  };

  const handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer2d.resize(w, h);
    renderer3d?.resize(w, h);
  };

  const setMode = (mode: RenderMode, withFlash = true): void => {
    if (mode === '3d' && !renderer3d) {
      return;
    }
    if (activeMode === mode) {
      hud.syncMode(activeMode, false);
      return;
    }
    activeMode = mode;
    sim.updateSettings({ initialMode: mode });
    renderer2d.setActive(mode === '2d');
    renderer3d?.setActive(mode === '3d');
    handleResize();
    hud.syncMode(activeMode, withFlash);
  };

  const toggleMode = (): void => {
    setMode(activeMode === '3d' ? '2d' : '3d', true);
  };

  const togglePause = (): void => {
    const status = sim.getState().status;
    if (status === 'PLAYING') {
      sim.setPaused(true);
    } else if (status === 'PAUSED') {
      sim.setPaused(false);
    }
  };

  const toggleMute = (): void => {
    sound.unlock();
    const nextMuted = !sim.getState().settings.muted;
    sim.updateSettings({ muted: nextMuted });
    sound.setMuted(nextMuted);
    hud.syncSettings(sim.getState());
  };

  const toggleSelfCollision = (): void => {
    const next = !sim.getState().settings.selfCollision;
    sim.updateSettings({ selfCollision: next });
    hud.syncSettings(sim.getState());
  };

  const hud = new HudController({
    onStart: () => {
      sound.unlock();
      sim.start();
      hud.update(sim.getState());
    },
    onRestart: () => {
      sound.unlock();
      sim.reset(undefined, 'PLAYING');
      hud.update(sim.getState());
    },
    onResume: () => {
      sim.setPaused(false);
    },
    onReturnTitle: () => {
      sim.returnToTitle();
    },
    onSetMode: (mode) => setMode(mode, true),
    onTogglePause: togglePause,
    onToggleMute: toggleMute,
    onToggleSelfCollision: toggleSelfCollision,
    onZoomIn: () => applyZoom(zoomFactor - CAMERA_ZOOM_STEP),
    onZoomOut: () => applyZoom(zoomFactor + CAMERA_ZOOM_STEP),
    onTouchBoostChange: (active) => input.setTouchBoost(active),
  });

  const input = new InputManager(stage, {
    onToggleMode: toggleMode,
    onTogglePause: togglePause,
    onToggleMute: toggleMute,
    onZoomDelta: (delta) => applyZoom(zoomFactor + delta),
    onTouchJoystickChange: (j) => hud.updateTouchJoystick(j),
    onUserGesture: () => sound.unlock(),
  });

  // Initial renderer activation & sizing
  applyZoom(zoomFactor);
  renderer2d.setActive(activeMode === '2d');
  renderer3d?.setActive(activeMode === '3d');
  handleResize();
  hud.syncMode(activeMode, false);
  hud.syncSettings(sim.getState());
  hud.update(sim.getState());

  const handleOrientationChange = (): void => {
    handleResize();
    window.setTimeout(handleResize, 120);
  };
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', handleOrientationChange);

  // Optional diagnostics overlay: append ?fps to the URL (e.g. on iPhone) to see FPS & draw calls
  const showPerf = new URLSearchParams(location.search).has('fps');
  let perfEl: HTMLDivElement | null = null;
  if (showPerf) {
    perfEl = document.createElement('div');
    perfEl.className = 'perf-overlay';
    perfEl.textContent = '…';
    document.body.appendChild(perfEl);
  }
  let perfFrames = 0;
  let perfLast = performance.now();

  // Fixed-timestep simulation + smooth visual render loop
  let lastTime = performance.now();
  let accumulator = 0;

  const frame = (now: number): void => {
    const rawDt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;

    const activeRenderer = getActiveRenderer();
    const state = sim.getState();

    if (state.status !== 'PAUSED') {
      accumulator += rawDt;
      while (accumulator >= FIXED_DT) {
        const inputState = input.getInput(sim.getState(), (cx, cy, st) =>
          activeRenderer.screenToWorldDirection(cx, cy, st),
        );
        sim.step(FIXED_DT, inputState);
        accumulator -= FIXED_DT;
      }
    }

    const events = sim.drainEvents();
    if (events.length > 0) {
      // Only the visible renderer spawns effects (the hidden one never renders, so its queues would just grow)
      activeRenderer.handleEvents(events, sim.getState());
      sound.handleEvents(events, sim.getState());
    }

    sound.updateAmbient(sim.getState());
    activeRenderer.render(sim.getState(), rawDt);
    hud.update(sim.getState());

    if (perfEl) {
      perfFrames++;
      const elapsed = now - perfLast;
      if (elapsed >= 500) {
        const fps = (perfFrames * 1000) / elapsed;
        perfFrames = 0;
        perfLast = now;
        const stats = activeMode === '3d' && renderer3d ? renderer3d.getRenderStats() : null;
        perfEl.textContent = stats
          ? `${fps.toFixed(0)} FPS · ${stats.calls} draws · ${(stats.triangles / 1000).toFixed(1)}k tris · DPR ${stats.pixelRatio.toFixed(2)} · ${stats.lowPower ? 'LOW-POWER' : 'HIGH'}`
          : `${fps.toFixed(0)} FPS · 2D`;
      }
    }

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);

  // Clean up on page unload
  window.addEventListener('beforeunload', () => {
    input.dispose();
    renderer2d.dispose();
    renderer3d?.dispose();
    sound.dispose();
  });

  // Register offline Service Worker in production builds (HTTPS or localhost only — never file://)
  const canRegisterSW =
    location.protocol === 'https:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1';
  if (
    import.meta.env.PROD &&
    import.meta.env.MODE !== 'standalone' &&
    canRegisterSW &&
    'serviceWorker' in navigator
  ) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Service worker registration skipped:', err);
      });
    });
  }
}

bootstrap();
