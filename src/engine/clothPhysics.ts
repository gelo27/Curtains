import * as THREE from 'three';

export type PieceKind = 'mesh' | 'threads' | 'slats' | 'rigid_panel';
export type SlideSide = 'none' | 'left' | 'right' | 'center' | 'roller' | 'slat_left' | 'slat_right' | 'panel';

export interface TiebackDesc {
  row: number;
  side: 'left' | 'right';
  targetX: number;
  targetY: number;
  targetZ: number;
}

export interface CrossLink {
  otherPiece: ClothPiece;
  selfIdx: number;
  otherIdx: number;
  restLen: number;
  stiff: number;
  selfShare: number;
  maxOnly: boolean;
}

export interface TieCollar {
  tieRow: number;
  side: 'left' | 'right';
  strapPiece: ClothPiece;
  frontCol: number;
  innerCol: number;
  backCol: number;
}

export interface ClothPiece {
  id: string;
  cols: number;
  rows: number;
  count: number;
  kind: PieceKind;
  zOrder: number;
  slideSide: SlideSide;
  panelIndex: number;
  panelCount: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  zBase: number;
  fullness: number;
  pleats: number;
  colorOverride: string | null;
  isTieback: boolean;
  tieWaistRow: number;

  // 3D Verlet particle state (SoA Float32Arrays)
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  ox: Float32Array;
  oy: Float32Array;
  oz: Float32Array;

  pinned: Uint8Array;
  pinBaseX: Float32Array;
  pinTargetX: Float32Array;
  pinBaseY: Float32Array;
  pinTargetY: Float32Array;
  pinBaseZ: Float32Array;
  pinTargetZ: Float32Array;

  uCoord: Float32Array;
  vCoord: Float32Array;
  restX: Float32Array;
  restY: Float32Array;
  restZ: Float32Array;
  shapeSpring: Float32Array;

  // Constraints
  cCount: number;
  cA: Int32Array;
  cB: Int32Array;
  cLen: Float32Array;
  cStiff: Float32Array;
  cMaxOnly: Uint8Array;
  crossLinks: CrossLink[];
  tieCollar: TieCollar | null;

  // GPU geometry buffers (updated in-place, zero GC)
  positions: Float32Array;
  normals: Float32Array;
  foldAO: Float32Array;
  strandShade: Float32Array;
  geometry: THREE.BufferGeometry;

  tiebacks: TiebackDesc[];
  hasBottomBar: boolean;
}

export interface PhysicsParams {
  gravity: number;
  wind: number;
  gust: number;
  stiffness: number;
  iterations: number;
  damping: number;
  clothCollision: boolean;
  collisionThickness: number;
  time: number;
}

export interface PointerDragState {
  active: boolean;
  piece: ClothPiece | null;
  indices: number[];
  weights: number[];
  offsetX: number[];
  offsetY: number[];
  offsetZ: number[];
  targetX: number;
  targetY: number;
  targetZ: number;
}

const WALL_Z = -0.44;
const MAX_SUBSTEP_VEL = 0.11;

const HASH_SIZE = 4096;
const HASH_MASK = HASH_SIZE - 1;
const MAX_COLLISION_NODES = 8192;
const hashHead = new Int32Array(HASH_SIZE);
const hashNext = new Int32Array(MAX_COLLISION_NODES);
const colPieceIdx = new Int32Array(MAX_COLLISION_NODES);
const colLocalIdx = new Int32Array(MAX_COLLISION_NODES);

export function createClothBufferGeometry(
  cols: number,
  rows: number,
  kind: PieceKind,
  uCoord: Float32Array,
  vCoord: Float32Array,
  positions: Float32Array,
  normals: Float32Array,
  foldAO: Float32Array,
  strandShade: Float32Array
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const count = cols * rows;

  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    uvs[i * 2] = uCoord[i];
    uvs[i * 2 + 1] = 1.0 - vCoord[i];
  }

  const indices: number[] = [];
  if (kind === 'threads' || kind === 'slats') {
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c += 2) {
        const i0 = r * cols + c;
        const i1 = i0 + 1;
        const i2 = (r + 1) * cols + c;
        const i3 = i2 + 1;
        indices.push(i0, i2, i1);
        indices.push(i1, i2, i3);
      }
    }
  } else {
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const i0 = r * cols + c;
        const i1 = i0 + 1;
        const i2 = (r + 1) * cols + c;
        const i3 = i2 + 1;
        indices.push(i0, i2, i1);
        indices.push(i1, i2, i3);
      }
    }
  }

  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const normAttr = new THREE.BufferAttribute(normals, 3);
  normAttr.setUsage(THREE.DynamicDrawUsage);
  const aoAttr = new THREE.BufferAttribute(foldAO, 1);
  aoAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('position', posAttr);
  geo.setAttribute('normal', normAttr);
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aFoldAO', aoAttr);
  geo.setAttribute('aStrandShade', new THREE.BufferAttribute(strandShade, 1));
  geo.setIndex(indices);

  return geo;
}

export function computeSmoothNormalsAndAO(piece: ClothPiece): void {
  const { cols, rows, count, kind, px, py, pz, zBase, positions, normals, foldAO } = piece;

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    positions[i3] = px[i];
    positions[i3 + 1] = py[i];
    positions[i3 + 2] = pz[i];
    normals[i3] = 0;
    normals[i3 + 1] = 0;
    normals[i3 + 2] = 0;
  }

  const colStep = kind === 'threads' || kind === 'slats' ? 2 : 1;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c += colStep) {
      const i0 = r * cols + c;
      const i1 = i0 + 1;
      const i2 = (r + 1) * cols + c;
      const i3 = i2 + 1;

      {
        const ax = px[i2] - px[i0];
        const ay = py[i2] - py[i0];
        const az = pz[i2] - pz[i0];
        const bx = px[i1] - px[i0];
        const by = py[i1] - py[i0];
        const bz = pz[i1] - pz[i0];
        const nx = ay * bz - az * by;
        const ny = az * bx - ax * bz;
        const nz = ax * by - ay * bx;

        normals[i0 * 3] += nx; normals[i0 * 3 + 1] += ny; normals[i0 * 3 + 2] += nz;
        normals[i2 * 3] += nx; normals[i2 * 3 + 1] += ny; normals[i2 * 3 + 2] += nz;
        normals[i1 * 3] += nx; normals[i1 * 3 + 1] += ny; normals[i1 * 3 + 2] += nz;
      }

      {
        const ax = px[i2] - px[i1];
        const ay = py[i2] - py[i1];
        const az = pz[i2] - pz[i1];
        const bx = px[i3] - px[i1];
        const by = py[i3] - py[i1];
        const bz = pz[i3] - pz[i1];
        const nx = ay * bz - az * by;
        const ny = az * bx - ax * bz;
        const nz = ax * by - ay * bx;

        normals[i1 * 3] += nx; normals[i1 * 3 + 1] += ny; normals[i1 * 3 + 2] += nz;
        normals[i2 * 3] += nx; normals[i2 * 3 + 1] += ny; normals[i2 * 3 + 2] += nz;
        normals[i3 * 3] += nx; normals[i3 * 3 + 1] += ny; normals[i3 * 3 + 2] += nz;
      }
    }
  }

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    let nx = normals[i3];
    let ny = normals[i3 + 1];
    let nz = normals[i3 + 2];
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 1e-6) {
      const inv = 1.0 / len;
      nx *= inv;
      ny *= inv;
      nz *= inv;
    } else {
      nx = 0;
      ny = 0;
      nz = 1;
    }
    normals[i3] = nx;
    normals[i3 + 1] = ny;
    normals[i3 + 2] = nz;

    if (kind === 'rigid_panel') {
      foldAO[i] = 0.96;
    } else if (kind === 'slats') {
      foldAO[i] = (i % 2) === 1 ? 0.80 : 1.0;
    } else if (kind === 'threads') {
      const dz = Math.max(-0.2, Math.min(0.2, pz[i] - zBase));
      foldAO[i] = 0.86 + dz * 0.6;
    } else {
      const zRel = pz[i] - zBase;
      const depthAO = 0.72 + Math.max(-0.36, Math.min(0.28, zRel * 1.45));
      const facingAO = 0.82 + 0.18 * Math.abs(nz);
      foldAO[i] = Math.max(0.32, Math.min(1.0, depthAO * facingAO));
    }
  }

  (piece.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  (piece.geometry.attributes.normal as THREE.BufferAttribute).needsUpdate = true;
  (piece.geometry.attributes.aFoldAO as THREE.BufferAttribute).needsUpdate = true;
}

function hashCell(ix: number, iy: number, iz: number): number {
  const h = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791);
  return h & HASH_MASK;
}

function resolveClothCollisions(pieces: ClothPiece[], minDist: number): void {
  const cellSize = Math.max(0.06, minDist * 1.15);
  const invCell = 1.0 / cellSize;
  const minDistSq = minDist * minDist;

  hashHead.fill(-1);

  let totalG = 0;
  for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
    const p = pieces[pIdx];
    const { count, px, py, pz } = p;
    for (let i = 0; i < count; i++) {
      if (totalG >= MAX_COLLISION_NODES) break;
      const ix = Math.floor(px[i] * invCell);
      const iy = Math.floor(py[i] * invCell);
      const iz = Math.floor(pz[i] * invCell);
      const h = hashCell(ix, iy, iz);
      colPieceIdx[totalG] = pIdx;
      colLocalIdx[totalG] = i;
      hashNext[totalG] = hashHead[h];
      hashHead[h] = totalG;
      totalG++;
    }
  }

  for (let gA = 0; gA < totalG; gA++) {
    const pIdxA = colPieceIdx[gA];
    const iA = colLocalIdx[gA];
    const pA = pieces[pIdxA];
    const ax = pA.px[iA];
    const ay = pA.py[iA];
    const az = pA.pz[iA];
    const pinA = pA.pinned[iA];

    const rA = Math.floor(iA / pA.cols);
    const cA = iA % pA.cols;

    const cix = Math.floor(ax * invCell);
    const ciy = Math.floor(ay * invCell);
    const ciz = Math.floor(az * invCell);

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        for (let oz = -1; oz <= 1; oz++) {
          let gB = hashHead[hashCell(cix + ox, ciy + oy, ciz + oz)];
          while (gB !== -1) {
            if (gB > gA) {
              const pIdxB = colPieceIdx[gB];
              const iB = colLocalIdx[gB];
              const pB = pieces[pIdxB];
              const pinB = pB.pinned[iB];

              if (!(pinA && pinB)) {
                let skip = false;
                if (pIdxA === pIdxB) {
                  const rB = Math.floor(iB / pB.cols);
                  const cB = iB % pB.cols;
                  if (pA.kind === 'threads' || pA.kind === 'slats') {
                    if (Math.floor(cA / 2) === Math.floor(cB / 2)) skip = true;
                  } else if (
                    pA.tieWaistRow >= 0 &&
                    (Math.abs(rA - pA.tieWaistRow) <= 3 || Math.abs(rB - pA.tieWaistRow) <= 3)
                  ) {
                    // Tightly gathered pleats inside a tieback waist must pack without self-exploding
                    skip = true;
                  } else if (
                    pA.isTieback &&
                    Math.min(cA, pA.cols - 1 - cA) <= 2 &&
                    Math.min(cB, pB.cols - 1 - cB) <= 2
                  ) {
                    // Both ends of a tieback strap converge at the same wall anchor
                    skip = true;
                  } else {
                    // Skip immediate 3-ring topological neighborhood so tight pleats don't fight themselves
                    if (Math.abs(rA - rB) <= 3 && Math.abs(cA - cB) <= 3) skip = true;
                  }
                }

                if (!skip) {
                  const bx = pB.px[iB];
                  const by = pB.py[iB];
                  const bz = pB.pz[iB];
                  const dx = bx - ax;
                  const dy = by - ay;
                  const dz = bz - az;
                  const d2 = dx * dx + dy * dy + dz * dz;

                  if (d2 < minDistSq) {
                    let nx: number, ny: number, nz: number, dist: number;
                    if (d2 < 1e-8) {
                      dist = 0.001;
                      nx = 0;
                      ny = 0;
                      nz = pB.zOrder >= pA.zOrder ? 1 : -1;
                    } else {
                      dist = Math.sqrt(d2);
                      const invD = 1.0 / dist;
                      nx = dx * invD;
                      ny = dy * invD;
                      nz = dz * invD;

                      if (
                        pIdxA !== pIdxB &&
                        !pA.isTieback &&
                        !pB.isTieback &&
                        pA.zOrder !== pB.zOrder &&
                        Math.abs(nz) < 0.45
                      ) {
                        const sign = pB.zOrder > pA.zOrder ? 1 : -1;
                        nz = nz * 0.5 + sign * 0.85;
                        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
                        nx /= nl; ny /= nl; nz /= nl;
                      }
                    }

                    // Gentle damped separation prevents collision buzz/jelly bounce
                    const overlap = (minDist - dist) * 0.34;
                    if (pinA) {
                      pB.px[iB] += nx * overlap;
                      pB.py[iB] += ny * overlap;
                      pB.pz[iB] += nz * overlap;
                    } else if (pinB) {
                      pA.px[iA] -= nx * overlap;
                      pA.py[iA] -= ny * overlap;
                      pA.pz[iA] -= nz * overlap;
                    } else {
                      const half = overlap * 0.5;
                      pA.px[iA] -= nx * half;
                      pA.py[iA] -= ny * half;
                      pA.pz[iA] -= nz * half;
                      pB.px[iB] += nx * half;
                      pB.py[iB] += ny * half;
                      pB.pz[iB] += nz * half;

                      // Contact friction damps relative velocity on touch
                      const vax = pA.px[iA] - pA.ox[iA];
                      const vay = pA.py[iA] - pA.oy[iA];
                      const vaz = pA.pz[iA] - pA.oz[iA];
                      const vbx = pB.px[iB] - pB.ox[iB];
                      const vby = pB.py[iB] - pB.oy[iB];
                      const vbz = pB.pz[iB] - pB.oz[iB];
                      pA.ox[iA] += (vax - vbx) * 0.18;
                      pA.oy[iA] += (vay - vby) * 0.18;
                      pA.oz[iA] += (vaz - vbz) * 0.18;
                      pB.ox[iB] += (vbx - vax) * 0.18;
                      pB.oy[iB] += (vby - vay) * 0.18;
                      pB.oz[iB] += (vbz - vaz) * 0.18;
                    }
                  }
                }
              }
            }
            gB = hashNext[gB];
          }
        }
      }
    }
  }
}

export function stepClothSimulation(
  pieces: ClothPiece[],
  dt: number,
  params: PhysicsParams,
  drag: PointerDragState
): void {
  // 3 substeps with edge strain-rate damping: kills jelly wobble while preserving weighty cloth flow
  const substeps = 3;
  const subDt = dt / substeps;
  const dt2 = subDt * subDt;
  const grav = -(params.gravity * 0.0145);
  const airDamp = Math.pow(Math.min(0.988, params.damping), 1 / substeps);
  const totalWind = params.wind * 4.5 + params.gust * 0.011;
  const iters = Math.max(3, Math.round(params.iterations * 0.75));
  const stiffScale = Math.max(0.55, params.stiffness);
  const t = params.time;

  for (let step = 0; step < substeps; step++) {
    for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
      const p = pieces[pIdx];
      const {
        count, kind, px, py, pz, ox, oy, oz,
        pinned, pinTargetX, pinTargetY, pinTargetZ,
        restX, restZ, shapeSpring, vCoord,
        cA, cB, cLen, cStiff, cMaxOnly, cCount, normals
      } = p;

      const isRigid = kind === 'rigid_panel' || kind === 'slats';

      for (let i = 0; i < count; i++) {
        if (pinned[i]) {
          px[i] += (pinTargetX[i] - px[i]) * 0.22;
          py[i] += (pinTargetY[i] - py[i]) * 0.22;
          pz[i] += (pinTargetZ[i] - pz[i]) * 0.22;
          ox[i] = px[i];
          oy[i] = py[i];
          oz[i] = pz[i];
          continue;
        }

        let vx = (px[i] - ox[i]) * airDamp;
        let vy = (py[i] - oy[i]) * airDamp;
        let vz = (pz[i] - oz[i]) * airDamp;

        const vMag2 = vx * vx + vy * vy + vz * vz;
        if (vMag2 > MAX_SUBSTEP_VEL * MAX_SUBSTEP_VEL) {
          const s = MAX_SUBSTEP_VEL / Math.sqrt(vMag2);
          vx *= s;
          vy *= s;
          vz *= s;
        }

        ox[i] = px[i];
        oy[i] = py[i];
        oz[i] = pz[i];

        let wx = 0;
        let wy = 0;
        let wz = 0;
        if (totalWind > 0.02) {
          const wave1 = Math.sin(t * 2.2 + px[i] * 1.1 + py[i] * 0.8);
          const wave2 = Math.cos(t * 3.5 + py[i] * 1.35 - px[i] * 0.65);
          const billow = (0.45 + 0.55 * wave1 + 0.25 * wave2) * totalWind;
          const nx = normals[i * 3];
          const nz = normals[i * 3 + 2];
          const windScale = isRigid ? 0.18 : p.isTieback ? 0.25 : 1.0;
          wx = billow * (0.58 + 0.25 * Math.abs(nx)) * windScale;
          wy = totalWind * 0.12 * wave2 * windScale;
          wz = (wave1 * 0.65 + wave2 * 0.35) * totalWind * (0.42 + 0.35 * Math.abs(nz)) * windScale;
        }

        // Only top heading pleats keep tailored shape-memory (NO jelly springs on the body!)
        const sp = shapeSpring[i];
        if (sp > 0.05 && vCoord[i] < 0.22 && !p.isTieback) {
          if (p.slideSide === 'none') {
            wx += (restX[i] - px[i]) * sp * 8.0;
          }
          wz += (restZ[i] - pz[i]) * sp * 10.0;
        }

        // Subtle hem weight pulls bottom edge straight like tailored lead tape
        const hemWeight = !p.isTieback && vCoord[i] > 0.88 ? 1.25 : p.isTieback ? 0.45 : 1.0;

        px[i] += vx + wx * dt2;
        py[i] += vy + (grav * hemWeight + wy) * dt2;
        pz[i] += vz + wz * dt2;

        if (pz[i] < WALL_Z) {
          pz[i] = WALL_Z;
        }
      }

      // Internal fiber/yarn friction (strain-rate damping along cloth edges):
      // eliminates high-frequency jelly wobble while keeping smooth pendulum swinging!
      if (!isRigid) {
        const edgeDamp = p.isTieback ? 0.075 : 0.045;
        const limit = Math.min(cCount, count * 3);
        for (let c = 0; c < limit; c++) {
          const a = cA[c];
          const b = cB[c];
          if (pinned[a] || pinned[b]) continue;
          const vax = px[a] - ox[a];
          const vay = py[a] - oy[a];
          const vaz = pz[a] - oz[a];
          const vbx = px[b] - ox[b];
          const vby = py[b] - oy[b];
          const vbz = pz[b] - oz[b];
          const dvx = (vbx - vax) * edgeDamp;
          const dvy = (vby - vay) * edgeDamp;
          const dvz = (vbz - vaz) * edgeDamp;
          ox[a] -= dvx;
          oy[a] -= dvy;
          oz[a] -= dvz;
          ox[b] += dvx;
          oy[b] += dvy;
          oz[b] += dvz;
        }
      }

      // Smooth offset-preserving pointer grab (damped, no rubber-band slingshot on release)
      if (drag.active && drag.piece === p) {
        const gIdx = drag.indices;
        const gW = drag.weights;
        const offX = drag.offsetX;
        const offY = drag.offsetY;
        const offZ = drag.offsetZ;

        for (let k = 0; k < gIdx.length; k++) {
          const idx = gIdx[k];
          if (pinned[idx]) continue;
          const w = gW[k];
          const tx = drag.targetX + offX[k];
          const ty = drag.targetY + offY[k];
          const tz = Math.max(WALL_Z + 0.06, drag.targetZ + offZ[k] + 0.12 * w);

          const pull = 0.18 * w;
          const dx = Math.max(-0.14, Math.min(0.14, (tx - px[idx]) * pull));
          const dy = Math.max(-0.14, Math.min(0.14, (ty - py[idx]) * pull));
          const dz = Math.max(-0.14, Math.min(0.14, (tz - pz[idx]) * pull));

          px[idx] += dx;
          py[idx] += dy;
          pz[idx] += dz;
          // Damped velocity matching prevents elastic bounce-back when let go
          ox[idx] = px[idx] - dx * 0.25;
          oy[idx] = py[idx] - dy * 0.25;
          oz[idx] = pz[idx] - dz * 0.25;
        }
      }

      // Gauss-Seidel distance constraint relaxation
      for (let iter = 0; iter < iters; iter++) {
        for (let c = 0; c < cCount; c++) {
          const a = cA[c];
          const b = cB[c];
          const dx = px[b] - px[a];
          const dy = py[b] - py[a];
          const dz = pz[b] - pz[a];
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 1e-6) continue;
          if (cMaxOnly[c] && dist <= cLen[c]) continue;

          // Keep primary structural threads firm so fabric doesn't stretch like rubber
          const effectiveStiff = Math.min(1.0, cStiff[c] * (0.35 + 0.65 * stiffScale));
          const diff = ((dist - cLen[c]) / dist) * effectiveStiff;
          const pa = pinned[a];
          const pb = pinned[b];
          if (pa && pb) continue;

          if (pa) {
            px[b] -= dx * diff;
            py[b] -= dy * diff;
            pz[b] -= dz * diff;
          } else if (pb) {
            px[a] += dx * diff;
            py[a] += dy * diff;
            pz[a] += dz * diff;
          } else {
            const half = diff * 0.5;
            px[a] += dx * half;
            py[a] += dy * half;
            pz[a] += dz * half;
            px[b] -= dx * half;
            py[b] -= dy * half;
            pz[b] -= dz * half;
          }
        }

        // Cross-piece physical coupling (e.g. Verlet tieback straps holding curtain waist)
        const links = p.crossLinks;
        for (let l = 0; l < links.length; l++) {
          const cl = links[l];
          const o = cl.otherPiece;
          const a = cl.selfIdx;
          const b = cl.otherIdx;
          const dx = o.px[b] - px[a];
          const dy = o.py[b] - py[a];
          const dz = o.pz[b] - pz[a];
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 1e-6) continue;
          if (cl.maxOnly && dist <= cl.restLen) continue;

          const diff = ((dist - cl.restLen) / dist) * cl.stiff;
          const pa = pinned[a];
          const pb = o.pinned[b];
          if (pa && pb) continue;

          if (pa) {
            o.px[b] -= dx * diff;
            o.py[b] -= dy * diff;
            o.pz[b] -= dz * diff;
          } else if (pb) {
            px[a] += dx * diff;
            py[a] += dy * diff;
            pz[a] += dz * diff;
          } else {
            const sA = cl.selfShare;
            const sB = 1.0 - sA;
            px[a] += dx * diff * sA;
            py[a] += dy * diff * sA;
            pz[a] += dz * diff * sA;
            o.px[b] -= dx * diff * sB;
            o.py[b] -= dy * diff * sB;
            o.pz[b] -= dz * diff * sB;
          }
        }
      }

      // Tieback collar envelope: guarantees gathered folds remain neatly inside the Verlet strap
      if (p.tieCollar) {
        const tc = p.tieCollar;
        const sp = tc.strapPiece;
        const sRowMid = Math.floor(sp.rows / 2);
        const fIdx1 = 1 * sp.cols + tc.frontCol;
        const fIdx2 = sRowMid * sp.cols + tc.frontCol;
        const bIdx1 = 1 * sp.cols + tc.backCol;
        const bIdx2 = sRowMid * sp.cols + tc.backCol;
        const iIdx = sRowMid * sp.cols + tc.innerCol;

        const frontZ = (sp.pz[fIdx1] + sp.pz[fIdx2]) * 0.5;
        const backZ = (sp.pz[bIdx1] + sp.pz[bIdx2]) * 0.5;
        const innerX = sp.px[iIdx];

        const rMin = Math.max(1, tc.tieRow - 1);
        const rMax = Math.min(p.rows - 2, tc.tieRow + 1);
        const padZ = 0.032;
        const padX = 0.035;

        for (let r = rMin; r <= rMax; r++) {
          for (let c = 0; c < p.cols; c++) {
            const idx = r * p.cols + c;
            if (pinned[idx]) continue;

            if (pz[idx] > frontZ - padZ) {
              const push = pz[idx] - (frontZ - padZ);
              pz[idx] -= push * 0.72;
              if (!sp.pinned[fIdx1]) sp.pz[fIdx1] += push * 0.14;
              if (!sp.pinned[fIdx2]) sp.pz[fIdx2] += push * 0.14;
            }
            if (pz[idx] < backZ + padZ) {
              const push = (backZ + padZ) - pz[idx];
              pz[idx] += push * 0.72;
              if (!sp.pinned[bIdx1]) sp.pz[bIdx1] -= push * 0.14;
              if (!sp.pinned[bIdx2]) sp.pz[bIdx2] -= push * 0.14;
            }
            if (tc.side === 'left' && px[idx] > innerX - padX) {
              const push = px[idx] - (innerX - padX);
              px[idx] -= push * 0.72;
              if (!sp.pinned[iIdx]) sp.px[iIdx] += push * 0.18;
            } else if (tc.side === 'right' && px[idx] < innerX + padX) {
              const push = (innerX + padX) - px[idx];
              px[idx] += push * 0.72;
              if (!sp.pinned[iIdx]) sp.px[iIdx] -= push * 0.18;
            }
          }
        }
      }
    }

    if (params.clothCollision) {
      resolveClothCollisions(pieces, params.collisionThickness);
    }

    for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
      const p = pieces[pIdx];
      for (let i = 0; i < p.count; i++) {
        if (p.pz[i] < WALL_Z) p.pz[i] = WALL_Z;
      }
    }
  }

  for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
    computeSmoothNormalsAndAO(pieces[pIdx]);
  }
}
