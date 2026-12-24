# Spatial CAD — Voice + Gesture Box + 3D Machine (Browser Edition)

A **$0-hosted, 100% client-side** spatial CAD viewer combining:
- **Three.js** — Built-in procedural meshing **12T : 24T industrial gearbox** (7 separable parts) + drag-and-drop **`.glb` / `.gltf`** loader.
- **`@mediapipe/tasks-vision`** — Browser-based Pose + Hand tracking with a **shoulder-calibrated Gesture Box** & hysteresis (adapted from `THE-ROOM`).
- **Web Speech API** — Built-in Chrome/Edge voice control (`"rotate"`, `"zoom"`, `"explode"`, `"assemble"`, `"main gear"`, `"reset"`, `"stop"`) + optional TTS confirmation.
- **`InteractionStateManager`** — Central coordinator applying EMA smoothing, deadzones, 5-frame grace period, **hand-as-arrow virtual cursor (`IN BOX` only) with Three.js raycast pinch-to-click**, **part-scoped rotate/zoom/reset**, and **two-factor zoom (thumb–index spread + palm openness)**.

> **No backend server needed.** Every visitor's browser runs MediaPipe and Three.js locally.

---

## Run Locally (Zero Build Step)

Browser ES modules + webcam/mic require `http://localhost` (not `file://`). From this folder run:

```powershell
python -m http.server 8000
```

Then open **http://localhost:8000** in **Chrome** or **Edge**.

---

## Voice Commands
| Say | Action |
|---|---|
| `"rotate"` / `"turn"` | Switch Gesture Box to **Rotate** mode |
| `"zoom"` / `"scale"` | Switch Gesture Box to **Zoom** mode (spread/open = IN, pinch/close = OUT) |
| `"move"` / `"grab"` / `"drag"` | Switch to **Move Part** mode (leaves a wireframe ghost outline + magnetic snap-back) |
| `"select"` / `"inspect"` | Switch Gesture Box to **Select Part** mode (pinch to click part under arrow) |
| `"stop"` / `"idle"` / `"lock"` | Lock hand input (**Idle** mode) |
| `"explode"` / `"open up"` | Slide all parts apart along disassembly axes |
| `"assemble"` / `"close up"` | Reassemble the machine |
| `"main gear"` / `"pinion"` / `"housing"` / `"base"` / `"shaft"` | Target that part (rotate/zoom/move/reset affect only that part) |
| `"all"` / `"whole machine"` / `"deselect"` | Return control to the whole machine |
| `"reset"` / `"put back"` / `"snap back"` | Reset target part back to its outline (or whole view) |
| `"recalibrate"` | Recalibrate Gesture Box from your shoulders |

---

## Deploy Free ($0/month) on GitHub Pages
1. Push this `spatial-cad-web/` folder to its own GitHub repository.
2. Go to **Settings → Pages → Source: `Deploy from a branch` (`main` / `/ (root)`)**.
3. Open your live `https://<username>.github.io/<repo>/` URL (HTTPS automatically enables webcam & mic permissions!).

---

## Custom CAD Models
Click **Load Custom .glb / .gltf** or drag-and-drop any `.glb`/`.gltf` file onto the window. Free models are available on [Poly Pizza](https://poly.pizza/) and [Sketchfab](https://sketchfab.com/).
