/**
 * app.js — Thin wiring layer uniting Three.js, MachineAssembly,
 * InteractionStateManager, VisionGestureBox, and VoiceController.
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { MachineAssembly } from "./machine_model.js";
import { InteractionStateManager, MODES } from "./state_manager.js";
import { VisionGestureBox } from "./vision_box.js";
import { VoiceController, parseVoiceCommand } from "./voice_control.js";

// ── DOM references ───────────────────────────────────────────────────────────
const viewport = document.getElementById("viewport");
const modelNameEl = document.getElementById("model-name");
const statusDot = document.getElementById("status-dot");
const pillMode = document.getElementById("pill-mode");
const pillBox = document.getElementById("pill-box");
const pillPart = document.getElementById("pill-part");
const pillFps = document.getElementById("pill-fps");
const btnCamera = document.getElementById("btn-camera");
const btnVoice = document.getElementById("btn-voice");
const btnRecalibrate = document.getElementById("btn-recalibrate");
const btnTts = document.getElementById("btn-tts");
const btnExplode = document.getElementById("btn-explode");
const btnAssemble = document.getElementById("btn-assemble");
const btnSpin = document.getElementById("btn-spin");
const btnReset = document.getElementById("btn-reset");
const glbInput = document.getElementById("glb-input");
const dropOverlay = document.getElementById("drop-overlay");
const voiceStatus = document.getElementById("voice-status");
const transcriptText = document.getElementById("transcript-text");
const camPlaceholder = document.getElementById("cam-placeholder");
const camCalibLabel = document.getElementById("cam-calib-label");
const handTelemetry = document.getElementById("hand-telemetry");
const handCursor = document.getElementById("hand-cursor");
const cursorLabel = document.getElementById("cursor-label");
const partListEl = document.getElementById("part-list");
const modeButtons = [...document.querySelectorAll(".mode-btn")];

const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
let hoveredPartName = null;

// ── Three.js Scene ───────────────────────────────────────────────────────────
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  45,
  window.innerWidth / window.innerHeight,
  0.1,
  100
);
const DEFAULT_CAM_POS = new THREE.Vector3(0.4, 1.35, 6.4);
camera.position.copy(DEFAULT_CAM_POS);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
viewport.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.minDistance = 2.6;
controls.maxDistance = 14.0;

// Studio lighting
scene.add(new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.95));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
keyLight.position.set(5, 7, 6);
keyLight.castShadow = true;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
rimLight.position.set(-5, 3, -5);
scene.add(rimLight);

const fillLight = new THREE.PointLight(0xf59e0b, 0.5, 20);
fillLight.position.set(3, -2, 4);
scene.add(fillLight);

// Reference floor grid
const grid = new THREE.GridHelper(18, 24, 0x334155, 0x1e293b);
grid.position.y = -2.25;
scene.add(grid);

// ── Core Modules ─────────────────────────────────────────────────────────────
const stateMgr = new InteractionStateManager();
const machine = new MachineAssembly();
scene.add(machine.root);
stateMgr.setPartNames(machine.getPartNames());

const visionBox = new VisionGestureBox(
  document.getElementById("webcam"),
  document.getElementById("overlay-canvas"),
  {
    onCalibrationChange: (calibrated, text) => {
      stateMgr.setCalibrated(calibrated);
      camCalibLabel.textContent = text;
    },
  }
);

function resetView() {
  const selected = stateMgr.getSnapshot().selectedPart;
  if (selected) {
    machine.resetPart(selected);
    return;
  }
  machine.resetAllPartTransforms();
  machine.root.position.set(0, 0, 0);
  machine.root.rotation.set(0, 0, 0);
  camera.position.copy(DEFAULT_CAM_POS);
  controls.target.set(0, 0, 0);
  controls.update();
}

function renderPartChips() {
  partListEl.innerHTML = "";
  const snap = stateMgr.getSnapshot();
  for (const name of machine.getPartNames()) {
    const btn = document.createElement("button");
    btn.className = "part-chip" + (snap.selectedPart === name ? " selected" : "");
    btn.textContent = name;
    btn.addEventListener("click", () => {
      const next = snap.selectedPart === name ? null : name;
      stateMgr.selectPart(next, "UI");
    });
    partListEl.appendChild(btn);
  }
}

const voice = new VoiceController({
  onStatus: (msg) => {
    voiceStatus.textContent = msg;
  },
  onTranscript: (text) => {
    transcriptText.textContent = `"${text}"`;
  },
  onCommand: (spokenText) => {
    const cmd = parseVoiceCommand(spokenText, machine.getPartNames());
    if (!cmd) return;
    stateMgr.applyCommand(cmd, "VOICE");
    if (cmd.type === "RESET") {
      resetView();
      voice.speak("View reset");
    } else if (cmd.type === "RECALIBRATE") {
      visionBox.requestRecalibration();
      voice.speak("Recalibrating gesture box");
    } else if (cmd.type === "MODE") {
      voice.speak(`${cmd.value.toLowerCase()} mode`);
    } else if (cmd.type === "EXPLODE") {
      voice.speak("Exploding assembly");
    } else if (cmd.type === "ASSEMBLE") {
      voice.speak("Assembling parts");
    } else if (cmd.type === "SELECT_PART") {
      voice.speak(cmd.value ? `Highlighting ${cmd.value}` : "Selection cleared");
    }
  },
});

// ── Sync HUD with StateManager ───────────────────────────────────────────────
stateMgr.onChange((snap) => {
  pillMode.textContent = `MODE: ${snap.mode}`;
  if (snap.selectedPart) {
    pillPart.textContent = `TARGET: ${snap.selectedPart.toUpperCase()}`;
    pillPart.className = "pill pill-target";
  } else {
    pillPart.textContent = "TARGET: WHOLE MACHINE";
    pillPart.className = "pill";
  }
  btnSpin.textContent = snap.gearsSpinning ? "Gears: Spin" : "Gears: Paused";

  if (!snap.cameraActive) {
    pillBox.textContent = "BOX: CAMERA OFF";
    pillBox.className = "pill pill-off";
    statusDot.classList.remove("live");
  } else if (snap.inBox) {
    pillBox.textContent = `BOX: IN (${snap.lastGesture})`;
    pillBox.className = "pill pill-in";
    statusDot.classList.add("live");
  } else {
    pillBox.textContent = "BOX: OUT";
    pillBox.className = "pill pill-out";
    statusDot.classList.remove("live");
  }

  for (const btn of modeButtons) {
    btn.classList.toggle("active", btn.dataset.mode === snap.mode);
  }

  machine.setHighlightedPart(snap.selectedPart);
  renderPartChips();
  transcriptText.textContent = snap.lastCommand;
});

// ── UI Event Listeners ───────────────────────────────────────────────────────
for (const btn of modeButtons) {
  btn.addEventListener("click", () => stateMgr.setMode(btn.dataset.mode, "UI"));
}

btnExplode.addEventListener("click", () => stateMgr.setExploded(true, "UI"));
btnAssemble.addEventListener("click", () => stateMgr.setExploded(false, "UI"));
btnSpin.addEventListener("click", () => stateMgr.toggleGearsSpinning("UI"));
btnReset.addEventListener("click", () => {
  resetView();
  stateMgr.noteCommand("[UI] Reset view");
});

btnRecalibrate.addEventListener("click", () => {
  visionBox.requestRecalibration();
  stateMgr.noteCommand("[UI] Recalibrating Gesture Box...");
});

btnTts.addEventListener("click", () => {
  voice.ttsEnabled = !voice.ttsEnabled;
  btnTts.textContent = voice.ttsEnabled ? "TTS: On" : "TTS: Off";
  if (voice.ttsEnabled) voice.speak("Voice feedback enabled");
});

btnCamera.addEventListener("click", async () => {
  if (visionBox.running) {
    visionBox.stop();
    stateMgr.setCameraActive(false);
    btnCamera.textContent = "Start Camera";
    btnCamera.classList.remove("btn-active-green");
    btnCamera.classList.add("btn-primary");
    camPlaceholder.classList.remove("hidden");
    handCursor.classList.add("hidden");
    hoveredPartName = null;
    handTelemetry.textContent = "Hand: — | Open: — | Pinch: —";
    return;
  }

  btnCamera.disabled = true;
  btnCamera.textContent = "Loading AI...";
  try {
    await visionBox.start();
    stateMgr.setCameraActive(true);
    camPlaceholder.classList.add("hidden");
    btnCamera.textContent = "Stop Camera";
    btnCamera.classList.remove("btn-primary");
    btnCamera.classList.add("btn-active-green");
    stateMgr.noteCommand("Camera live — raise your hand inside the Gesture Box");
  } catch (err) {
    console.error(err);
    stateMgr.noteCommand(`Camera error: ${err.message || err}`);
    btnCamera.textContent = "Start Camera";
  } finally {
    btnCamera.disabled = false;
  }
});

btnVoice.addEventListener("click", () => {
  if (voice.listening) {
    voice.stop();
    btnVoice.textContent = "Start Voice";
    btnVoice.classList.remove("btn-active-green");
    return;
  }
  const ok = voice.start();
  if (ok) {
    btnVoice.textContent = "Stop Voice";
    btnVoice.classList.add("btn-active-green");
  }
});

// Load custom .glb/.gltf
async function handleGLBFile(file) {
  if (!file) return;
  try {
    stateMgr.noteCommand(`Loading ${file.name}...`);
    const parts = await machine.loadGLBFile(file);
    modelNameEl.textContent = machine.label;
    stateMgr.setPartNames(parts);
    resetView();
    stateMgr.noteCommand(`Loaded ${file.name} (${parts.length} parts)`);
  } catch (err) {
    console.error(err);
    stateMgr.noteCommand(`Failed to load model: ${err.message || err}`);
  }
}

glbInput.addEventListener("change", (e) => handleGLBFile(e.target.files?.[0]));

window.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropOverlay.classList.remove("hidden");
});
window.addEventListener("dragleave", (e) => {
  if (e.target === dropOverlay) dropOverlay.classList.add("hidden");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dropOverlay.classList.add("hidden");
  const file = e.dataTransfer?.files?.[0];
  if (file && /\.(glb|gltf)$/i.test(file.name)) {
    handleGLBFile(file);
  } else if (file) {
    stateMgr.noteCommand("Please drop a .glb or .gltf 3D file.");
  }
});

// Keyboard shortcuts
window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
  const key = e.key.toLowerCase();
  if (key === "r") {
    visionBox.requestRecalibration();
    stateMgr.noteCommand("[KEY] Recalibrating Gesture Box...");
  } else if (key === "e") {
    stateMgr.toggleExplode("KEY");
  } else if (e.code === "Space") {
    e.preventDefault();
    const next = stateMgr.getSnapshot().mode === MODES.IDLE ? MODES.ROTATE : MODES.IDLE;
    stateMgr.setMode(next, "KEY");
  }
});

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ── Main Animation Loop ──────────────────────────────────────────────────────
let prevTime = performance.now();
let fpsFrames = 0;
let fpsLastTime = prevTime;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - prevTime) / 1000);
  prevTime = now;

  // Update FPS every 0.5s
  fpsFrames += 1;
  if (now - fpsLastTime >= 500) {
    const fps = (fpsFrames * 1000) / (now - fpsLastTime);
    stateMgr.setFps(fps);
    pillFps.textContent = `FPS: ${Math.round(fps)}`;
    fpsFrames = 0;
    fpsLastTime = now;
  }

  // Process webcam + Gesture Box + Virtual Hand Arrow Cursor
  if (visionBox.running) {
    const obs = visionBox.processFrame(now);
    if (obs) {
      const action = stateMgr.updateVision(obs, now);
      if (obs.handPresent) {
        handTelemetry.textContent =
          `Hand: ${obs.inBox ? "IN" : "OUT"} | ` +
          `Open: ${Math.round((obs.openness ?? 0) * 100)}% | ` +
          `Pinch: ${obs.pinching ? "YES" : "NO"}`;
      } else {
        handTelemetry.textContent = "Hand: — | Open: — | Pinch: —";
      }

      // Show virtual arrow cursor ONLY while hand is inside the Gesture Box
      if (action.pointerVisible && action.pointer) {
        const px = action.pointer.x * window.innerWidth;
        const py = action.pointer.y * window.innerHeight;
        handCursor.classList.remove("hidden");
        handCursor.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;

        // Raycast against 3D machine parts under the arrow tip
        pointerNdc.x = action.pointer.x * 2 - 1;
        pointerNdc.y = -(action.pointer.y * 2 - 1);
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(machine.getPickableMeshes(), false);
        hoveredPartName = hits[0]?.object?.userData?.ownerPartName ?? null;

        handCursor.classList.toggle("hovering", Boolean(hoveredPartName));
        handCursor.classList.toggle("pinching", Boolean(action.pinching));
        if (hoveredPartName) {
          cursorLabel.textContent = hoveredPartName;
          cursorLabel.classList.add("visible");
        } else {
          cursorLabel.classList.remove("visible");
        }

        // Pinch-to-click selects the exact hovered part (or clears on empty space)
        if (action.selectTap) {
          stateMgr.selectPart(hoveredPartName, "PINCH");
          if (hoveredPartName) voice.speak(`Selected ${hoveredPartName}`);
          else voice.speak("Whole machine");
        }
      } else {
        handCursor.classList.add("hidden");
        hoveredPartName = null;
      }

      // Route gestures strictly to the selected part (or whole assembly if none)
      const targetPart = stateMgr.getSnapshot().selectedPart;
      if (action.rotateYaw !== 0 || action.rotatePitch !== 0) {
        if (targetPart) {
          machine.rotatePart(targetPart, action.rotateYaw, action.rotatePitch);
        } else {
          machine.root.rotation.y += action.rotateYaw;
          machine.root.rotation.x = THREE.MathUtils.clamp(
            machine.root.rotation.x + action.rotatePitch,
            -1.2,
            1.2
          );
        }
      }
      if (action.moveX !== 0 || action.moveY !== 0) {
        if (targetPart) {
          const res = machine.movePart(targetPart, action.moveX, action.moveY);
          if (res.snapped) {
            stateMgr.noteCommand(`[SNAP] ${targetPart} snapped back into place`);
            voice.speak(`${targetPart} snapped back`);
          }
        } else {
          machine.root.position.x = THREE.MathUtils.clamp(
            machine.root.position.x + action.moveX * 0.65,
            -2.5,
            2.5
          );
          machine.root.position.y = THREE.MathUtils.clamp(
            machine.root.position.y + action.moveY * 0.65,
            -1.8,
            1.8
          );
        }
      }
      if (action.zoomDelta !== 0) {
        if (targetPart) {
          machine.scalePart(targetPart, action.zoomDelta * 0.45);
        } else {
          const dir = camera.position.clone().sub(controls.target);
          const dist = THREE.MathUtils.clamp(
            dir.length() - action.zoomDelta * 1.4,
            controls.minDistance,
            controls.maxDistance
          );
          dir.normalize().multiplyScalar(dist);
          camera.position.copy(controls.target).add(dir);
        }
      }
    }
  } else {
    handCursor.classList.add("hidden");
  }

  const snap = stateMgr.getSnapshot();
  machine.update(dt, {
    explodeTarget: snap.explodeTarget,
    gearsSpinning: snap.gearsSpinning,
    selectedPart: snap.selectedPart,
  });

  controls.update();
  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
