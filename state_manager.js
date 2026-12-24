/**
 * state_manager.js — The central coordinator (single source of truth).
 *
 * Connects:
 *   1. Voice / UI commands   (macro mode: ROTATE, ZOOM, SELECT, IDLE + actions)
 *   2. Gesture Box gate      (IN_BOX / OUT_OF_BOX with grace-period hysteresis)
 *   3. Smoothed hand deltas  (EMA smoothing + deadzone -> zero jitter)
 *   4. 3D Machine actions    (clean event object consumed every animation frame)
 */

export const MODES = Object.freeze({
  ROTATE: "ROTATE",
  ZOOM: "ZOOM",
  MOVE: "MOVE",
  SELECT: "SELECT",
  IDLE: "IDLE",
});

export class InteractionStateManager {
  constructor(options = {}) {
    this.smoothingAlpha = options.smoothingAlpha ?? 0.28;
    this.pointerAlpha = options.pointerAlpha ?? 0.38;
    this.deadzone = options.deadzone ?? 0.004;
    this.openDeadzone = options.openDeadzone ?? 0.0045;
    this.outOfBoxGraceFrames = options.outOfBoxGraceFrames ?? 5;
    this.pinchCooldownMs = options.pinchCooldownMs ?? 650;

    this.state = {
      mode: MODES.ROTATE,
      cameraActive: false,
      inBox: false,
      handPresent: false,
      calibrated: false,
      pinching: false,
      openness: 0,
      explodeTarget: 0, // 0 = assembled, 1 = exploded
      gearsSpinning: true,
      selectedPart: null,
      lastCommand: "Ready — drag with mouse, or start Camera / Voice",
      lastGesture: "NONE",
      fps: 0,
    };

    this._outOfBoxStreak = 0;
    this._prevAnchor = null; // { x, y, scale }
    this._prevOpenness = null;
    this._smoothedDx = 0;
    this._smoothedDy = 0;
    this._smoothedOpenDelta = 0;
    this._smoothedPtr = null; // { x, y }
    this._wasPinching = false;
    this._lastPinchTapAt = 0;
    this._listeners = new Set();
    this._partNames = [];
  }

  onChange(callback) {
    this._listeners.add(callback);
    callback(this.getSnapshot());
    return () => this._listeners.delete(callback);
  }

  _emit() {
    const snap = this.getSnapshot();
    for (const cb of this._listeners) cb(snap);
  }

  getSnapshot() {
    return { ...this.state };
  }

  setPartNames(names) {
    this._partNames = Array.isArray(names) ? [...names] : [];
    if (this.state.selectedPart && !this._partNames.includes(this.state.selectedPart)) {
      this.state.selectedPart = null;
    }
    this._emit();
  }

  setCameraActive(active) {
    this.state.cameraActive = Boolean(active);
    if (!active) {
      this.state.inBox = false;
      this.state.handPresent = false;
      this.state.pinching = false;
      this._resetMotion();
    }
    this._emit();
  }

  setCalibrated(calibrated) {
    this.state.calibrated = Boolean(calibrated);
    this._emit();
  }

  setFps(fps) {
    this.state.fps = Math.round(fps);
  }

  setMode(mode, source = "UI") {
    if (!Object.values(MODES).includes(mode)) return false;
    this.state.mode = mode;
    this.state.lastCommand = `[${source}] Mode → ${mode}`;
    this._resetMotion();
    this._emit();
    return true;
  }

  setExploded(exploded, source = "UI") {
    this.state.explodeTarget = exploded ? 1 : 0;
    this.state.lastCommand = `[${source}] ${exploded ? "Explode assembly" : "Assemble parts"}`;
    this._emit();
  }

  toggleExplode(source = "UI") {
    this.setExploded(this.state.explodeTarget < 0.5, source);
  }

  toggleGearsSpinning(source = "UI") {
    this.state.gearsSpinning = !this.state.gearsSpinning;
    this.state.lastCommand = `[${source}] Gears → ${this.state.gearsSpinning ? "Spinning" : "Paused"}`;
    this._emit();
  }

  selectPart(partName, source = "UI") {
    this.state.selectedPart = partName || null;
    this.state.lastCommand = partName
      ? `[${source}] Highlight → ${partName}`
      : `[${source}] Cleared part highlight`;
    this._emit();
  }

  cycleSelectedPart(source = "GESTURE") {
    if (!this._partNames.length) return null;
    const currentIdx = this.state.selectedPart
      ? this._partNames.indexOf(this.state.selectedPart)
      : -1;
    const nextPart = this._partNames[(currentIdx + 1) % this._partNames.length];
    this.selectPart(nextPart, source);
    return nextPart;
  }

  noteCommand(text) {
    this.state.lastCommand = text;
    this._emit();
  }

  _resetMotion() {
    this._prevAnchor = null;
    this._prevOpenness = null;
    this._smoothedDx = 0;
    this._smoothedDy = 0;
    this._smoothedOpenDelta = 0;
    this._smoothedPtr = null;
    this._wasPinching = false;
  }

  /**
   * Process one vision tracking frame and return smoothed CAD transform deltas.
   *
   * @param {object} obs
   *   { handPresent, inBox, anchor: { x, y, scale }, pointer: { x, y }, openness, pinching }
   * @param {number} nowMs
   */
  updateVision(obs, nowMs = performance.now()) {
    const out = {
      rotateYaw: 0,
      rotatePitch: 0,
      moveX: 0,
      moveY: 0,
      zoomDelta: 0,
      selectTap: false,
      pointer: null,
      pointerVisible: false,
      pinching: false,
      openness: 0,
    };

    const handPresent = Boolean(obs?.handPresent && obs?.anchor);
    const rawInBox = Boolean(handPresent && obs?.inBox);

    if (!rawInBox) {
      this._outOfBoxStreak += 1;
      const shouldDrop = !this.state.inBox || this._outOfBoxStreak >= this.outOfBoxGraceFrames;
      if (shouldDrop) {
        const changed =
          this.state.inBox ||
          this.state.handPresent !== handPresent ||
          this.state.pinching;
        this.state.inBox = false;
        this.state.handPresent = handPresent;
        this.state.pinching = false;
        this.state.openness = 0;
        this.state.lastGesture = handPresent ? "OUT_OF_BOX" : "NONE";
        this._resetMotion();
        if (changed) this._emit();
      }
      return out;
    }

    // Valid hand inside Gesture Box
    this._outOfBoxStreak = 0;
    const entered = !this.state.inBox;
    this.state.inBox = true;
    this.state.handPresent = true;

    const anchor = obs.anchor;
    const rawPtr = obs.pointer ?? anchor;
    if (!this._smoothedPtr) {
      this._smoothedPtr = { x: rawPtr.x, y: rawPtr.y };
    } else {
      const pa = this.pointerAlpha;
      this._smoothedPtr.x = pa * rawPtr.x + (1 - pa) * this._smoothedPtr.x;
      this._smoothedPtr.y = pa * rawPtr.y + (1 - pa) * this._smoothedPtr.y;
    }
    out.pointer = { x: this._smoothedPtr.x, y: this._smoothedPtr.y };
    out.pointerVisible = true;

    const pinching = Boolean(obs.pinching);
    const pinchJustStarted = pinching && !this._wasPinching;
    this._wasPinching = pinching;
    this.state.pinching = pinching;
    out.pinching = pinching;

    const openness = Number.isFinite(obs.openness) ? obs.openness : 0;
    this.state.openness = openness;
    out.openness = openness;

    // First frame inside box only establishes reference values (no jump!)
    if (!this._prevAnchor || this._prevOpenness === null) {
      this._prevAnchor = { x: anchor.x, y: anchor.y, scale: anchor.scale };
      this._prevOpenness = openness;
      this.state.lastGesture = "ENGAGED";
      if (entered) this._emit();
      return out;
    }

    const rawDx = anchor.x - this._prevAnchor.x;
    const rawDy = anchor.y - this._prevAnchor.y;
    const rawOpenDelta = openness - this._prevOpenness;
    this._prevAnchor = { x: anchor.x, y: anchor.y, scale: anchor.scale };
    this._prevOpenness = openness;

    // Exponential moving average smoothing
    const a = this.smoothingAlpha;
    this._smoothedDx = a * rawDx + (1 - a) * this._smoothedDx;
    this._smoothedDy = a * rawDy + (1 - a) * this._smoothedDy;
    this._smoothedOpenDelta = a * rawOpenDelta + (1 - a) * this._smoothedOpenDelta;

    const dx = Math.abs(this._smoothedDx) > this.deadzone ? this._smoothedDx : 0;
    const dy = Math.abs(this._smoothedDy) > this.deadzone ? this._smoothedDy : 0;
    const dOpen = Math.abs(this._smoothedOpenDelta) > this.openDeadzone ? this._smoothedOpenDelta : 0;

    if (this.state.mode === MODES.IDLE) {
      this.state.lastGesture = "LOCKED";
    } else if (this.state.mode === MODES.ROTATE) {
      out.rotateYaw = dx * 7.5;
      out.rotatePitch = dy * 6.0;
      if (Math.abs(dx) > Math.abs(dy) && dx !== 0) {
        this.state.lastGesture = dx > 0 ? "ROTATE_RIGHT" : "ROTATE_LEFT";
      } else if (dy !== 0) {
        this.state.lastGesture = dy > 0 ? "ROTATE_DOWN" : "ROTATE_UP";
      } else {
        this.state.lastGesture = "HOLD";
      }
    } else if (this.state.mode === MODES.ZOOM) {
      // Two-factor zoom (thumb–index spread + palm openness):
      //   Opening/spreading -> positive zoomDelta (ZOOM IN)
      //   Closing/pinching  -> negative zoomDelta (ZOOM OUT)
      out.zoomDelta = dOpen * 10.5;
      if (dOpen > 0) this.state.lastGesture = "ZOOM_IN";
      else if (dOpen < 0) this.state.lastGesture = "ZOOM_OUT";
      else this.state.lastGesture = "HOLD";
    } else if (this.state.mode === MODES.MOVE) {
      // Translate part parallel to screen plane (+X right, +Y up)
      out.moveX = dx * 7.2;
      out.moveY = -dy * 6.4;
      if (Math.abs(dx) > Math.abs(dy) && dx !== 0) {
        this.state.lastGesture = dx > 0 ? "MOVE_RIGHT" : "MOVE_LEFT";
      } else if (dy !== 0) {
        this.state.lastGesture = dy > 0 ? "MOVE_DOWN" : "MOVE_UP";
      } else {
        this.state.lastGesture = "HOLD";
      }
    } else if (this.state.mode === MODES.SELECT) {
      this.state.lastGesture = pinching ? "PINCH_CLICK" : "AIM";
      if (pinchJustStarted && nowMs - this._lastPinchTapAt > this.pinchCooldownMs) {
        this._lastPinchTapAt = nowMs;
        out.selectTap = true;
      }
    }

    if (entered) this._emit();
    return out;
  }

  /** Apply a parsed semantic command from Voice or keyboard shortcuts. */
  applyCommand(cmd, source = "VOICE") {
    if (!cmd) return false;
    switch (cmd.type) {
      case "MODE":
        return this.setMode(cmd.value, source);
      case "EXPLODE":
        this.setExploded(true, source);
        return true;
      case "ASSEMBLE":
        this.setExploded(false, source);
        return true;
      case "SELECT_PART":
        this.selectPart(cmd.value, source);
        return true;
      case "SPIN_ON":
        this.state.gearsSpinning = true;
        this.state.lastCommand = `[${source}] Gears → Spinning`;
        this._emit();
        return true;
      case "SPIN_OFF":
        this.state.gearsSpinning = false;
        this.state.lastCommand = `[${source}] Gears → Paused`;
        this._emit();
        return true;
      case "RESET":
      case "RECALIBRATE":
        this.state.lastCommand = `[${source}] ${cmd.type === "RESET" ? "Reset view" : "Recalibrating Gesture Box..."}`;
        this._emit();
        return true;
      default:
        return false;
    }
  }
}
