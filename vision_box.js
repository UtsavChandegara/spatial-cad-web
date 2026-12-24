/**
 * vision_box.js — Browser MediaPipe Pose + Hands + THE-ROOM Gesture Box.
 *
 * Runs 100% client-side via @mediapipe/tasks-vision (WASM/WebGL, $0 server).
 * Uses shoulder width to calibrate a personal Gesture Box with hysteresis
 * and hand-scale depth proxy (skipping heavy Depth Anything V2 for 30 FPS CPU speed).
 */

import {
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs";

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const DEFAULT_BOX = {
  left: 0.24,
  right: 0.76,
  top: 0.16,
  bottom: 0.84,
  minScale: 0.08,
  maxScale: 0.36,
};

export class VisionGestureBox {
  constructor(videoEl, canvasEl, { onCalibrationChange } = {}) {
    this.video = videoEl;
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d");
    this.onCalibrationChange = onCalibrationChange;

    this.running = false;
    this.stream = null;
    this.handLandmarker = null;
    this.poseLandmarker = null;

    this.bounds = { ...DEFAULT_BOX };
    this.calibrated = false;
    this.pendingCalibration = true;
    this._wasInBox = false;
    this._lastVideoTime = -1;
    this._frameCounter = 0;

    // Enter vs exit hysteresis margins (mirrors THE-ROOM/box/boundary.py)
    this.enterPad = 0.015;
    this.exitPad = 0.045;
  }

  async start() {
    if (this.running) return;
    if (!this.handLandmarker || !this.poseLandmarker) {
      const vision = await FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm"
      );
      const [hand, pose] = await Promise.all([
        HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          numHands: 1,
          minHandDetectionConfidence: 0.6,
          minHandPresenceConfidence: 0.6,
          minTrackingConfidence: 0.5,
        }),
        PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minTrackingConfidence: 0.5,
        }),
      ]);
      this.handLandmarker = hand;
      this.poseLandmarker = pose;
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
      audio: false,
    });
    this.video.srcObject = this.stream;
    await this.video.play();

    this.canvas.width = this.video.videoWidth || 640;
    this.canvas.height = this.video.videoHeight || 480;
    this.running = true;
    this.pendingCalibration = true;
  }

  stop() {
    this.running = false;
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    this.video.srcObject = null;
    this._wasInBox = false;
    this._lastVideoTime = -1;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  requestRecalibration() {
    this.pendingCalibration = true;
    this.calibrated = false;
    this.onCalibrationChange?.(false, "Waiting for shoulders...");
  }

  _calibrateFromPose(poseLandmarks) {
    if (!poseLandmarks || poseLandmarks.length <= 12) return false;
    const ls = poseLandmarks[11];
    const rs = poseLandmarks[12];
    if (!ls || !rs) return false;
    // Mirror X to match the flipped webcam view
    const lx = 1 - ls.x;
    const rx = 1 - rs.x;
    const shoulderWidth = Math.abs(lx - rx);
    if (shoulderWidth < 0.14 || shoulderWidth > 0.85) return false;

    const midX = (lx + rx) / 2;
    const midY = (ls.y + rs.y) / 2;
    const halfW = Math.min(0.46, Math.max(0.22, shoulderWidth * 0.95));
    const halfH = Math.min(0.44, Math.max(0.24, shoulderWidth * 0.85));

    this.bounds = {
      left: Math.max(0.03, midX - halfW),
      right: Math.min(0.97, midX + halfW),
      top: Math.max(0.04, midY - halfH * 1.1),
      bottom: Math.min(0.96, midY + halfH * 0.55),
      minScale: Math.max(0.055, shoulderWidth * 0.18),
      maxScale: Math.min(0.45, shoulderWidth * 1.05),
    };
    this.calibrated = true;
    this.pendingCalibration = false;
    this.onCalibrationChange?.(true, "Shoulder-calibrated");
    return true;
  }

  _checkHandInBox(mirroredHand, scale) {
    const pad = this._wasInBox ? this.exitPad : -this.enterPad;
    const b = this.bounds;
    const pts = [mirroredHand[0], mirroredHand[8], mirroredHand[12]];
    const scaleOk = scale >= b.minScale * (this._wasInBox ? 0.8 : 1.0) &&
                    scale <= b.maxScale * (this._wasInBox ? 1.2 : 1.0);
    if (!scaleOk) return false;

    return pts.some(
      (p) =>
        p.x >= b.left - pad &&
        p.x <= b.right + pad &&
        p.y >= b.top - pad &&
        p.y <= b.bottom + pad
    );
  }

  _drawOverlay(mirroredHand, inBox) {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    // Draw calibrated Gesture Box
    const b = this.bounds;
    const x = b.left * w;
    const y = b.top * h;
    const bw = (b.right - b.left) * w;
    const bh = (b.bottom - b.top) * h;

    ctx.save();
    ctx.strokeStyle = inBox ? "#22c55e" : "#38bdf8";
    ctx.lineWidth = inBox ? 3.5 : 2;
    ctx.setLineDash(inBox ? [] : [8, 6]);
    ctx.strokeRect(x, y, bw, bh);
    ctx.fillStyle = inBox ? "rgba(34, 197, 94, 0.08)" : "rgba(56, 189, 248, 0.05)";
    ctx.fillRect(x, y, bw, bh);

    // Corner label
    ctx.setLineDash([]);
    ctx.font = "bold 14px system-ui, sans-serif";
    ctx.fillStyle = inBox ? "#4ade80" : "#7dd3fc";
    ctx.fillText(inBox ? "IN BOX" : "OUT OF BOX", x + 8, Math.max(18, y + 18));

    // Hand skeleton
    if (mirroredHand) {
      ctx.strokeStyle = inBox ? "#86efac" : "#f87171";
      ctx.lineWidth = 2;
      for (const [i, j] of HAND_CONNECTIONS) {
        const a = mirroredHand[i];
        const c = mirroredHand[j];
        ctx.beginPath();
        ctx.moveTo(a.x * w, a.y * h);
        ctx.lineTo(c.x * w, c.y * h);
        ctx.stroke();
      }
      for (let i = 0; i < mirroredHand.length; i++) {
        const p = mirroredHand[i];
        ctx.fillStyle = i === 8 || i === 4 ? "#facc15" : "#fff";
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, i === 8 || i === 4 ? 4.5 : 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /** Run detection on the latest video frame (returns null if no new video frame). */
  processFrame(nowMs = performance.now()) {
    if (!this.running || this.video.readyState < 2) return null;
    if (this.video.currentTime === this._lastVideoTime) return null;
    this._lastVideoTime = this.video.currentTime;
    this._frameCounter += 1;

    // Only run PoseLandmarker while calibrating (saves tons of CPU/GPU!)
    if (this.pendingCalibration && this.poseLandmarker) {
      const poseRes = this.poseLandmarker.detectForVideo(this.video, nowMs);
      if (poseRes.landmarks?.[0]) {
        this._calibrateFromPose(poseRes.landmarks[0]);
      }
    }

    const handRes = this.handLandmarker.detectForVideo(this.video, nowMs);
    const rawHand = handRes.landmarks?.[0] ?? null;

    if (!rawHand) {
      this._wasInBox = false;
      this._drawOverlay(null, false);
      return { handPresent: false, inBox: false, anchor: null, pinching: false, scale: 0 };
    }

    // Mirror X to match flipped preview (moving hand right -> x increases)
    const mirrored = rawHand.map((lm) => ({ x: 1 - lm.x, y: lm.y, z: lm.z }));
    const wrist = mirrored[0];
    const middleMcp = mirrored[9];
    const thumbTip = mirrored[4];
    const indexTip = mirrored[8];

    const scale = Math.hypot(middleMcp.x - wrist.x, middleMcp.y - wrist.y);
    const pinchDist = Math.hypot(thumbTip.x - indexTip.x, thumbTip.y - indexTip.y);
    const safeScale = Math.max(scale, 0.01);
    const pinchRatio = pinchDist / safeScale;
    const pinching = scale > 0.01 && pinchRatio < 0.34;

    // Two-factor zoom openness [0..1]:
    //   1) Thumb–index spread (fine pinch control)
    //   2) Mean extension of index/middle/ring/pinky fingertips from wrist (palm open/close)
    const spreadNorm = Math.min(1, Math.max(0, (pinchRatio - 0.25) / (1.45 - 0.25)));
    const tipIndices = [8, 12, 16, 20];
    let avgTipRatio = 0;
    for (const idx of tipIndices) {
      const tip = mirrored[idx];
      avgTipRatio += Math.hypot(tip.x - wrist.x, tip.y - wrist.y) / safeScale;
    }
    avgTipRatio /= tipIndices.length;
    const palmNorm = Math.min(1, Math.max(0, (avgTipRatio - 0.85) / (2.05 - 0.85)));
    const openness = 0.5 * spreadNorm + 0.5 * palmNorm;

    const inBox = this._checkHandInBox(mirrored, scale);
    this._wasInBox = inBox;
    this._drawOverlay(mirrored, inBox);

    return {
      handPresent: true,
      inBox,
      pinching,
      scale,
      openness,
      pointer: { x: indexTip.x, y: indexTip.y },
      anchor: {
        x: (wrist.x + middleMcp.x) * 0.5,
        y: (wrist.y + middleMcp.y) * 0.5,
        scale,
      },
    };
  }
}
