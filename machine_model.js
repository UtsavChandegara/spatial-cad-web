/**
 * machine_model.js — Procedural meshing industrial Gearbox assembly (12T : 24T)
 * plus drag-and-drop custom .glb / .gltf loader.
 *
 * Every part is a separate named THREE.Group with an explicit explodeOffset vector
 * so Explode / Assemble / Part Highlight work cleanly with zero external CAD files.
 */

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

function createGearGeometry({
  teeth = 12,
  pitchRadius = 0.6,
  thickness = 0.35,
  boreRadius = 0.14,
}) {
  const moduleSize = (pitchRadius * 2) / teeth;
  const addendum = moduleSize * 0.9;
  const dedendum = moduleSize * 1.15;
  const outerR = pitchRadius + addendum;
  const rootR = Math.max(boreRadius + 0.06, pitchRadius - dedendum);

  const shape = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;

  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.18;
    const a2 = a0 + step * 0.28;
    const a3 = a0 + step * 0.52;
    const a4 = a0 + step * 0.62;

    const p0x = Math.cos(a0) * rootR;
    const p0y = Math.sin(a0) * rootR;
    if (i === 0) shape.moveTo(p0x, p0y);
    else shape.lineTo(p0x, p0y);

    shape.lineTo(Math.cos(a1) * rootR, Math.sin(a1) * rootR);
    shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
    shape.lineTo(Math.cos(a3) * outerR, Math.sin(a3) * outerR);
    shape.lineTo(Math.cos(a4) * rootR, Math.sin(a4) * rootR);
  }
  shape.closePath();

  const hole = new THREE.Path();
  hole.absarc(0, 0, boreRadius, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 16,
  });
  geom.center();
  return geom;
}

function makeMaterial(color, metalness = 0.72, roughness = 0.34) {
  return new THREE.MeshStandardMaterial({
    color,
    metalness,
    roughness,
  });
}

export class MachineAssembly {
  constructor() {
    this.root = new THREE.Group();
    this.parts = []; // [{ name, group, basePos, explodeOffset, meshes, origEmissive }]
    this.spinPairs = []; // [{ object, speedRatio }]
    this.currentExplode = 0;
    this.isCustomModel = false;
    this.label = "Procedural Gearbox Assembly (12T : 24T)";
    this.gltfLoader = new GLTFLoader();

    this.buildDefaultGearbox();
  }

  _clearRoot() {
    this.root.traverse((child) => {
      if (child.isMesh || child.isLineSegments) {
        child.geometry?.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material?.dispose();
      }
    });
    while (this.root.children.length) {
      this.root.remove(this.root.children[0]);
    }
    this.parts = [];
    this.spinPairs = [];
    this.currentExplode = 0;
  }

  _createGhostOutline(sourceGroup) {
    const ghost = new THREE.Group();
    const mat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    sourceGroup.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry) return;
      const edges = new THREE.EdgesGeometry(obj.geometry, 24);
      const lines = new THREE.LineSegments(edges, mat);
      lines.position.copy(obj.position);
      lines.rotation.copy(obj.rotation);
      lines.scale.copy(obj.scale);
      ghost.add(lines);
    });
    ghost.visible = false;
    ghost.userData.lineMaterial = mat;
    return ghost;
  }

  _registerPart(name, group, explodeOffset) {
    const meshes = [];
    const origEmissive = new Map();
    group.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        obj.userData.ownerPartName = name;
        meshes.push(obj);
        const col = obj.material.emissive ? obj.material.emissive.getHex() : 0x000000;
        origEmissive.set(obj, col);
      }
    });
    group.userData.partName = name;
    const ghost = this._createGhostOutline(group);
    ghost.position.copy(group.position);
    ghost.rotation.copy(group.rotation);
    ghost.scale.copy(group.scale);
    this.root.add(ghost);

    this.parts.push({
      name,
      group,
      ghost,
      basePos: group.position.clone(),
      baseRot: group.rotation.clone(),
      baseScale: group.scale.clone(),
      userOffset: new THREE.Vector3(0, 0, 0),
      userRotX: 0,
      userRotY: 0,
      userScale: 1.0,
      wasPulledOut: false,
      explodeOffset: new THREE.Vector3(...explodeOffset),
      meshes,
      origEmissive,
    });
    this.root.add(group);
  }

  buildDefaultGearbox() {
    this._clearRoot();
    this.isCustomModel = false;
    this.label = "Procedural Gearbox Assembly (12T : 24T)";

    const pinionTeeth = 12;
    const mainTeeth = 24;
    const moduleVal = 0.095;
    const pinionPitch = (pinionTeeth * moduleVal) / 2; // 0.57
    const mainPitch = (mainTeeth * moduleVal) / 2;     // 1.14
    const centerDist = pinionPitch + mainPitch;        // 1.71
    const pinionX = -centerDist * 0.42;
    const mainX = centerDist * 0.58;

    // 1. Base Plate
    const baseGroup = new THREE.Group();
    const baseMat = makeMaterial(0x334155, 0.55, 0.55);
    const basePlate = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.28, 1.9), baseMat);
    basePlate.position.set(0.15, -1.65, 0);
    basePlate.castShadow = true;
    basePlate.receiveShadow = true;
    baseGroup.add(basePlate);

    // 4 Corner mounting bolts
    const boltMat = makeMaterial(0x94a3b8, 0.85, 0.25);
    for (const bx of [-1.75, 2.05]) {
      for (const bz of [-0.68, 0.68]) {
        const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.14, 6), boltMat);
        bolt.position.set(bx, -1.46, bz);
        baseGroup.add(bolt);
      }
    }
    this._registerPart("Base Plate", baseGroup, [0, -1.25, 0]);

    // 2. Rear Housing Frame
    const housingGroup = new THREE.Group();
    const housingMat = makeMaterial(0x475569, 0.62, 0.44);
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(3.9, 2.9, 0.22), housingMat);
    backWall.position.set(0.15, -0.05, -0.68);
    backWall.receiveShadow = true;
    housingGroup.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.9, 1.15), housingMat);
    leftWall.position.set(-1.69, -0.05, -0.22);
    housingGroup.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.9, 1.15), housingMat);
    rightWall.position.set(1.99, -0.05, -0.22);
    housingGroup.add(rightWall);
    this._registerPart("Housing", housingGroup, [0, 0.2, -1.65]);

    // 3. Input Shaft (left, drives Pinion)
    const inputShaftGroup = new THREE.Group();
    inputShaftGroup.position.set(pinionX, 0, 0);
    const steelMat = makeMaterial(0xcbd5e1, 0.9, 0.2);
    const inputShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 2.3, 28), steelMat);
    inputShaft.rotation.x = Math.PI / 2;
    inputShaft.position.z = 0.08;
    inputShaftGroup.add(inputShaft);
    // Keyway bar for visible rotation
    const keyBar = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 1.9), makeMaterial(0x1e293b, 0.5, 0.5));
    keyBar.position.set(0, 0.14, 0.12);
    inputShaftGroup.add(keyBar);
    this._registerPart("Input Shaft", inputShaftGroup, [-0.35, 0, -1.1]);
    this.spinPairs.push({ object: inputShaftGroup, speedRatio: 1.0 });

    // 4. Pinion Gear (12 teeth, gunmetal blue-steel)
    const pinionGroup = new THREE.Group();
    pinionGroup.position.set(pinionX, 0, 0.12);
    const pinionMat = makeMaterial(0x38bdf8, 0.78, 0.28);
    const pinionMesh = new THREE.Mesh(
      createGearGeometry({
        teeth: pinionTeeth,
        pitchRadius: pinionPitch,
        thickness: 0.42,
        boreRadius: 0.155,
      }),
      pinionMat
    );
    pinionMesh.castShadow = true;
    pinionGroup.add(pinionMesh);
    // Hub collar
    const pinionHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.27, 0.27, 0.56, 24),
      makeMaterial(0x1e293b, 0.8, 0.3)
    );
    pinionHub.rotation.x = Math.PI / 2;
    pinionGroup.add(pinionHub);
    this._registerPart("Pinion Gear", pinionGroup, [-0.95, 0.25, 1.25]);
    this.spinPairs.push({ object: pinionGroup, speedRatio: 1.0 });

    // 5. Output Shaft (right, driven by Main Gear)
    const outputShaftGroup = new THREE.Group();
    outputShaftGroup.position.set(mainX, 0, 0);
    const outputShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 2.35, 28), steelMat);
    outputShaft.rotation.x = Math.PI / 2;
    outputShaft.position.z = 0.08;
    outputShaftGroup.add(outputShaft);
    const outKey = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 1.95), makeMaterial(0x1e293b, 0.5, 0.5));
    outKey.position.set(0, 0.17, 0.12);
    outputShaftGroup.add(outKey);
    this._registerPart("Output Shaft", outputShaftGroup, [0.45, 0, -1.1]);
    this.spinPairs.push({ object: outputShaftGroup, speedRatio: -(pinionTeeth / mainTeeth) });

    // 6. Main Gear (24 teeth, machined brass/bronze)
    const mainGearGroup = new THREE.Group();
    mainGearGroup.position.set(mainX, 0, 0.12);
    // Offset tooth phase by half a tooth pitch so teeth mesh visually
    mainGearGroup.rotation.z = Math.PI / mainTeeth;
    const brassMat = makeMaterial(0xd99b26, 0.82, 0.26);
    const mainMesh = new THREE.Mesh(
      createGearGeometry({
        teeth: mainTeeth,
        pitchRadius: mainPitch,
        thickness: 0.42,
        boreRadius: 0.195,
      }),
      brassMat
    );
    mainMesh.castShadow = true;
    mainGearGroup.add(mainMesh);
    // Lightening holes ring detail via dark flange
    const mainHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.58, 28),
      makeMaterial(0x78350f, 0.75, 0.35)
    );
    mainHub.rotation.x = Math.PI / 2;
    mainGearGroup.add(mainHub);
    this._registerPart("Main Gear", mainGearGroup, [1.05, 0.35, 1.35]);
    this.spinPairs.push({ object: mainGearGroup, speedRatio: -(pinionTeeth / mainTeeth) });

    // 7. Front Bearing Cover Plates
    const capGroup = new THREE.Group();
    const capMat = makeMaterial(0x64748b, 0.75, 0.32);
    for (const [cx, r] of [[pinionX, 0.44], [mainX, 0.52]]) {
      const cap = new THREE.Mesh(new THREE.TorusGeometry(r, 0.085, 14, 32), capMat);
      cap.position.set(cx, 0, 0.62);
      capGroup.add(cap);
    }
    const brace = new THREE.Mesh(new THREE.BoxGeometry(centerDist + 0.5, 0.22, 0.12), capMat);
    brace.position.set((pinionX + mainX) / 2, 0, 0.62);
    capGroup.add(brace);
    this._registerPart("Bearing Caps", capGroup, [0, 0.1, 2.35]);
  }

  async loadGLBFile(file) {
    const buffer = await file.arrayBuffer();
    return new Promise((resolve, reject) => {
      this.gltfLoader.parse(
        buffer,
        "",
        (gltf) => {
          this._clearRoot();
          this.isCustomModel = true;
          this.label = `Custom CAD: ${file.name}`;

          const scene = gltf.scene;
          const box = new THREE.Box3().setFromObject(scene);
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          const maxDim = Math.max(size.x, size.y, size.z, 0.001);
          const scale = 3.2 / maxDim;

          scene.position.sub(center);
          scene.scale.setScalar(scale);
          this.root.add(scene);

          // Register mesh children for explode & highlight
          let idx = 0;
          scene.updateMatrixWorld(true);
          scene.traverse((obj) => {
            if (!obj.isMesh) return;
            idx += 1;
            const partName = obj.name?.trim() || `Part ${idx}`;
            const partBox = new THREE.Box3().setFromObject(obj);
            const partCenter = partBox.getCenter(new THREE.Vector3());
            const dir = partCenter.lengthSq() > 0.001
              ? partCenter.clone().normalize()
              : new THREE.Vector3(Math.cos(idx), Math.sin(idx), 0.3);
            const origEmissive = new Map();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              if (m?.emissive) origEmissive.set(m, m.emissive.getHex());
            }
            obj.userData.ownerPartName = partName;
            const ghost = this._createGhostOutline(obj);
            ghost.position.copy(obj.position);
            ghost.rotation.copy(obj.rotation);
            ghost.scale.copy(obj.scale);
            (obj.parent || scene).add(ghost);

            this.parts.push({
              name: partName,
              group: obj,
              ghost,
              basePos: obj.position.clone(),
              baseRot: obj.rotation.clone(),
              baseScale: obj.scale.clone(),
              userOffset: new THREE.Vector3(0, 0, 0),
              userRotX: 0,
              userRotY: 0,
              userScale: 1.0,
              wasPulledOut: false,
              explodeOffset: dir.multiplyScalar(1.35 / scale),
              meshes: [obj],
              origEmissive,
            });
          });
          resolve(this.getPartNames());
        },
        (err) => reject(err)
      );
    });
  }

  getPartNames() {
    return this.parts.map((p) => p.name);
  }

  getPickableMeshes() {
    const meshes = [];
    for (const part of this.parts) {
      for (const m of part.meshes) meshes.push(m);
    }
    return meshes;
  }

  _findPart(partName) {
    if (!partName) return null;
    const key = partName.toLowerCase();
    return this.parts.find((p) => p.name.toLowerCase() === key) || null;
  }

  movePart(partName, dx, dy) {
    const part = this._findPart(partName);
    if (!part) return { snapped: false, distance: 0 };

    part.userOffset.x = THREE.MathUtils.clamp(part.userOffset.x + dx, -4.5, 4.5);
    part.userOffset.y = THREE.MathUtils.clamp(part.userOffset.y + dy, -3.5, 3.5);

    const dist = part.userOffset.length();
    if (dist > 0.45) {
      part.wasPulledOut = true;
    }
    // Magnetic snap back to home slot when returned close to its outline
    if (part.wasPulledOut && dist < 0.34) {
      part.userOffset.set(0, 0, 0);
      part.wasPulledOut = false;
      return { snapped: true, distance: 0 };
    }
    return { snapped: false, distance: dist };
  }

  rotatePart(partName, yawDelta, pitchDelta) {
    const part = this._findPart(partName);
    if (!part) return;
    part.userRotY += yawDelta;
    part.userRotX = THREE.MathUtils.clamp(part.userRotX + pitchDelta, -1.5, 1.5);
  }

  scalePart(partName, delta) {
    const part = this._findPart(partName);
    if (!part) return;
    part.userScale = THREE.MathUtils.clamp(part.userScale + delta, 0.45, 2.2);
  }

  resetPart(partName) {
    const part = this._findPart(partName);
    if (!part) return;
    part.userOffset.set(0, 0, 0);
    part.userRotX = 0;
    part.userRotY = 0;
    part.userScale = 1.0;
    part.wasPulledOut = false;
  }

  resetAllPartTransforms() {
    for (const part of this.parts) {
      part.userOffset.set(0, 0, 0);
      part.userRotX = 0;
      part.userRotY = 0;
      part.userScale = 1.0;
      part.wasPulledOut = false;
    }
  }

  setHighlightedPart(partName) {
    for (const part of this.parts) {
      const isHit = partName && part.name.toLowerCase() === partName.toLowerCase();
      for (const mesh of part.meshes) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (!mat?.emissive) continue;
          if (isHit) {
            mat.emissive.setHex(0xd97706);
            mat.emissiveIntensity = 0.65;
          } else {
            const orig = part.origEmissive.get(mesh) ?? part.origEmissive.get(mat) ?? 0x000000;
            mat.emissive.setHex(orig);
            mat.emissiveIntensity = 0.0;
          }
        }
      }
    }
  }

  update(dt, { explodeTarget = 0, gearsSpinning = true, selectedPart = null } = {}) {
    // Smoothly interpolate explode amount
    const blend = Math.min(1, dt * 6.5);
    this.currentExplode += (explodeTarget - this.currentExplode) * blend;

    const spinMap = new Map();
    if (gearsSpinning && !this.isCustomModel) {
      const omega = dt * 1.15;
      for (const pair of this.spinPairs) {
        const ownerName = pair.object.userData.partName;
        // Keep the current angle frozen while the user inspects/rotates this part
        if (selectedPart && ownerName && ownerName.toLowerCase() === selectedPart.toLowerCase()) {
          spinMap.set(pair.object, pair.spinAngle ?? 0);
          continue;
        }
        pair.spinAngle = (pair.spinAngle ?? 0) + omega * pair.speedRatio;
        spinMap.set(pair.object, pair.spinAngle);
      }
    } else {
      for (const pair of this.spinPairs) {
        spinMap.set(pair.object, pair.spinAngle ?? 0);
      }
    }

    for (const part of this.parts) {
      const homePos = part.basePos.clone().addScaledVector(part.explodeOffset, this.currentExplode);
      part.group.position.copy(homePos).add(part.userOffset);

      const spinZ = spinMap.get(part.group) ?? 0;
      part.group.rotation.set(
        part.baseRot.x + part.userRotX,
        part.baseRot.y + part.userRotY,
        part.baseRot.z + spinZ
      );
      part.group.scale.copy(part.baseScale).multiplyScalar(part.userScale);

      // Keep the wireframe outline locked at the part's home slot inside the machine
      if (part.ghost) {
        const dist = part.userOffset.length();
        const isSelected = Boolean(
          selectedPart && part.name.toLowerCase() === selectedPart.toLowerCase()
        );
        const showGhost =
          dist > 0.04 ||
          Math.abs(part.userScale - 1.0) > 0.05 ||
          Math.abs(part.userRotX) > 0.05 ||
          Math.abs(part.userRotY) > 0.05 ||
          isSelected;
        part.ghost.visible = showGhost;
        if (showGhost) {
          part.ghost.position.copy(homePos);
          part.ghost.rotation.set(part.baseRot.x, part.baseRot.y, part.baseRot.z + spinZ);
          part.ghost.scale.copy(part.baseScale);
          const lineMat = part.ghost.userData.lineMaterial;
          if (lineMat) {
            if (dist > 0.04 && dist < 0.65) {
              // Bright green snap cue when returned close to home slot
              lineMat.color.setHex(0x22c55e);
              lineMat.opacity = 0.92;
            } else if (dist > 0.04) {
              lineMat.color.setHex(0x38bdf8);
              lineMat.opacity = 0.82;
            } else {
              // Subtle home guide while selected at rest
              lineMat.color.setHex(0x38bdf8);
              lineMat.opacity = 0.35;
            }
          }
        }
      }
    }
  }
}
