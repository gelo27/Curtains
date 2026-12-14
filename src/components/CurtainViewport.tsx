import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ClothPiece,
  PointerDragState,
  stepClothSimulation,
} from '../engine/clothPhysics';
import { createClothMaterial, patternToInt } from '../engine/clothShader';
import {
  BuiltCurtainSet,
  HardwareSpec,
  STAGE_ROD_Y,
  buildCurtainPreset,
  updateCurtainOpenness,
} from '../engine/curtainPresets';
import {
  BackgroundMode,
  MATERIALS,
  RodStyleMode,
  SimState,
} from '../engine/types';

export interface CurtainViewportHandle {
  rebuild: () => void;
  updateOpenness: () => void;
  resetCamera: () => void;
  exportPng: () => void;
}

interface CurtainViewportProps {
  stateRef: React.MutableRefObject<SimState>;
  orbitMode: boolean;
  onStatsUpdate: (fps: number, nodes: number, stepMs: number) => void;
  onPinToggleMessage: (msg: string) => void;
}

const WALL_Z = -0.52;
const DEFAULT_CAM_POS = new THREE.Vector3(0, 0.18, 8.85);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0.08, 0);

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function buildPlasterTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(256, 200, 40, 256, 256, 360);
  grad.addColorStop(0, '#f4efe7');
  grad.addColorStop(0.6, '#eae2d6');
  grad.addColorStop(1, '#ddd3c4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle organic plaster grain
  const img = ctx.getImageData(0, 0, 512, 512);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = (Math.sin(i * 0.13) * 43758.5453) % 1;
    const delta = (n - 0.5) * 6;
    data[i] = Math.max(0, Math.min(255, data[i] + delta));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + delta));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + delta));
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function disposeGroupChildren(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.geometry?.dispose();
        if (Array.isArray(m.material)) {
          m.material.forEach((mat) => mat.dispose());
        } else {
          m.material?.dispose();
        }
      }
    });
  }
}

function getRodMaterialProps(rodMode: RodStyleMode): {
  color: number;
  metalness: number;
  roughness: number;
} {
  if (rodMode === 'brass') {
    return { color: 0xc89a45, metalness: 0.88, roughness: 0.24 };
  }
  if (rodMode === 'wood') {
    return { color: 0x613d22, metalness: 0.08, roughness: 0.58 };
  }
  return { color: 0x1b1d22, metalness: 0.72, roughness: 0.34 };
}

export const CurtainViewport = forwardRef<CurtainViewportHandle, CurtainViewportProps>(
  ({ stateRef, orbitMode, onStatsUpdate, onPinToggleMessage }, ref) => {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const orbitModeRef = useRef(orbitMode);
    orbitModeRef.current = orbitMode;

    const [contextLost, setContextLost] = useState(false);

    const callbacksRef = useRef({ onStatsUpdate, onPinToggleMessage });
    callbacksRef.current = { onStatsUpdate, onPinToggleMessage };

    const engineRef = useRef<{
      rebuild: () => void;
      updateOpenness: () => void;
      resetCamera: () => void;
      exportPng: () => void;
    } | null>(null);

    useImperativeHandle(ref, () => ({
      rebuild: () => engineRef.current?.rebuild(),
      updateOpenness: () => engineRef.current?.updateOpenness(),
      resetCamera: () => engineRef.current?.resetCamera(),
      exportPng: () => engineRef.current?.exportPng(),
    }));

    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareWebGL();
      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.touchAction = 'none';

      container.appendChild(renderer.domElement);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#e6dfd4');
      scene.fog = new THREE.Fog('#e6dfd4', 18, 42);

      // Studio environment reflections for brass/iron hardware
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      pmrem.dispose();

      const camera = new THREE.PerspectiveCamera(
        34,
        Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
        0.1,
        60
      );
      camera.position.copy(DEFAULT_CAM_POS);
      camera.lookAt(DEFAULT_CAM_TARGET);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(DEFAULT_CAM_TARGET);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.07;
      controls.minDistance = 4.2;
      controls.maxDistance = 15.0;
      controls.minPolarAngle = Math.PI * 0.22;
      controls.maxPolarAngle = Math.PI * 0.72;
      controls.minAzimuthAngle = -Math.PI * 0.36;
      controls.maxAzimuthAngle = Math.PI * 0.36;
      controls.enabled = orbitModeRef.current;

      // Three-point Studio Lighting Rig
      const hemiLight = new THREE.HemisphereLight(0xf6f8fc, 0xcabfae, 0.75);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(0xfff7ec, 1.85);
      keyLight.position.set(4.5, 5.8, 7.2);
      keyLight.castShadow = !isSoftwareGl;
      keyLight.shadow.mapSize.width = 1024;
      keyLight.shadow.mapSize.height = 1024;
      keyLight.shadow.camera.near = 1.0;
      keyLight.shadow.camera.far = 20.0;
      keyLight.shadow.camera.left = -6.0;
      keyLight.shadow.camera.right = 6.0;
      keyLight.shadow.camera.top = 5.0;
      keyLight.shadow.camera.bottom = -5.0;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.025;
      keyLight.shadow.radius = 4;
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xdce8f8, 0.72);
      fillLight.position.set(-5.2, 2.4, 5.5);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xfff3dc, 0.45);
      rimLight.position.set(0.0, 3.5, -3.5);
      scene.add(rimLight);

      // Studio Wall & Window Backdrop Group
      const backdropGroup = new THREE.Group();
      scene.add(backdropGroup);

      const plasterTex = buildPlasterTexture();
      const wallMat = new THREE.MeshStandardMaterial({
        map: plasterTex,
        roughness: 0.92,
        metalness: 0.0,
      });
      const wallMesh = new THREE.Mesh(new THREE.PlaneGeometry(36, 24), wallMat);
      wallMesh.position.set(0, 0, WALL_Z);
      wallMesh.receiveShadow = true;
      backdropGroup.add(wallMesh);

      // Window frame group (visible in 'window' mode)
      const windowGroup = new THREE.Group();
      windowGroup.position.set(0, 0.05, WALL_Z + 0.015);
      backdropGroup.add(windowGroup);

      const skyMat = new THREE.MeshBasicMaterial({ color: 0xd9eefc });
      const skyPlane = new THREE.Mesh(new THREE.PlaneGeometry(6.0, 4.3), skyMat);
      windowGroup.add(skyPlane);

      const frameMat = new THREE.MeshStandardMaterial({
        color: 0xd6cfc4,
        roughness: 0.75,
        metalness: 0.05,
      });
      const frameBars = [
        new THREE.BoxGeometry(6.24, 0.16, 0.06), // top
        new THREE.BoxGeometry(6.24, 0.18, 0.10), // sill
        new THREE.BoxGeometry(0.16, 4.46, 0.06), // left
        new THREE.BoxGeometry(0.16, 4.46, 0.06), // right
        new THREE.BoxGeometry(0.08, 4.3, 0.04),  // center mullion
        new THREE.BoxGeometry(6.0, 0.07, 0.04),  // transom
      ];
      const framePos: Array<[number, number, number]> = [
        [0, 2.15, 0.02],
        [0, -2.18, 0.04],
        [-3.04, 0, 0.02],
        [3.04, 0, 0.02],
        [0, 0, 0.02],
        [0, 0.45, 0.02],
      ];
      frameBars.forEach((geo, idx) => {
        const m = new THREE.Mesh(geo, frameMat);
        m.position.set(...framePos[idx]);
        m.receiveShadow = true;
        windowGroup.add(m);
      });

      // Groups for curtains, hardware, and pin gizmos
      const clothGroup = new THREE.Group();
      const hardwareGroup = new THREE.Group();
      const pinMarkerGroup = new THREE.Group();
      scene.add(clothGroup);
      scene.add(hardwareGroup);
      scene.add(pinMarkerGroup);

      const clothMaterial = createClothMaterial();
      const depthMaterial = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
      });

      let currentSet: BuiltCurtainSet = buildCurtainPreset(stateRef.current);
      let clothMeshes: THREE.Mesh[] = [];
      let bottomBarMesh: THREE.Mesh | null = null;
      let rollerBarrelMesh: THREE.Mesh | null = null;
      let ringBindings: Array<{
        piece: ClothPiece;
        nodeIdx: number;
        mesh: THREE.Object3D;
        yOff: number;
        zOff: number;
      }> = [];
      let activeBgMode: BackgroundMode | null = null;
      let activeRodMode: RodStyleMode | null = null;

      // Reusable InstancedMesh for pin mode visual dots + active hover ring
      const pinGeo = new THREE.SphereGeometry(0.048, 12, 12);
      const pinMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
      const pinHighlightGeo = new THREE.SphereGeometry(0.075, 14, 14);
      const pinHighlightMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
      });
      const pinHighlightMesh = new THREE.Mesh(pinHighlightGeo, pinHighlightMat);
      pinHighlightMesh.visible = false;
      pinMarkerGroup.add(pinHighlightMesh);
      let pinInstanced: THREE.InstancedMesh | null = null;

      function rebuildHardware(hw: HardwareSpec) {
        disposeGroupChildren(hardwareGroup);
        bottomBarMesh = null;
        rollerBarrelMesh = null;
        ringBindings = [];

        const { color, metalness, roughness } = getRodMaterialProps(stateRef.current.rodMode);
        const rodMat = new THREE.MeshStandardMaterial({ color, metalness, roughness });
        const clothAccentMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(stateRef.current.color),
          roughness: 0.65,
          metalness: 0.05,
        });

        const halfW = hw.rodWidth / 2;

        if (hw.rodType === 'rod') {
          // Cylindrical rod
          const rodGeo = new THREE.CylinderGeometry(0.042, 0.042, hw.rodWidth, 24);
          rodGeo.rotateZ(Math.PI / 2);
          const rod = new THREE.Mesh(rodGeo, rodMat);
          rod.position.set(0, hw.rodY + 0.055, 0.02);
          rod.castShadow = true;
          hardwareGroup.add(rod);

          // Finials (sculpted spheres + collar rings)
          for (const side of [-1, 1]) {
            const collarGeo = new THREE.CylinderGeometry(0.058, 0.058, 0.05, 18);
            collarGeo.rotateZ(Math.PI / 2);
            const collar = new THREE.Mesh(collarGeo, rodMat);
            collar.position.set(side * (halfW + 0.02), hw.rodY + 0.055, 0.02);
            hardwareGroup.add(collar);

            const finialGeo = new THREE.SphereGeometry(0.11, 20, 16);
            const finial = new THREE.Mesh(finialGeo, rodMat);
            finial.position.set(side * (halfW + 0.13), hw.rodY + 0.055, 0.02);
            finial.castShadow = true;
            hardwareGroup.add(finial);
          }

          // Wall mounting brackets
          for (const bx of [-halfW + 0.35, halfW - 0.35]) {
            const bracketGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.56, 12);
            bracketGeo.rotateX(Math.PI / 2);
            const bracket = new THREE.Mesh(bracketGeo, rodMat);
            bracket.position.set(bx, hw.rodY + 0.055, -0.25);
            hardwareGroup.add(bracket);
          }

          // Dynamic sliding rings bound to top pinned nodes for openable/pleated rod curtains
          const hasSlidingRodPieces = currentSet.pieces.some(
            (p) => p.slideSide === 'left' || p.slideSide === 'right' || p.slideSide === 'center'
          );
          if (hw.showRings || hasSlidingRodPieces) {
            const ringGeo = new THREE.TorusGeometry(0.062, 0.013, 8, 20);
            for (const p of currentSet.pieces) {
              if (p.slideSide === 'none') continue;
              const pinRow = p.pinned[0] ? 0 : p.pinned[p.cols] ? 1 : 0;
              if (p.kind === 'threads') {
                const ringCount = 10;
                for (let k = 0; k < ringCount; k++) {
                  const col = Math.round((k / (ringCount - 1)) * (p.cols - 1));
                  const nodeIdx = pinRow * p.cols + col;
                  const ring = new THREE.Mesh(ringGeo, rodMat);
                  ring.rotation.y = Math.PI / 2;
                  ring.position.set(p.px[nodeIdx], hw.rodY + 0.052, 0.02);
                  hardwareGroup.add(ring);
                  ringBindings.push({ piece: p, nodeIdx, mesh: ring, yOff: 0.052, zOff: 0.0 });
                }
              } else {
                const desired = p.slideSide === 'center' ? 14 : 7;
                const step = Math.max(1, Math.floor((p.cols - 1) / (desired - 1)));
                for (let col = 0; col < p.cols; col += step) {
                  const nodeIdx = pinRow * p.cols + col;
                  const ring = new THREE.Mesh(ringGeo, rodMat);
                  ring.rotation.y = Math.PI / 2;
                  ring.position.set(p.px[nodeIdx], hw.rodY + 0.048, 0.02);
                  hardwareGroup.add(ring);
                  ringBindings.push({ piece: p, nodeIdx, mesh: ring, yOff: 0.048, zOff: 0.0 });
                }
                const lastIdx = pinRow * p.cols + (p.cols - 1);
                if ((p.cols - 1) % step !== 0) {
                  const ring = new THREE.Mesh(ringGeo, rodMat);
                  ring.rotation.y = Math.PI / 2;
                  ring.position.set(p.px[lastIdx], hw.rodY + 0.048, 0.02);
                  hardwareGroup.add(ring);
                  ringBindings.push({ piece: p, nodeIdx: lastIdx, mesh: ring, yOff: 0.048, zOff: 0.0 });
                }
              }
            }
          }
        } else if (hw.rodType === 'cassette') {
          // Architectural Roller Cassette housing
          const cassetteMat = new THREE.MeshStandardMaterial({
            color: 0x3b3e45,
            metalness: 0.45,
            roughness: 0.42,
          });
          const bodyGeo = new THREE.CylinderGeometry(0.105, 0.105, hw.rodWidth, 24);
          bodyGeo.rotateZ(Math.PI / 2);
          const body = new THREE.Mesh(bodyGeo, cassetteMat);
          body.position.set(0, hw.rodY - 0.02, -0.04);
          body.castShadow = true;
          hardwareGroup.add(body);
          rollerBarrelMesh = body;

          // Top valance bar
          const capBar = new THREE.Mesh(
            new THREE.BoxGeometry(hw.rodWidth + 0.08, 0.16, 0.18),
            new THREE.MeshStandardMaterial({ color: 0x2c2f36, metalness: 0.5, roughness: 0.4 })
          );
          capBar.position.set(0, hw.rodY + 0.02, -0.02);
          capBar.castShadow = true;
          hardwareGroup.add(capBar);

          // Weighted bottom aluminum bar (follows cloth bottom dynamically)
          const bBarGeo = new THREE.CylinderGeometry(0.032, 0.032, hw.rodWidth - 0.14, 16);
          bBarGeo.rotateZ(Math.PI / 2);
          bottomBarMesh = new THREE.Mesh(bBarGeo, cassetteMat);
          bottomBarMesh.castShadow = true;
          hardwareGroup.add(bottomBarMesh);
        } else if (hw.rodType === 'headrail') {
          // Vertical Blinds clean white/silver architectural headrail + sliding carriers
          const railMat = new THREE.MeshStandardMaterial({
            color: 0xdedbd5,
            metalness: 0.12,
            roughness: 0.42,
          });
          const rail = new THREE.Mesh(
            new THREE.BoxGeometry(hw.rodWidth + 0.16, 0.24, 0.24),
            railMat
          );
          rail.position.set(0, hw.rodY - 0.02, -0.02);
          rail.castShadow = true;
          hardwareGroup.add(rail);

          const carrierGeo = new THREE.BoxGeometry(0.06, 0.07, 0.08);
          const carrierMat = new THREE.MeshStandardMaterial({ color: 0xb7b3ab, roughness: 0.4 });
          for (const p of currentSet.pieces) {
            if (p.kind !== 'slats') continue;
            const numSlats = Math.floor(p.cols / 2);
            for (let s = 0; s < numSlats; s++) {
              const nodeIdx = s * 2;
              const glider = new THREE.Mesh(carrierGeo, carrierMat);
              glider.position.set(p.px[nodeIdx], hw.rodY - 0.12, 0.0);
              hardwareGroup.add(glider);
              ringBindings.push({ piece: p, nodeIdx, mesh: glider, yOff: -0.04, zOff: 0.0 });
            }
          }
        } else {
          // Minimal concealed rail (London, Austrian, Japanese) + panel gliders
          const track = new THREE.Mesh(
            new THREE.BoxGeometry(hw.rodWidth, 0.06, 0.22),
            rodMat
          );
          track.position.set(0, hw.rodY + 0.02, 0.0);
          track.castShadow = true;
          hardwareGroup.add(track);

          const gliderGeo = new THREE.BoxGeometry(0.08, 0.07, 0.05);
          for (const p of currentSet.pieces) {
            if (p.slideSide !== 'panel') continue;
            for (const col of [0, p.cols - 1]) {
              const glider = new THREE.Mesh(gliderGeo, rodMat);
              glider.position.set(p.px[col], hw.rodY + 0.01, p.pz[col]);
              hardwareGroup.add(glider);
              ringBindings.push({ piece: p, nodeIdx: col, mesh: glider, yOff: 0.03, zOff: 0.0 });
            }
          }
        }

        // Pull chain for Roller / Vertical Blinds
        if (hw.pullChainSide === 'right') {
          const chainX = halfW - 0.05;
          const chainH = Math.min(3.1, stateRef.current.height / 100 * 0.78);
          const chainGeo = new THREE.CylinderGeometry(0.011, 0.011, chainH, 8);
          const chainMat = new THREE.MeshStandardMaterial({
            color: 0xd0cdc7,
            metalness: 0.7,
            roughness: 0.3,
          });
          const chain = new THREE.Mesh(chainGeo, chainMat);
          chain.position.set(chainX, hw.rodY - chainH / 2 - 0.06, 0.03);
          hardwareGroup.add(chain);

          const weight = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.12, 12), chainMat);
          weight.position.set(chainX, hw.rodY - chainH - 0.06, 0.03);
          hardwareGroup.add(weight);
        }

        // Sandglass tailored fabric waist band
        if (hw.waistBand) {
          const bandGeo = new THREE.CylinderGeometry(
            hw.waistBand.width * 0.52,
            hw.waistBand.width * 0.52,
            0.22,
            24,
            1,
            false
          );
          bandGeo.scale(1.0, 1.0, 0.55);
          const band = new THREE.Mesh(bandGeo, clothAccentMat);
          band.position.set(0, hw.waistBand.y, hw.waistBand.z);
          band.castShadow = true;
          hardwareGroup.add(band);
        }

        // Italian holdback wall rosettes (actual tieback straps are simulated as Verlet ClothPieces)
        for (const tb of hw.tiebacks) {
          const rosette = new THREE.Group();
          rosette.position.set(tb.wallX, tb.wallY, -0.18);

          const finial = new THREE.Mesh(new THREE.SphereGeometry(0.058, 16, 16), rodMat);
          finial.position.set(0, 0, 0.02);
          finial.castShadow = true;
          rosette.add(finial);

          const collar = new THREE.Mesh(
            new THREE.CylinderGeometry(0.072, 0.072, 0.032, 18),
            rodMat
          );
          collar.rotation.x = Math.PI / 2;
          collar.position.set(0, 0, -0.02);
          rosette.add(collar);

          const wallStem = new THREE.Mesh(
            new THREE.CylinderGeometry(0.022, 0.022, 0.24, 12),
            rodMat
          );
          wallStem.rotation.x = Math.PI / 2;
          wallStem.position.set(0, 0, -0.14);
          rosette.add(wallStem);

          hardwareGroup.add(rosette);

          const strapPiece = currentSet.pieces.find((p) => p.id === `italian-tieback-${tb.side}`);
          if (strapPiece) {
            const anchorIdx = 1 * strapPiece.cols + 0;
            ringBindings.push({
              piece: strapPiece,
              nodeIdx: anchorIdx,
              mesh: rosette,
              yOff: -0.015,
              zOff: 0.0,
            });
          }
        }

        // Empire center jabot cuff
        for (const cuff of hw.jabotCuffs) {
          const cuffGeo = new THREE.BoxGeometry(cuff.width, cuff.height, 0.12);
          const cuffMesh = new THREE.Mesh(cuffGeo, clothAccentMat);
          cuffMesh.position.set(cuff.x, STAGE_ROD_Y - 0.04, 0.30);
          cuffMesh.castShadow = true;
          hardwareGroup.add(cuffMesh);
        }
      }

      function rebuildSceneMeshes() {
        // Dispose old cloth geometries
        for (const m of clothMeshes) {
          clothGroup.remove(m);
          m.geometry.dispose();
        }
        clothMeshes = [];

        currentSet = buildCurtainPreset(stateRef.current);

        // Sort pieces by zOrder
        const sorted = [...currentSet.pieces].sort((a, b) => a.zOrder - b.zOrder);
        for (const piece of sorted) {
          const mesh = new THREE.Mesh(piece.geometry, clothMaterial);
          mesh.castShadow = !isSoftwareGl;
          mesh.receiveShadow = false;
          mesh.customDepthMaterial = depthMaterial;
          mesh.frustumCulled = false;
          mesh.userData.piece = piece;
          clothGroup.add(mesh);
          clothMeshes.push(mesh);
        }

        rebuildHardware(currentSet.hardware);
        activeRodMode = stateRef.current.rodMode;

        // Rebuild pin marker instanced mesh capacity
        if (pinInstanced) {
          pinMarkerGroup.remove(pinInstanced);
          pinInstanced.dispose();
        }
        pinInstanced = new THREE.InstancedMesh(pinGeo, pinMat, Math.max(1, currentSet.totalNodes));
        pinInstanced.frustumCulled = false;
        pinInstanced.visible = false;
        pinMarkerGroup.add(pinInstanced);

        callbacksRef.current.onStatsUpdate(60, currentSet.totalNodes, 0);
      }

      function syncBackdropAndUniforms() {
        const s = stateRef.current;
        const matDef = MATERIALS.find((m) => m.id === s.materialId) || MATERIALS[0];

        clothMaterial.uniforms.uColor.value.set(s.color);
        clothMaterial.uniforms.uOpacity.value = s.opacity;
        clothMaterial.uniforms.uSheen.value = s.sheen;
        clothMaterial.uniforms.uFuzz.value = matDef.fuzz;
        clothMaterial.uniforms.uRoughness.value = matDef.roughness;
        clothMaterial.uniforms.uTranslucency.value = matDef.translucency;
        clothMaterial.uniforms.uPattern.value = patternToInt(s.pattern);

        // Update tieback / waist band accent color if present
        hardwareGroup.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
            if (mat && mat.roughness === 0.65 && mat.metalness === 0.05) {
              mat.color.set(s.color);
            }
          }
        });

        if (activeRodMode !== s.rodMode) {
          rebuildHardware(currentSet.hardware);
          activeRodMode = s.rodMode;
        }

        if (activeBgMode !== s.bgMode) {
          activeBgMode = s.bgMode;
          if (s.bgMode === 'plaster') {
            scene.background = new THREE.Color('#e6dfd4');
            (scene.fog as THREE.Fog).color.set('#e6dfd4');
            wallMat.color.set('#ffffff');
            wallMat.map = plasterTex;
            wallMat.needsUpdate = true;
            windowGroup.visible = false;
            clothMaterial.uniforms.uBacklightStrength.value = 0.0;
            clothMaterial.uniforms.uAmbientColor.value.set('#efeae2');
          } else if (s.bgMode === 'window') {
            scene.background = new THREE.Color('#dfd9ce');
            (scene.fog as THREE.Fog).color.set('#dfd9ce');
            wallMat.color.set('#e7e0d4');
            wallMat.map = plasterTex;
            wallMat.needsUpdate = true;
            windowGroup.visible = true;
            clothMaterial.uniforms.uBacklightStrength.value = 0.68;
            clothMaterial.uniforms.uAmbientColor.value.set('#eef3f8');
          } else {
            scene.background = new THREE.Color('#13161d');
            (scene.fog as THREE.Fog).color.set('#13161d');
            wallMat.map = null;
            wallMat.color.set('#1c202a');
            wallMat.needsUpdate = true;
            windowGroup.visible = false;
            clothMaterial.uniforms.uBacklightStrength.value = 0.08;
            clothMaterial.uniforms.uAmbientColor.value.set('#8f99ad');
          }
        }
      }

      // Pointer Raycasting & Cloth Interaction
      const raycaster = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
      const planeHit = new THREE.Vector3();
      const prevWorldPtr = new THREE.Vector3();
      const curWorldPtr = new THREE.Vector3();

      const dragState: PointerDragState = {
        active: false,
        piece: null,
        indices: [],
        weights: [],
        offsetX: [],
        offsetY: [],
        offsetZ: [],
        targetX: 0,
        targetY: 0,
        targetZ: 0,
      };

      const pinDrag = {
        active: false,
        piece: null as ClothPiece | null,
        index: -1,
        justCreated: false,
        moved: false,
        startClientX: 0,
        startClientY: 0,
      };
      let hoveredPin: { piece: ClothPiece; index: number } | null = null;
      const tmpPinVec = new THREE.Vector3();

      let pointerHoverStrength = 0;

      function updateNdc(e: PointerEvent) {
        const rect = renderer.domElement.getBoundingClientRect();
        ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      }

      function findNearestPinnedToRay(maxDist = 0.24): { piece: ClothPiece; index: number } | null {
        let bestPiece: ClothPiece | null = null;
        let bestIndex = -1;
        let bestD2 = maxDist * maxDist;
        for (const p of currentSet.pieces) {
          for (let i = 0; i < p.count; i++) {
            if (!p.pinned[i]) continue;
            tmpPinVec.set(p.px[i], p.py[i], p.pz[i] + 0.02);
            const d2 = raycaster.ray.distanceSqToPoint(tmpPinVec);
            if (d2 < bestD2) {
              bestD2 = d2;
              bestPiece = p;
              bestIndex = i;
            }
          }
        }
        return bestPiece && bestIndex >= 0 ? { piece: bestPiece, index: bestIndex } : null;
      }

      function onPointerDown(e: PointerEvent) {
        if (orbitModeRef.current || e.button !== 0) return;
        updateNdc(e);
        raycaster.setFromCamera(ndc, camera);

        const tool = stateRef.current.tool;

        if (tool === 'pin') {
          // First check if user clicked an existing pinned point so they can move or unpin it
          const pinHit = findNearestPinnedToRay(0.24);
          if (pinHit) {
            const { piece, index } = pinHit;
            tmpPinVec.set(piece.px[index], piece.py[index], piece.pz[index]);
            dragPlane.setFromNormalAndCoplanarPoint(
              camera.getWorldDirection(new THREE.Vector3()).negate(),
              tmpPinVec
            );
            renderer.domElement.setPointerCapture(e.pointerId);
            pinDrag.active = true;
            pinDrag.piece = piece;
            pinDrag.index = index;
            pinDrag.justCreated = false;
            pinDrag.moved = false;
            pinDrag.startClientX = e.clientX;
            pinDrag.startClientY = e.clientY;
            hoveredPin = { piece, index };
            return;
          }

          // Otherwise raycast cloth to create a new pin (and allow immediate dragging)
          const hits = raycaster.intersectObjects(clothMeshes, false);
          if (hits.length === 0) return;
          const hit = hits[0];
          const hitPiece = hit.object.userData.piece as ClothPiece | undefined;
          if (!hitPiece) return;

          let bestIdx = -1;
          let bestD2 = 0.36 * 0.36;
          for (let i = 0; i < hitPiece.count; i++) {
            const dx = hitPiece.px[i] - hit.point.x;
            const dy = hitPiece.py[i] - hit.point.y;
            const dz = hitPiece.pz[i] - hit.point.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < bestD2) {
              bestD2 = d2;
              bestIdx = i;
            }
          }
          if (bestIdx >= 0) {
            hitPiece.pinned[bestIdx] = 1;
            hitPiece.pinBaseX[bestIdx] = hitPiece.pinTargetX[bestIdx] = hitPiece.px[bestIdx];
            hitPiece.pinBaseY[bestIdx] = hitPiece.pinTargetY[bestIdx] = hitPiece.py[bestIdx];
            hitPiece.pinBaseZ[bestIdx] = hitPiece.pinTargetZ[bestIdx] = hitPiece.pz[bestIdx];

            dragPlane.setFromNormalAndCoplanarPoint(
              camera.getWorldDirection(new THREE.Vector3()).negate(),
              hit.point
            );
            renderer.domElement.setPointerCapture(e.pointerId);
            pinDrag.active = true;
            pinDrag.piece = hitPiece;
            pinDrag.index = bestIdx;
            pinDrag.justCreated = true;
            pinDrag.moved = false;
            pinDrag.startClientX = e.clientX;
            pinDrag.startClientY = e.clientY;
            hoveredPin = { piece: hitPiece, index: bestIdx };
          }
          return;
        }

        const hits = raycaster.intersectObjects(clothMeshes, false);
        if (hits.length === 0) return;

        const hit = hits[0];
        const hitPiece = hit.object.userData.piece as ClothPiece | undefined;
        if (!hitPiece) return;

        renderer.domElement.setPointerCapture(e.pointerId);
        dragPlane.setFromNormalAndCoplanarPoint(
          camera.getWorldDirection(new THREE.Vector3()).negate(),
          hit.point
        );
        curWorldPtr.copy(hit.point);
        prevWorldPtr.copy(hit.point);
        clothMaterial.uniforms.uPointerWorld.value.copy(hit.point);
        pointerHoverStrength = 1.0;

        if (tool === 'grab') {
          const radius = 1.05;
          const indices: number[] = [];
          const weights: number[] = [];
          const offsetX: number[] = [];
          const offsetY: number[] = [];
          const offsetZ: number[] = [];
          for (let i = 0; i < hitPiece.count; i++) {
            if (hitPiece.pinned[i]) continue;
            const dx = hitPiece.px[i] - hit.point.x;
            const dy = hitPiece.py[i] - hit.point.y;
            const dz = hitPiece.pz[i] - hit.point.z;
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (d < radius) {
              indices.push(i);
              weights.push(Math.pow(1 - d / radius, 1.4));
              offsetX.push(dx);
              offsetY.push(dy);
              offsetZ.push(dz);
            }
          }
          if (indices.length > 0) {
            dragState.active = true;
            dragState.piece = hitPiece;
            dragState.indices = indices;
            dragState.weights = weights;
            dragState.offsetX = offsetX;
            dragState.offsetY = offsetY;
            dragState.offsetZ = offsetZ;
            dragState.targetX = hit.point.x;
            dragState.targetY = hit.point.y;
            dragState.targetZ = hit.point.z;
          }
        }
      }

      let lastHoverCheck = 0;
      function onPointerMove(e: PointerEvent) {
        if (orbitModeRef.current) return;
        updateNdc(e);

        if (pinDrag.active && pinDrag.piece) {
          const distPx = Math.hypot(e.clientX - pinDrag.startClientX, e.clientY - pinDrag.startClientY);
          if (distPx > 4) pinDrag.moved = true;
          if (pinDrag.moved) {
            raycaster.setFromCamera(ndc, camera);
            if (raycaster.ray.intersectPlane(dragPlane, planeHit)) {
              const p = pinDrag.piece;
              const idx = pinDrag.index;
              const nx = Math.max(-5.5, Math.min(5.5, planeHit.x));
              const ny = Math.max(-3.8, Math.min(3.1, planeHit.y));
              const nz = Math.max(-0.40, Math.min(1.45, planeHit.z));
              const col = idx % p.cols;
              if (p.isTieback && (col === 0 || col === p.cols - 1)) {
                const dx = nx - p.px[idx];
                const dy = ny - p.py[idx];
                const dz = nz - p.pz[idx];
                for (let r = 0; r < p.rows; r++) {
                  for (const c of [0, p.cols - 1]) {
                    const i2 = r * p.cols + c;
                    if (!p.pinned[i2]) continue;
                    p.pinBaseX[i2] = p.pinTargetX[i2] = p.px[i2] = p.ox[i2] = p.px[i2] + dx;
                    p.pinBaseY[i2] = p.pinTargetY[i2] = p.py[i2] = p.oy[i2] = p.py[i2] + dy;
                    p.pinBaseZ[i2] = p.pinTargetZ[i2] = p.pz[i2] = p.oz[i2] = p.pz[i2] + dz;
                  }
                }
              } else {
                p.pinBaseX[idx] = p.pinTargetX[idx] = p.px[idx] = p.ox[idx] = nx;
                p.pinBaseY[idx] = p.pinTargetY[idx] = p.py[idx] = p.oy[idx] = ny;
                p.pinBaseZ[idx] = p.pinTargetZ[idx] = p.pz[idx] = p.oz[idx] = nz;
              }
              clothMaterial.uniforms.uPointerWorld.value.set(nx, ny, nz);
              pointerHoverStrength = 0.85;
            }
          }
          return;
        }

        if (dragState.active) {
          raycaster.setFromCamera(ndc, camera);
          if (raycaster.ray.intersectPlane(dragPlane, planeHit)) {
            dragState.targetX = Math.max(-5.5, Math.min(5.5, planeHit.x));
            dragState.targetY = Math.max(-3.8, Math.min(2.8, planeHit.y));
            dragState.targetZ = Math.max(-0.32, Math.min(1.35, planeHit.z));
            clothMaterial.uniforms.uPointerWorld.value.copy(planeHit);
            pointerHoverStrength = 1.0;
          }
          return;
        }

        const now = performance.now();
        if (now - lastHoverCheck < 28) return;
        lastHoverCheck = now;

        raycaster.setFromCamera(ndc, camera);

        if (stateRef.current.tool === 'pin') {
          hoveredPin = findNearestPinnedToRay(0.24);
          renderer.domElement.style.cursor = hoveredPin ? 'move' : 'crosshair';
        } else {
          hoveredPin = null;
          renderer.domElement.style.cursor =
            stateRef.current.tool === 'brush' ? 'ew-resize' : 'grab';
        }

        const hits = raycaster.intersectObjects(clothMeshes, false);
        if (hits.length > 0) {
          const pt = hits[0].point;
          clothMaterial.uniforms.uPointerWorld.value.copy(pt);
          pointerHoverStrength = 0.7;

          if (stateRef.current.tool === 'brush') {
            const vx = Math.max(-0.14, Math.min(0.14, pt.x - prevWorldPtr.x));
            const vy = Math.max(-0.14, Math.min(0.14, pt.y - prevWorldPtr.y));
            const vz = Math.max(-0.14, Math.min(0.14, pt.z - prevWorldPtr.z));
            const speed = Math.hypot(vx, vy, vz);
            if (speed > 0.004) {
              const r = 0.9;
              for (const p of currentSet.pieces) {
                for (let i = 0; i < p.count; i++) {
                  if (p.pinned[i]) continue;
                  const dx = p.px[i] - pt.x;
                  const dy = p.py[i] - pt.y;
                  const dz = p.pz[i] - pt.z;
                  const d2 = dx * dx + dy * dy + dz * dz;
                  if (d2 < r * r) {
                    const falloff = 1 - Math.sqrt(d2) / r;
                    p.ox[i] -= vx * falloff * 0.28;
                    p.oy[i] -= vy * falloff * 0.28;
                    p.oz[i] -= (vz + speed * 0.18) * falloff * 0.28;
                  }
                }
              }
            }
          }
          prevWorldPtr.copy(pt);
        }
      }

      function onPointerUp() {
        if (pinDrag.active && pinDrag.piece) {
          const p = pinDrag.piece;
          const idx = pinDrag.index;
          if (!pinDrag.moved && !pinDrag.justCreated) {
            p.pinned[idx] = 0;
            hoveredPin = null;
            callbacksRef.current.onPinToggleMessage('Точку кріплення знято');
          } else if (pinDrag.moved) {
            callbacksRef.current.onPinToggleMessage('Точку кріплення переміщено');
          } else if (pinDrag.justCreated) {
            callbacksRef.current.onPinToggleMessage('Вузол закріплено — тягніть, щоб перемістити');
          }
          pinDrag.active = false;
          pinDrag.piece = null;
          pinDrag.index = -1;
        }

        dragState.active = false;
        dragState.piece = null;
        dragState.indices = [];
        dragState.weights = [];
        dragState.offsetX = [];
        dragState.offsetY = [];
        dragState.offsetZ = [];
      }

      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointermove', onPointerMove);
      renderer.domElement.addEventListener('pointerup', onPointerUp);
      renderer.domElement.addEventListener('pointercancel', onPointerUp);

      // Resize observer
      function handleResize() {
        if (!container) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
      const ro = new ResizeObserver(handleResize);
      ro.observe(container);
      handleResize();

      // Build initial curtain & pre-warm shaders
      rebuildSceneMeshes();
      syncBackdropAndUniforms();
      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      engineRef.current = {
        rebuild: () => {
          rebuildSceneMeshes();
        },
        updateOpenness: () => {
          updateCurtainOpenness(currentSet.pieces, stateRef.current);
        },
        resetCamera: () => {
          camera.position.copy(DEFAULT_CAM_POS);
          controls.target.copy(DEFAULT_CAM_TARGET);
          controls.update();
        },
        exportPng: () => {
          renderer.render(scene, camera);
          const link = document.createElement('a');
          link.download = `curtain-${stateRef.current.styleId}.png`;
          link.href = renderer.domElement.toDataURL('image/png');
          link.click();
        },
      };

      // Animation Loop with Software-WebGL afterDraw pacing
      let frameId = 0;
      let disposed = false;
      let lastTime = performance.now();
      let simTime = 0;
      let fpsFrames = 0;
      let fpsLast = performance.now();
      const dummyMat = new THREE.Matrix4();

      function afterDraw(cb: () => void) {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const status = sync && gl.getSyncParameter ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync && gl.deleteSync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      function tick() {
        if (disposed) return;
        const now = performance.now();
        const rawDt = (now - lastTime) / 1000;
        lastTime = now;
        const dt = Math.min(0.022, Math.max(0.004, rawDt));

        const s = stateRef.current;
        controls.enabled = orbitModeRef.current;
        if (orbitModeRef.current) {
          controls.update();
        }

        syncBackdropAndUniforms();

        // Decay hover shader halo
        pointerHoverStrength *= 0.9;
        clothMaterial.uniforms.uPointerActive.value = pointerHoverStrength;
        clothMaterial.uniforms.uTime.value = simTime;

        let stepMs = 0;
        if (!s.paused) {
          simTime += dt;
          if (s.gustTimer > 0) {
            s.gustTimer = Math.max(0, s.gustTimer - dt);
          }
          const gust =
            s.gustTimer > 0
              ? Math.sin((s.gustTimer / 1.4) * Math.PI) * s.gustStrength
              : 0;

          const t0 = performance.now();
          stepClothSimulation(
            currentSet.pieces,
            dt,
            {
              gravity: s.gravity,
              wind: s.wind,
              gust,
              stiffness: s.stiffness,
              iterations: s.iterations,
              damping: s.damping,
              clothCollision: s.clothCollision,
              collisionThickness: s.collisionThickness / 100,
              time: simTime,
            },
            dragState
          );
          stepMs = performance.now() - t0;

          // Keep Roller bottom bar & barrel rotation aligned to openness
          if (bottomBarMesh && currentSet.pieces.length > 0) {
            const p = currentSet.pieces[0];
            const bottomMidIdx = (p.rows - 1) * p.cols + Math.floor(p.cols / 2);
            bottomBarMesh.position.set(
              0,
              p.py[bottomMidIdx],
              p.pz[bottomMidIdx]
            );
          }
          if (rollerBarrelMesh) {
            rollerBarrelMesh.rotation.x = s.openRatio * Math.PI * 5.0;
          }

          // Animate sliding rings / track gliders with their bound top attachment nodes
          for (let k = 0; k < ringBindings.length; k++) {
            const rb = ringBindings[k];
            rb.mesh.position.set(
              rb.piece.px[rb.nodeIdx],
              rb.piece.py[rb.nodeIdx] + rb.yOff,
              rb.piece.pz[rb.nodeIdx] + rb.zOff
            );
          }
        }

        // Update Pin Mode visual gizmos & hovered pin highlight
        if (pinInstanced) {
          if (s.tool === 'pin') {
            let count = 0;
            for (const p of currentSet.pieces) {
              for (let i = 0; i < p.count; i++) {
                if (p.pinned[i]) {
                  dummyMat.makeTranslation(p.px[i], p.py[i], p.pz[i] + 0.02);
                  pinInstanced.setMatrixAt(count++, dummyMat);
                }
              }
            }
            pinInstanced.count = count;
            pinInstanced.instanceMatrix.needsUpdate = true;
            pinInstanced.visible = count > 0;

            if (hoveredPin && hoveredPin.piece.pinned[hoveredPin.index]) {
              const hp = hoveredPin.piece;
              const hi = hoveredPin.index;
              pinHighlightMesh.position.set(hp.px[hi], hp.py[hi], hp.pz[hi] + 0.025);
              pinHighlightMesh.visible = true;
            } else {
              pinHighlightMesh.visible = false;
            }
          } else {
            pinInstanced.visible = false;
            pinHighlightMesh.visible = false;
          }
        }

        renderer.render(scene, camera);

        fpsFrames++;
        if (now - fpsLast >= 500) {
          const fps = Math.round((fpsFrames * 1000) / (now - fpsLast));
          callbacksRef.current.onStatsUpdate(fps, currentSet.totalNodes, stepMs);
          fpsFrames = 0;
          fpsLast = now;
        }

        if (isSoftwareGl) {
          afterDraw(tick);
        } else {
          frameId = requestAnimationFrame(tick);
        }
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        ro.disconnect();
        controls.dispose();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('pointercancel', onPointerUp);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

        disposeGroupChildren(hardwareGroup);
        for (const m of clothMeshes) {
          m.geometry.dispose();
        }
        clothMaterial.dispose();
        depthMaterial.dispose();
        plasterTex.dispose();
        wallMat.dispose();
        wallMesh.geometry.dispose();
        skyMat.dispose();
        skyPlane.geometry.dispose();
        frameMat.dispose();
        frameBars.forEach((g) => g.dispose());
        pinGeo.dispose();
        pinMat.dispose();
        pinHighlightGeo.dispose();
        pinHighlightMat.dispose();
        envTex.dispose();
        renderer.dispose();

        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      };
    }, [stateRef]);

    return (
      <div className="relative w-full h-full">
        <div
          ref={mountRef}
          className="w-full h-full"
          style={{
            cursor: orbitMode
              ? 'grab'
              : stateRef.current.tool === 'pin'
                ? 'crosshair'
                : stateRef.current.tool === 'brush'
                  ? 'ew-resize'
                  : 'grab',
          }}
        />
        {contextLost && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#14171f]/95 text-stone-200 p-6 text-center">
            <p className="text-base font-semibold">Відновлення графічного контексту WebGL...</p>
            <p className="text-xs text-stone-400 mt-1">Якщо зображення не з&apos;являється, оновіть сторінку.</p>
          </div>
        )}
      </div>
    );
  }
);

CurtainViewport.displayName = 'CurtainViewport';
