import {
  ClothPiece,
  PieceKind,
  SlideSide,
  computeSmoothNormalsAndAO,
  createClothBufferGeometry,
} from './clothPhysics';
import { QualityLevel, SimState } from './types';

export const STAGE_ROD_Y = 2.15;

export interface HardwareSpec {
  rodType: 'rod' | 'cassette' | 'headrail' | 'minimal_track';
  rodWidth: number;
  rodY: number;
  showRings: boolean;
  ringCount: number;
  pullChainSide: 'none' | 'right';
  waistBand?: {
    y: number;
    width: number;
    z: number;
  };
  tiebacks: Array<{
    x: number;
    y: number;
    wallX: number;
    wallY: number;
    side: 'left' | 'right';
  }>;
  jabotCuffs: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
}

export interface BuiltCurtainSet {
  pieces: ClothPiece[];
  hardware: HardwareSpec;
  totalNodes: number;
}

interface PieceOptions {
  id: string;
  cols: number;
  rows: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  zBase?: number;
  fullness?: number;
  pleats?: number;
  pleatAmp?: number;
  pinTop?: boolean;
  pinRowIndex?: number;
  kind?: PieceKind;
  slideSide?: SlideSide;
  panelIndex?: number;
  panelCount?: number;
  zOrder?: number;
  heightFn?: (u: number) => number;
  topYFn?: (u: number) => number;
  zProfileFn?: (u: number, v: number) => number;
  xProfileFn?: (u: number, v: number) => number;
  shapeSpringFn?: (u: number, v: number) => number;
  scallopCols?: number;
  scallopDrop?: number;
  scallopStartV?: number;
  tieRow?: number;
  tieCenterX?: number;
  tieWidth?: number;
  hasBottomBar?: boolean;
  colorOverride?: string | null;
}

function createClothPiece(opts: PieceOptions): ClothPiece {
  const {
    id,
    cols,
    rows,
    x0,
    x1,
    y0,
    y1,
    zBase = 0,
    fullness = 1.6,
    pleats = 8,
    pleatAmp = 0.16,
    pinTop = true,
    pinRowIndex = 0,
    kind = 'mesh',
    slideSide = 'center',
    panelIndex = 0,
    panelCount = 1,
    zOrder = 0,
    heightFn,
    topYFn,
    zProfileFn,
    xProfileFn,
    shapeSpringFn,
    scallopCols = 0,
    scallopDrop = 0,
    scallopStartV = 0,
    tieRow = -1,
    tieCenterX = 0,
    tieWidth = 0.52,
    hasBottomBar = false,
    colorOverride = null,
  } = opts;

  const count = cols * rows;
  const px = new Float32Array(count);
  const py = new Float32Array(count);
  const pz = new Float32Array(count);
  const ox = new Float32Array(count);
  const oy = new Float32Array(count);
  const oz = new Float32Array(count);

  const pinned = new Uint8Array(count);
  const pinBaseX = new Float32Array(count);
  const pinTargetX = new Float32Array(count);
  const pinBaseY = new Float32Array(count);
  const pinTargetY = new Float32Array(count);
  const pinBaseZ = new Float32Array(count);
  const pinTargetZ = new Float32Array(count);

  const uCoord = new Float32Array(count);
  const vCoord = new Float32Array(count);
  const restX = new Float32Array(count);
  const restY = new Float32Array(count);
  const restZ = new Float32Array(count);
  const shapeSpring = new Float32Array(count);

  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const foldAO = new Float32Array(count);
  const strandShade = new Float32Array(count);
  strandShade.fill(1.0);

  const spanW = x1 - x0;
  const totalH = y0 - y1; // y0 > y1 (top to bottom)

  for (let r = 0; r < rows; r++) {
    const v = rows > 1 ? r / (rows - 1) : 0;
    for (let c = 0; c < cols; c++) {
      const u = cols > 1 ? c / (cols - 1) : 0;
      const idx = r * cols + c;
      uCoord[idx] = u;
      vCoord[idx] = v;

      let bx = x0 + u * spanW;
      const colH = heightFn ? heightFn(u) : totalH;
      const topOff = topYFn ? topYFn(u) : 0;
      const by = y0 + topOff - v * colH;
      let bz = zBase;

      if (kind === 'mesh') {
        if (zProfileFn) {
          bz = zBase + zProfileFn(u, v);
        } else if (fullness > 1.04) {
          const pleatPhase = u * pleats * Math.PI * 2;
          const zAmp = pleatAmp * Math.min(1.5, 0.55 + (fullness - 1.0) * 0.65);
          bz = zBase + Math.cos(pleatPhase) * zAmp * (0.78 + 0.22 * Math.sin(v * Math.PI));
          bx += Math.sin(pleatPhase) * Math.min(0.06, (fullness - 1.0) * 0.03) * (1 - v * 0.4);
        }
        if (xProfileFn) {
          bx += xProfileFn(u, v);
        }
      }

      px[idx] = bx;
      py[idx] = by;
      pz[idx] = bz;
      ox[idx] = bx;
      oy[idx] = by;
      oz[idx] = bz;

      restX[idx] = bx;
      restY[idx] = by;
      restZ[idx] = bz;
      shapeSpring[idx] = shapeSpringFn
        ? shapeSpringFn(u, v)
        : kind === 'mesh' && r <= 2 && fullness > 1.15
          ? (1 - r / 3) * 0.45
          : 0;

      pinBaseX[idx] = bx;
      pinTargetX[idx] = bx;
      pinBaseY[idx] = by;
      pinTargetY[idx] = by;
      pinBaseZ[idx] = bz;
      pinTargetZ[idx] = bz;

      if (pinTop && r === pinRowIndex) {
        pinned[idx] = 1;
      }
    }
  }

  // Build structural, shear, and skip-2 bending constraints
  const cA: number[] = [];
  const cB: number[] = [];
  const cLen: number[] = [];
  const cStiff: number[] = [];
  const cMaxOnlyArr: number[] = [];

  const addC = (a: number, b: number, scale = 1.0, stiff = 1.0, explicitLen = -1, maxOnly = false) => {
    const dx = px[b] - px[a];
    const dy = py[b] - py[a];
    const dz = pz[b] - pz[a];
    const d = explicitLen >= 0 ? explicitLen : Math.sqrt(dx * dx + dy * dy + dz * dz) * scale;
    cA.push(a);
    cB.push(b);
    cLen.push(Math.max(0.008, d));
    cStiff.push(stiff);
    cMaxOnlyArr.push(maxOnly ? 1 : 0);
  };

  if (kind === 'threads') {
    const numStrands = Math.floor(cols / 2);
    for (let s = 0; s < numStrands; s++) {
      const cL = s * 2;
      const cR = s * 2 + 1;
      const strandU = s / Math.max(1, numStrands - 1);
      const halfW = 0.013;
      // Subtle per-strand shade matching warm taupe reference
      const shade = 0.78 + 0.34 * ((Math.sin(s * 12.9898) * 43758.5453) % 1 + 1) * 0.5;
      const centerStrandX = x0 + strandU * spanW;
      const zJit = Math.sin(s * 2.3) * 0.04;

      for (let r = 0; r < rows; r++) {
        const iL = r * cols + cL;
        const iR = r * cols + cR;
        px[iL] = ox[iL] = centerStrandX - halfW;
        px[iR] = ox[iR] = centerStrandX + halfW;
        pz[iL] = oz[iL] = zBase + zJit;
        pz[iR] = oz[iR] = zBase + zJit;
        pinBaseX[iL] = pinTargetX[iL] = px[iL];
        pinBaseX[iR] = pinTargetX[iR] = px[iR];
        pinBaseZ[iL] = pinTargetZ[iL] = pz[iL];
        pinBaseZ[iR] = pinTargetZ[iR] = pz[iR];
        strandShade[iL] = shade;
        strandShade[iR] = shade * 0.92;
      }

      for (let r = 0; r < rows; r++) {
        const iL = r * cols + cL;
        const iR = r * cols + cR;
        addC(iL, iR, 1.0, 1.0);
        if (r < rows - 1) {
          addC(iL, (r + 1) * cols + cL, 1.0, 1.0);
          addC(iR, (r + 1) * cols + cR, 1.0, 1.0);
          addC(iL, (r + 1) * cols + cR, 1.0, 0.85);
        }
        if (r < rows - 2) {
          addC(iL, (r + 2) * cols + cL, 1.0, 0.45);
        }
      }
    }
  } else if (kind === 'slats') {
    // Vertical blinds: each louver is a tilted 3D vertical strip
    const numSlats = Math.floor(cols / 2);
    const slatW = Math.max(0.32, (spanW / numSlats) * 1.18);
    const tiltRad = 0.44; // ~25 degrees louver angle
    const cosT = Math.cos(tiltRad);
    const sinT = Math.sin(tiltRad);

    for (let s = 0; s < numSlats; s++) {
      const cL = s * 2;
      const cR = s * 2 + 1;
      const slatU = (s + 0.5) / numSlats;
      const cx = x0 + slatU * spanW;
      const dxHalf = (slatW * 0.5) * cosT;
      const dzHalf = (slatW * 0.5) * sinT;

      for (let r = 0; r < rows; r++) {
        const iL = r * cols + cL;
        const iR = r * cols + cR;
        px[iL] = ox[iL] = cx - dxHalf;
        pz[iL] = oz[iL] = zBase - dzHalf;
        px[iR] = ox[iR] = cx + dxHalf;
        pz[iR] = oz[iR] = zBase + dzHalf;

        pinBaseX[iL] = pinTargetX[iL] = px[iL];
        pinBaseZ[iL] = pinTargetZ[iL] = pz[iL];
        pinBaseX[iR] = pinTargetX[iR] = px[iR];
        pinBaseZ[iR] = pinTargetZ[iR] = pz[iR];

        strandShade[iL] = 1.0;
        strandShade[iR] = 0.94;
      }

      for (let r = 0; r < rows; r++) {
        const iL = r * cols + cL;
        const iR = r * cols + cR;
        addC(iL, iR, 1.0, 1.0);
        if (r < rows - 1) {
          addC(iL, (r + 1) * cols + cL, 1.0, 1.0);
          addC(iR, (r + 1) * cols + cR, 1.0, 1.0);
          addC(iL, (r + 1) * cols + cR, 1.0, 0.95);
          addC(iR, (r + 1) * cols + cL, 1.0, 0.95);
        }
        if (r < rows - 2) {
          addC(iL, (r + 2) * cols + cL, 1.0, 0.9);
          addC(iR, (r + 2) * cols + cR, 1.0, 0.9);
        }
      }

      // Subtle bottom stabilizer chain between slats
      if (s < numSlats - 1) {
        const bCur = (rows - 1) * cols + cR;
        const bNext = (rows - 1) * cols + (s + 1) * 2;
        addC(bCur, bNext, 1.02, 0.35);
      }
    }
  } else {
    // Standard 3D Cloth Mesh or Rigid Panel
    const isRigid = kind === 'rigid_panel';
    const horizFlare = !isRigid && fullness > 1.1 ? 1.05 : 1.0;

    for (let r = 0; r < rows; r++) {
      const v = rows > 1 ? r / (rows - 1) : 0;
      const rowScale = r === 0 ? 1.0 : 1.0 + (horizFlare - 1.0) * v;
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;

        // Vertical structural
        if (r < rows - 1) {
          addC(idx, (r + 1) * cols + c, 1.0, 1.0);
        }
        // Vertical bending (skip-2)
        if (r < rows - 2) {
          addC(idx, (r + 2) * cols + c, 1.0, isRigid ? 0.98 : 0.45);
        }
        // Horizontal structural
        if (c < cols - 1) {
          addC(idx, idx + 1, rowScale, isRigid ? 1.0 : r === 0 ? 1.0 : 0.90);
        }
        // Horizontal bending (skip-2) - gentle enough to preserve 3D folds
        if (c < cols - 2) {
          addC(idx, idx + 2, rowScale, isRigid ? 0.98 : 0.32);
        }
        // Shear diagonals
        if (r < rows - 1 && c < cols - 1) {
          addC(idx, (r + 1) * cols + (c + 1), 1.0, isRigid ? 0.98 : 0.40);
          addC(idx + 1, (r + 1) * cols + c, 1.0, isRigid ? 0.98 : 0.40);
        }
      }
    }

    // Weighted rigid bottom bar constraint (for Roller / Japanese)
    if (hasBottomBar) {
      const br = rows - 1;
      for (let c = 0; c < cols - 1; c++) {
        addC(br * cols + c, br * cols + c + 1, 1.0, 1.0);
      }
      if (cols > 3) {
        addC(br * cols, br * cols + cols - 1, 1.0, 1.0);
      }
    }

    // Vertical festoon lift channels (French / Austrian / London)
    if (scallopCols > 0) {
      const startRow = Math.floor(scallopStartV * (rows - 1));
      for (let sc = 0; sc <= scallopCols; sc++) {
        const c = Math.round((sc / scallopCols) * (cols - 1));
        for (let r = startRow; r < rows - 1; r++) {
          const idx = r * cols + c;
          const next = (r + 1) * cols + c;
          const dx = px[next] - px[idx];
          const dy = py[next] - py[idx];
          const dz = pz[next] - pz[idx];
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          addC(idx, next, 1.0, 0.96, d * (1.0 - scallopDrop));
        }
      }
    }

    // Sandglass waist gather
    if (tieRow >= 0 && tieRow < rows) {
      const tieY = y0 - (tieRow / (rows - 1)) * totalH;
      for (let c = 0; c < cols; c++) {
        const idx = tieRow * cols + c;
        const u = c / (cols - 1);
        const tx = tieCenterX + (u - 0.5) * tieWidth;
        const tz = zBase + Math.cos(u * pleats * Math.PI * 2) * 0.14;
        px[idx] = ox[idx] = tx;
        py[idx] = oy[idx] = tieY;
        pz[idx] = oz[idx] = tz;
        pinned[idx] = 1;
        pinBaseX[idx] = pinTargetX[idx] = tx;
        pinBaseY[idx] = pinTargetY[idx] = tieY;
        pinBaseZ[idx] = pinTargetZ[idx] = tz;
      }
    }
  }

  const geometry = createClothBufferGeometry(
    cols,
    rows,
    kind,
    uCoord,
    vCoord,
    positions,
    normals,
    foldAO,
    strandShade
  );

  const piece: ClothPiece = {
    id,
    cols,
    rows,
    count,
    kind,
    zOrder,
    slideSide,
    panelIndex,
    panelCount,
    x0,
    x1,
    y0,
    y1,
    zBase,
    fullness,
    pleats,
    colorOverride,
    isTieback: false,
    tieWaistRow: tieRow,
    px,
    py,
    pz,
    ox,
    oy,
    oz,
    pinned,
    pinBaseX,
    pinTargetX,
    pinBaseY,
    pinTargetY,
    pinBaseZ,
    pinTargetZ,
    uCoord,
    vCoord,
    restX,
    restY,
    restZ,
    shapeSpring,
    cCount: cA.length,
    cA: new Int32Array(cA),
    cB: new Int32Array(cB),
    cLen: new Float32Array(cLen),
    cStiff: new Float32Array(cStiff),
    cMaxOnly: new Uint8Array(cMaxOnlyArr),
    crossLinks: [],
    tieCollar: null,
    positions,
    normals,
    foldAO,
    strandShade,
    geometry,
    tiebacks: [],
    hasBottomBar,
  };

  computeSmoothNormalsAndAO(piece);
  return piece;
}

function evalCatmullRom(pts: Array<[number, number, number]>, t: number): [number, number, number] {
  const n = pts.length - 1;
  const scaled = Math.max(0, Math.min(n, t * n));
  const seg = Math.min(n - 1, Math.floor(scaled));
  const f = scaled - seg;
  const p0 = pts[Math.max(0, seg - 1)];
  const p1 = pts[seg];
  const p2 = pts[seg + 1];
  const p3 = pts[Math.min(n, seg + 2)];
  const f2 = f * f;
  const f3 = f2 * f;

  const interp = (a: number, b: number, c: number, d: number) =>
    0.5 * (
      2 * b +
      (-a + c) * f +
      (2 * a - 5 * b + 4 * c - d) * f2 +
      (-a + 3 * b - 3 * c + d) * f3
    );

  return [
    interp(p0[0], p1[0], p2[0], p3[0]),
    interp(p0[1], p1[1], p2[1], p3[1]),
    interp(p0[2], p1[2], p2[2], p3[2]),
  ];
}

function createItalianTiebackPiece(
  id: string,
  side: 'left' | 'right',
  wallX: number,
  wallY: number,
  wallZ: number,
  tieCenterX: number,
  waistW: number,
  tieY: number
): ClothPiece {
  const isL = side === 'left';
  const strapCols = 25;
  const strapRows = 5;
  const count = strapCols * strapRows;
  const ribbonH = 0.115;

  const waistMinX = tieCenterX - waistW * 0.5;
  const waistMaxX = tieCenterX + waistW * 0.5;
  const outerEdgeX = isL ? waistMinX - 0.035 : waistMaxX + 0.035;
  const innerEdgeX = isL ? waistMaxX + 0.042 : waistMinX - 0.042;

  // Symmetric front & back heights ensure the Verlet collar stays cleanly wrapped without splitting
  const ctrlPts: Array<[number, number, number]> = [
    [wallX, wallY, wallZ],
    [outerEdgeX, wallY - 0.055, 0.068],
    [tieCenterX, tieY + 0.035, 0.096],
    [innerEdgeX, tieY - 0.045, -0.025],
    [tieCenterX, tieY + 0.035, -0.142],
    [outerEdgeX, wallY - 0.055, -0.155],
    [wallX, wallY, wallZ],
  ];

  const px = new Float32Array(count);
  const py = new Float32Array(count);
  const pz = new Float32Array(count);
  const ox = new Float32Array(count);
  const oy = new Float32Array(count);
  const oz = new Float32Array(count);

  const pinned = new Uint8Array(count);
  const pinBaseX = new Float32Array(count);
  const pinTargetX = new Float32Array(count);
  const pinBaseY = new Float32Array(count);
  const pinTargetY = new Float32Array(count);
  const pinBaseZ = new Float32Array(count);
  const pinTargetZ = new Float32Array(count);

  const uCoord = new Float32Array(count);
  const vCoord = new Float32Array(count);
  const restX = new Float32Array(count);
  const restY = new Float32Array(count);
  const restZ = new Float32Array(count);
  const shapeSpring = new Float32Array(count);

  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const foldAO = new Float32Array(count);
  const strandShade = new Float32Array(count);
  strandShade.fill(1.0);

  for (let c = 0; c < strapCols; c++) {
    const u = c / (strapCols - 1);
    const [cx, cy, cz] = evalCatmullRom(ctrlPts, u);
    // Radial outward direction from the bundle center in XZ plane
    let outX = cx - tieCenterX;
    let outZ = cz + 0.025;
    const oLen = Math.hypot(outX, outZ) || 1;
    outX /= oLen;
    outZ /= oLen;

    for (let r = 0; r < strapRows; r++) {
      const v = r / (strapRows - 1);
      const idx = r * strapCols + c;
      const dy = (0.5 - v) * ribbonH;
      const crown = Math.sin(v * Math.PI) * 0.012;

      const x = cx + outX * crown;
      const y = cy + dy;
      const z = cz + outZ * crown;

      uCoord[idx] = u;
      vCoord[idx] = v;
      px[idx] = ox[idx] = restX[idx] = x;
      py[idx] = oy[idx] = restY[idx] = y;
      pz[idx] = oz[idx] = restZ[idx] = z;
      pinBaseX[idx] = pinTargetX[idx] = x;
      pinBaseY[idx] = pinTargetY[idx] = y;
      pinBaseZ[idx] = pinTargetZ[idx] = z;

      // Pin both ends of the strap cleanly to the wall holdback rosette
      if (c === 0 || c === strapCols - 1) {
        pinned[idx] = 1;
      }
    }
  }

  const cA: number[] = [];
  const cB: number[] = [];
  const cLen: number[] = [];
  const cStiff: number[] = [];
  const cMaxOnlyArr: number[] = [];

  const addC = (a: number, b: number, stiff = 1.0, maxOnly = false) => {
    const dx = px[b] - px[a];
    const dy = py[b] - py[a];
    const dz = pz[b] - pz[a];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    cA.push(a);
    cB.push(b);
    cLen.push(Math.max(0.008, d));
    cStiff.push(stiff);
    cMaxOnlyArr.push(maxOnly ? 1 : 0);
  };

  for (let r = 0; r < strapRows; r++) {
    for (let c = 0; c < strapCols; c++) {
      const idx = r * strapCols + c;
      if (c < strapCols - 1) addC(idx, idx + 1, 1.0, false);
      if (c < strapCols - 2) addC(idx, idx + 2, 0.85, false);
      if (r < strapRows - 1) addC(idx, (r + 1) * strapCols + c, 1.0, false);
      if (r < strapRows - 2) addC(idx, (r + 2) * strapCols + c, 0.94, false);
      if (r < strapRows - 1 && c < strapCols - 1) {
        addC(idx, (r + 1) * strapCols + c + 1, 0.94, false);
        addC(idx + 1, (r + 1) * strapCols + c, 0.94, false);
      }
    }
  }

  // Cross-collar thickness ribs keep the front and back legs of the loop aligned as one solid sleeve
  for (let r = 0; r < strapRows; r++) {
    for (const fc of [2, 4, 6, 8]) {
      const bc = strapCols - 1 - fc;
      addC(r * strapCols + fc, r * strapCols + bc, 0.88, false);
    }
  }

  // Taut woven-cord tension fibers from the wall pin to the inner turn (inextensible like real sash belting)
  const midC = Math.floor(strapCols / 2);
  for (let r = 0; r < strapRows; r++) {
    for (const targetC of [4, 8, midC]) {
      addC(r * strapCols + 0, r * strapCols + targetC, 0.96, true);
      addC(r * strapCols + (strapCols - 1), r * strapCols + (strapCols - 1 - targetC), 0.96, true);
    }
  }

  const geometry = createClothBufferGeometry(
    strapCols,
    strapRows,
    'mesh',
    uCoord,
    vCoord,
    positions,
    normals,
    foldAO,
    strandShade
  );

  const piece: ClothPiece = {
    id,
    cols: strapCols,
    rows: strapRows,
    count,
    kind: 'mesh',
    zOrder: 2,
    slideSide: 'none',
    panelIndex: 0,
    panelCount: 1,
    x0: Math.min(wallX, innerEdgeX),
    x1: Math.max(wallX, innerEdgeX),
    y0: wallY + ribbonH * 0.5,
    y1: tieY - ribbonH * 0.5,
    zBase: -0.02,
    fullness: 1.0,
    pleats: 1,
    colorOverride: null,
    isTieback: true,
    tieWaistRow: -1,
    px,
    py,
    pz,
    ox,
    oy,
    oz,
    pinned,
    pinBaseX,
    pinTargetX,
    pinBaseY,
    pinTargetY,
    pinBaseZ,
    pinTargetZ,
    uCoord,
    vCoord,
    restX,
    restY,
    restZ,
    shapeSpring,
    cCount: cA.length,
    cA: new Int32Array(cA),
    cB: new Int32Array(cB),
    cLen: new Float32Array(cLen),
    cStiff: new Float32Array(cStiff),
    cMaxOnly: new Uint8Array(cMaxOnlyArr),
    crossLinks: [],
    tieCollar: null,
    positions,
    normals,
    foldAO,
    strandShade,
    geometry,
    tiebacks: [],
    hasBottomBar: false,
  };

  computeSmoothNormalsAndAO(piece);
  return piece;
}

function createSwagPiece(
  id: string,
  cols: number,
  rows: number,
  x0: number,
  x1: number,
  y0: number,
  dropH: number,
  zBase: number,
  zOrder: number,
  pinTopCenterArch: boolean
): ClothPiece {
  const spanW = x1 - x0;
  const swagFolds = 5.5;
  const piece = createClothPiece({
    id,
    cols,
    rows,
    x0,
    x1,
    y0,
    y1: y0 - dropH,
    zBase,
    fullness: 1.5,
    pleats: 6,
    pinTop: false,
    zOrder,
    slideSide: 'none',
    topYFn: (u) => -Math.sin(u * Math.PI) * (pinTopCenterArch ? 0.14 : 0.28),
    heightFn: (u) => {
      const arch = Math.pow(Math.sin(u * Math.PI), 0.72);
      return dropH * (0.24 + 0.76 * arch);
    },
    zProfileFn: (u, v) => {
      const env = Math.sin(u * Math.PI);
      const concentric = Math.sin(v * swagFolds * Math.PI);
      return env * (0.12 + 0.14 * concentric);
    },
    shapeSpringFn: (u, v) => {
      const edge = 1 - Math.sin(u * Math.PI);
      return edge * 0.25 + (1 - v) * 0.12;
    },
  });

  // Pin top corners firmly, and lightly support top arch for Empire/Overlapping
  for (let c = 0; c < cols; c++) {
    const u = c / (cols - 1);
    const isCorner = c <= 3 || c >= cols - 4;
    if (isCorner || (pinTopCenterArch && c % 2 === 0)) {
      piece.pinned[c] = 1;
      piece.pinBaseX[c] = piece.pinTargetX[c] = piece.px[c];
      piece.pinBaseY[c] = piece.pinTargetY[c] = piece.py[c];
      piece.pinBaseZ[c] = piece.pinTargetZ[c] = piece.pz[c];
    } else if (u < 0.1 || u > 0.9) {
      piece.pinned[c] = 1;
    }
  }

  // Slightly tighten inner catenary curves so swags stay crisp like the reference
  for (let i = 0; i < piece.cCount; i++) {
    const a = piece.cA[i];
    const b = piece.cB[i];
    if (Math.abs(a - b) === 1) {
      piece.cLen[i] *= 0.97;
    }
  }

  // Add subtle concentric ridge shading in foldAO
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const idx = r * cols + c;
      const env = Math.sin(u * Math.PI);
      piece.pz[idx] = piece.oz[idx] = zBase + env * (0.10 + 0.15 * Math.sin(v * swagFolds * Math.PI));
    }
  }

  // Adjust vertical lengths to match the sculpted U-profile
  for (let i = 0; i < piece.cCount; i++) {
    const a = piece.cA[i];
    const b = piece.cB[i];
    const dx = piece.px[b] - piece.px[a];
    const dy = piece.py[b] - piece.py[a];
    const dz = piece.pz[b] - piece.pz[a];
    piece.cLen[i] = Math.max(0.01, Math.sqrt(dx * dx + dy * dy + dz * dz) * 0.99);
  }

  void spanW;
  computeSmoothNormalsAndAO(piece);
  return piece;
}

function getGridRes(quality: QualityLevel): { cols: number; rows: number } {
  if (quality === 'low') return { cols: 30, rows: 18 };
  if (quality === 'high') return { cols: 58, rows: 32 };
  return { cols: 44, rows: 24 };
}

export function buildCurtainPreset(state: SimState): BuiltCurtainSet {
  const { cols, rows } = getGridRes(state.quality);
  const W = state.width / 100;
  const H = state.height / 100;
  const leftX = -W / 2;
  const rightX = W / 2;
  const y0 = STAGE_ROD_Y;
  const F = state.fullness;

  const pieces: ClothPiece[] = [];
  const hardware: HardwareSpec = {
    rodType: 'rod',
    rodWidth: W + 0.72,
    rodY: y0,
    showRings: false,
    ringCount: 12,
    pullChainSide: 'none',
    tiebacks: [],
    jabotCuffs: [],
  };

  switch (state.styleId) {
    case 'empire': {
      const sideW = Math.min(1.45, W * 0.22);
      const jCols = Math.max(12, Math.round(cols * 0.34));
      // Left & right stepped waterfall jabots
      pieces.push(createClothPiece({
        id: 'jabot-l',
        cols: jCols,
        rows,
        x0: leftX + 0.05,
        x1: leftX + sideW,
        y0,
        y1: y0 - H,
        zBase: 0.0,
        fullness: 1.9,
        pleats: 4,
        pleatAmp: 0.16,
        heightFn: (u) => H * (1.0 - u * 0.44),
        zOrder: 0,
        slideSide: 'none',
      }));
      pieces.push(createClothPiece({
        id: 'jabot-r',
        cols: jCols,
        rows,
        x0: rightX - sideW,
        x1: rightX - 0.05,
        y0,
        y1: y0 - H,
        zBase: 0.0,
        fullness: 1.9,
        pleats: 4,
        pleatAmp: 0.16,
        heightFn: (u) => H * (0.56 + u * 0.44),
        zOrder: 0,
        slideSide: 'none',
      }));

      // Two deep side-by-side semicircular swags
      const sCols = Math.max(26, Math.round(cols * 0.65));
      const sRows = Math.max(15, Math.round(rows * 0.7));
      const swagDrop = H * 0.48;
      pieces.push(createSwagPiece('swag-l', sCols, sRows, leftX + 0.22, 0.08, y0, swagDrop, 0.12, 1, true));
      pieces.push(createSwagPiece('swag-r', sCols, sRows, -0.08, rightX - 0.22, y0, swagDrop, 0.12, 1, true));

      // Center tailored pleated collar/jabot
      pieces.push(createClothPiece({
        id: 'center-jabot',
        cols: 12,
        rows: Math.max(10, Math.round(rows * 0.45)),
        x0: -0.26,
        x1: 0.26,
        y0: y0 + 0.02,
        y1: y0 - H * 0.30,
        zBase: 0.26,
        fullness: 1.7,
        pleats: 3,
        pleatAmp: 0.08,
        zOrder: 2,
        slideSide: 'none',
      }));
      hardware.jabotCuffs.push({ x: 0, y: y0 - 0.16, width: 0.48, height: 0.14 });
      break;
    }

    case 'straight': {
      const pCols = Math.max(20, Math.round(cols * 0.54));
      const gap = 0.46;
      const pleatsPerPanel = Math.max(4, Math.round(F * 3.2));
      pieces.push(createClothPiece({
        id: 'panel-l',
        cols: pCols,
        rows,
        x0: leftX,
        x1: -gap / 2,
        y0,
        y1: y0 - H,
        fullness: F,
        pleats: pleatsPerPanel,
        pleatAmp: 0.17,
        slideSide: 'left',
      }));
      pieces.push(createClothPiece({
        id: 'panel-r',
        cols: pCols,
        rows,
        x0: gap / 2,
        x1: rightX,
        y0,
        y1: y0 - H,
        fullness: F,
        pleats: pleatsPerPanel,
        pleatAmp: 0.17,
        slideSide: 'right',
      }));
      break;
    }

    case 'overlapping': {
      const sideW = Math.min(1.25, W * 0.19);
      const jCols = Math.max(12, Math.round(cols * 0.32));
      pieces.push(createClothPiece({
        id: 'jabot-l',
        cols: jCols,
        rows,
        x0: leftX + 0.04,
        x1: leftX + sideW,
        y0,
        y1: y0 - H,
        zBase: 0.0,
        fullness: 1.85,
        pleats: 4,
        pleatAmp: 0.16,
        heightFn: (u) => H * (1.0 - u * 0.38),
        zOrder: 0,
        slideSide: 'none',
      }));
      pieces.push(createClothPiece({
        id: 'jabot-r',
        cols: jCols,
        rows,
        x0: rightX - sideW,
        x1: rightX - 0.04,
        y0,
        y1: y0 - H,
        zBase: 0.0,
        fullness: 1.85,
        pleats: 4,
        pleatAmp: 0.16,
        heightFn: (u) => H * (0.62 + u * 0.38),
        zOrder: 0,
        slideSide: 'none',
      }));

      const sCols = Math.max(28, Math.round(cols * 0.72));
      const sRows = Math.max(15, Math.round(rows * 0.72));
      const swagDrop = H * 0.54;
      pieces.push(createSwagPiece('swag-1', sCols, sRows, leftX + 0.14, 1.05, y0, swagDrop, 0.10, 1, true));
      pieces.push(createSwagPiece('swag-2', sCols, sRows, -1.05, rightX - 0.14, y0, swagDrop, 0.22, 2, true));
      break;
    }

    case 'pleat': {
      const pleats = Math.max(8, Math.round(F * 5.2));
      pieces.push(createClothPiece({
        id: 'pleat-main',
        cols: Math.max(44, cols),
        rows,
        x0: leftX,
        x1: rightX,
        y0,
        y1: y0 - H,
        fullness: F,
        pleats,
        pleatAmp: 0.22,
        shapeSpringFn: (_u, v) => (v < 0.25 ? (1 - v / 0.25) * 0.65 : 0.04),
        slideSide: 'center',
      }));
      hardware.showRings = true;
      hardware.ringCount = pleats;
      break;
    }

    case 'cafe': {
      // Rod-pocket ruffled header extending slightly above the rod
      const cafeY = y0 - 0.35;
      hardware.rodY = cafeY;
      const pleats = Math.max(8, Math.round(F * 4.8));
      pieces.push(createClothPiece({
        id: 'cafe-main',
        cols,
        rows: Math.max(14, Math.round(rows * 0.78)),
        x0: leftX + 0.12,
        x1: rightX - 0.12,
        y0: cafeY + 0.16,
        y1: cafeY - H,
        pinRowIndex: 1,
        fullness: F,
        pleats,
        pleatAmp: 0.15,
        slideSide: 'center',
      }));
      break;
    }

    case 'sandglass': {
      const sw = Math.min(W, 4.4);
      const sx0 = -sw / 2;
      const sx1 = sw / 2;
      const tieRow = Math.max(4, Math.min(rows - 4, Math.round(rows * state.tieHeight)));
      const waistW = 0.56;
      const p = createClothPiece({
        id: 'sandglass-main',
        cols: Math.max(28, Math.round(cols * 0.72)),
        rows,
        x0: sx0,
        x1: sx1,
        y0,
        y1: y0 - H,
        fullness: F,
        pleats: 7,
        pleatAmp: 0.15,
        tieRow,
        tieCenterX: 0,
        tieWidth: waistW,
        xProfileFn: (u, v) => {
          // Hourglass taper toward tieHeight, flaring softly below
          const t = state.tieHeight;
          const distFromTie = Math.abs(v - t) / Math.max(t, 1 - t);
          const taper = Math.pow(distFromTie, 0.85);
          const halfSpan = sw * 0.5;
          const targetHalf = waistW * 0.5 + (halfSpan * (v > t ? 0.62 : 1.0) - waistW * 0.5) * taper;
          return (u - 0.5) * 2 * (targetHalf - halfSpan);
        },
        slideSide: 'none',
      });
      pieces.push(p);
      hardware.waistBand = {
        y: y0 - state.tieHeight * H,
        width: waistW + 0.08,
        z: 0.02,
      };
      break;
    }

    case 'french': {
      const columns = 4;
      const festoonTiers = 6;
      pieces.push(createClothPiece({
        id: 'french-main',
        cols: Math.max(44, cols),
        rows: Math.max(24, rows),
        x0: leftX,
        x1: rightX,
        y0,
        y1: y0 - H,
        fullness: F,
        pleats: columns * 2,
        scallopCols: columns,
        scallopDrop: 0.23,
        scallopStartV: 0.06,
        zProfileFn: (u, v) => {
          const colWave = Math.abs(Math.sin(u * columns * Math.PI));
          const tierWave = Math.sin(v * festoonTiers * Math.PI * 2);
          const sideRuffle = (u < 0.06 || u > 0.94) ? 0.08 * Math.sin(v * 24) : 0;
          return 0.06 + colWave * (0.14 + 0.12 * tierWave) + sideRuffle;
        },
        heightFn: (u) => {
          const colWave = Math.abs(Math.sin(u * columns * Math.PI));
          return H * (0.89 + 0.11 * colWave);
        },
        shapeSpringFn: (u, v) => {
          // Light vertical channel crease memory
          const seam = Math.pow(1 - Math.abs(Math.sin(u * columns * Math.PI)), 3);
          return seam * 0.25 + (1 - v) * 0.15;
        },
        slideSide: 'none',
      }));
      break;
    }

    case 'roller': {
      hardware.rodType = 'cassette';
      hardware.rodWidth = W + 0.14;
      hardware.pullChainSide = 'right';
      const rollerTopY = y0 - 0.08;
      pieces.push(createClothPiece({
        id: 'roller-main',
        cols: 20,
        rows: 16,
        x0: leftX,
        x1: rightX,
        y0: rollerTopY,
        y1: rollerTopY - H,
        zBase: -0.04,
        fullness: 1.0,
        pleats: 1,
        pleatAmp: 0,
        hasBottomBar: true,
        slideSide: 'roller',
      }));
      break;
    }

    case 'asymmetric': {
      const pleats = Math.max(9, Math.round(F * 4.5));
      pieces.push(createClothPiece({
        id: 'asym-main',
        cols: Math.max(40, cols),
        rows,
        x0: leftX,
        x1: rightX,
        y0,
        y1: y0 - H,
        fullness: F,
        pleats,
        pleatAmp: 0.18,
        heightFn: (u) => H * (1.0 - Math.pow(u, 0.92) * 0.72),
        shapeSpringFn: (_u, v) => (v < 0.22 ? (1 - v / 0.22) * 0.55 : 0.02),
        slideSide: 'none',
      }));
      break;
    }

    case 'italian': {
      const pCols = Math.max(38, Math.round(cols * 0.90));
      const pRows = Math.max(24, Math.round(rows * 1.10));
      const tieRow = Math.max(4, Math.min(pRows - 4, Math.round((pRows - 1) * state.tieHeight)));
      const actualT = tieRow / (pRows - 1);
      const tieY = y0 - H * actualT;
      const waistW = Math.min(0.58, W * 0.095);
      const skirtW = Math.min(1.04, W * 0.175);
      const pleatCount = 5;

      const buildItalianSide = (side: 'left' | 'right') => {
        const isL = side === 'left';
        const sx0 = isL ? leftX : -0.01;
        const sx1 = isL ? 0.01 : rightX;
        const tieCenterX = isL
          ? leftX + 0.09 + waistW * 0.5
          : rightX - 0.09 - waistW * 0.5;
        const skirtCenterX = isL
          ? leftX + 0.04 + skirtW * 0.5
          : rightX - 0.04 - skirtW * 0.5;
        const wallX = isL ? leftX - 0.02 : rightX + 0.02;
        const wallY = tieY + 0.19;
        const wallZ = -0.14;

        const p = createClothPiece({
          id: `italian-${side}`,
          cols: pCols,
          rows: pRows,
          x0: sx0,
          x1: sx1,
          y0,
          y1: y0 - H,
          fullness: F,
          pleats: pleatCount,
          pleatAmp: 0.14,
          tieRow: -1,
          zOrder: isL ? 0 : 1,
          xProfileFn: (u, v) => {
            const baseX = sx0 + u * (sx1 - sx0);
            const waistX = tieCenterX + (u - 0.5) * waistW;
            const skirtX = skirtCenterX + (u - 0.5) * skirtW;
            let targetX: number;
            if (v <= actualT) {
              const s = Math.pow(v / actualT, 1.18);
              targetX = baseX + (waistX - baseX) * s;
            } else {
              const s = Math.pow((v - actualT) / Math.max(0.05, 1 - actualT), 0.72);
              targetX = waistX + (skirtX - waistX) * s;
            }
            return targetX - baseX;
          },
          zProfileFn: (u, v) => {
            const waistPinch = Math.exp(-Math.pow((v - actualT) / 0.16, 2));
            const zCenter = -0.025 * waistPinch;
            const zAmp = 0.14 * (1 - 0.48 * waistPinch) * (0.90 + 0.10 * Math.sin(v * Math.PI));
            return zCenter + Math.cos(u * pleatCount * Math.PI * 2) * zAmp;
          },
          heightFn: (u) => {
            const innerU = isL ? u : 1 - u;
            return H * (1.0 - 0.035 * innerU);
          },
          shapeSpringFn: (_u, v) => (v < 0.16 ? (1 - v / 0.16) * 0.45 : 0),
          slideSide: 'none',
        });

        p.tieWaistRow = tieRow;

        // Bidirectional horizontal waist chords preserve a full, symmetric pleated waist (never strangles into a knot)
        const extraA: number[] = [];
        const extraB: number[] = [];
        const extraLen: number[] = [];
        const extraStiff: number[] = [];
        const extraMax: number[] = [];
        const midCol = Math.floor(pCols / 2);

        for (let offset = -1; offset <= 1; offset++) {
          const r = Math.max(1, Math.min(pRows - 2, tieRow + offset));
          const rIdx0 = r * pCols;
          const rIdxMid = r * pCols + midCol;
          const rIdxEnd = r * pCols + (pCols - 1);
          const pairs: Array<[number, number, number]> = [
            [rIdx0, rIdxEnd, waistW],
            [rIdx0, rIdxMid, waistW * 0.5],
            [rIdxMid, rIdxEnd, waistW * 0.5],
          ];
          for (const [a, b, len] of pairs) {
            extraA.push(a);
            extraB.push(b);
            extraLen.push(len);
            extraStiff.push(0.95);
            extraMax.push(0);
          }
        }

        if (extraA.length > 0) {
          const prevN = p.cCount;
          const nextN = prevN + extraA.length;
          const nA = new Int32Array(nextN);
          const nB = new Int32Array(nextN);
          const nLen = new Float32Array(nextN);
          const nStiff = new Float32Array(nextN);
          const nMax = new Uint8Array(nextN);
          nA.set(p.cA);
          nB.set(p.cB);
          nLen.set(p.cLen);
          nStiff.set(p.cStiff);
          nMax.set(p.cMaxOnly);
          for (let k = 0; k < extraA.length; k++) {
            nA[prevN + k] = extraA[k];
            nB[prevN + k] = extraB[k];
            nLen[prevN + k] = extraLen[k];
            nStiff[prevN + k] = extraStiff[k];
            nMax[prevN + k] = extraMax[k];
          }
          p.cA = nA;
          p.cB = nB;
          p.cLen = nLen;
          p.cStiff = nStiff;
          p.cMaxOnly = nMax;
          p.cCount = nextN;
        }

        // Build real 3D Verlet cloth tieback sash wrapping around the gathered waist
        const strap = createItalianTiebackPiece(
          `italian-tieback-${side}`,
          side,
          wallX,
          wallY,
          wallZ,
          tieCenterX,
          waistW,
          tieY
        );

        const outerCol = isL ? 0 : pCols - 1;
        const innerCol = isL ? pCols - 1 : 0;
        const sMid = Math.floor(strap.cols / 2); // 12 (inner wrap curve)

        const addCross = (selfIdx: number, otherIdx: number, stiff: number, selfShare: number, maxOnly: boolean) => {
          const dx = strap.px[otherIdx] - p.px[selfIdx];
          const dy = strap.py[otherIdx] - p.py[selfIdx];
          const dz = strap.pz[otherIdx] - p.pz[selfIdx];
          const dist = Math.max(0.015, Math.sqrt(dx * dx + dy * dy + dz * dz));
          p.crossLinks.push({
            otherPiece: strap,
            selfIdx,
            otherIdx,
            restLen: dist,
            stiff,
            selfShare,
            maxOnly,
          });
        };

        // Symmetric full-waist coupling (outer edge + inner edge + front/back center) prevents twisting
        for (const rOff of [-1, 0, 1]) {
          const rC = Math.max(1, Math.min(pRows - 2, tieRow + rOff));
          const rS = rOff === -1 ? 0 : rOff === 0 ? 2 : 4;
          addCross(rC * pCols + innerCol, rS * strap.cols + sMid, 0.94, 0.76, false);
          addCross(rC * pCols + outerCol, rS * strap.cols + 3, 0.88, 0.74, false);
          addCross(rC * pCols + outerCol, rS * strap.cols + (strap.cols - 4), 0.88, 0.74, false);
        }

        addCross(tieRow * pCols + midCol, 2 * strap.cols + 8, 0.78, 0.78, false);
        addCross(tieRow * pCols + midCol, 2 * strap.cols + 16, 0.78, 0.78, false);

        p.tieCollar = {
          tieRow,
          side,
          strapPiece: strap,
          frontCol: 8,
          innerCol: sMid,
          backCol: 16,
        };

        hardware.tiebacks.push({
          x: tieCenterX,
          y: tieY,
          wallX,
          wallY,
          side,
        });

        return [p, strap] as const;
      };

      const [leftPanel, leftStrap] = buildItalianSide('left');
      const [rightPanel, rightStrap] = buildItalianSide('right');
      pieces.push(leftPanel, rightPanel, leftStrap, rightStrap);
      break;
    }

    case 'vertical_blinds': {
      hardware.rodType = 'headrail';
      hardware.rodWidth = W + 0.14;
      hardware.pullChainSide = 'right';
      const numSlats = 16;
      const bRows = Math.max(14, Math.round(rows * 0.72));
      const trackY = y0 - 0.08;
      // Split into left & right stacks for realistic center-opening blinds
      const halfSlats = Math.floor(numSlats / 2);
      pieces.push(createClothPiece({
        id: 'vblinds-l',
        cols: halfSlats * 2,
        rows: bRows,
        x0: leftX,
        x1: 0,
        y0: trackY,
        y1: trackY - H,
        zBase: 0.0,
        fullness: 1.0,
        pleats: 1,
        kind: 'slats',
        slideSide: 'slat_left',
      }));
      pieces.push(createClothPiece({
        id: 'vblinds-r',
        cols: (numSlats - halfSlats) * 2,
        rows: bRows,
        x0: 0,
        x1: rightX,
        y0: trackY,
        y1: trackY - H,
        zBase: 0.0,
        fullness: 1.0,
        pleats: 1,
        kind: 'slats',
        slideSide: 'slat_right',
      }));
      break;
    }

    case 'drapery': {
      const tailW = Math.min(0.85, W * 0.13);
      const tCols = 11;
      pieces.push(createClothPiece({
        id: 'tail-l',
        cols: tCols,
        rows,
        x0: leftX + 0.05,
        x1: leftX + tailW,
        y0,
        y1: y0 - H * 0.94,
        zBase: 0.0,
        fullness: 1.7,
        pleats: 3,
        pleatAmp: 0.14,
        heightFn: (u) => H * (0.94 - u * 0.30),
        zOrder: 0,
        slideSide: 'none',
      }));
      pieces.push(createClothPiece({
        id: 'tail-r',
        cols: tCols,
        rows,
        x0: rightX - tailW,
        x1: rightX - 0.05,
        y0,
        y1: y0 - H * 0.94,
        zBase: 0.0,
        fullness: 1.7,
        pleats: 3,
        pleatAmp: 0.14,
        heightFn: (u) => H * (0.64 + u * 0.30),
        zOrder: 0,
        slideSide: 'none',
      }));
      // Single grand sweeping swag pinned only at corners
      pieces.push(createSwagPiece(
        'drapery-swag',
        Math.max(32, cols),
        Math.max(16, Math.round(rows * 0.72)),
        leftX + 0.18,
        rightX - 0.18,
        y0,
        H * 0.48,
        0.14,
        1,
        false
      ));
      break;
    }

    case 'london': {
      // Flat architectural valance with two deep inverted box-pleats forming bottom puffed bellies
      pieces.push(createClothPiece({
        id: 'london-main',
        cols: Math.max(38, cols),
        rows: Math.max(22, rows),
        x0: leftX + 0.1,
        x1: rightX - 0.1,
        y0,
        y1: y0 - H,
        fullness: 1.4,
        pleats: 2,
        scallopCols: 2,
        scallopDrop: 0.21,
        scallopStartV: 0.15,
        zProfileFn: (u, v) => {
          // Box pleats at u = 0.26 and 0.74 stay tucked; lower lobes puff forward
          const boxL = Math.exp(-Math.pow((u - 0.26) / 0.07, 2));
          const boxR = Math.exp(-Math.pow((u - 0.74) / 0.07, 2));
          const pleatIndent = (boxL + boxR) * 0.16;
          const lowerBelly = Math.pow(v, 1.5) * 0.24 * (1 - (boxL + boxR) * 0.65);
          return lowerBelly - pleatIndent * (0.4 + 0.6 * v);
        },
        heightFn: (u) => {
          const boxL = Math.exp(-Math.pow((u - 0.26) / 0.08, 2));
          const boxR = Math.exp(-Math.pow((u - 0.74) / 0.08, 2));
          return H * (0.98 - (boxL + boxR) * 0.11);
        },
        shapeSpringFn: (_u, v) => (v < 0.42 ? 0.55 : 0.05),
        slideSide: 'none',
      }));
      hardware.rodType = 'minimal_track';
      break;
    }

    case 'threads': {
      const numStrands = state.quality === 'high' ? 110 : state.quality === 'low' ? 62 : 86;
      pieces.push(createClothPiece({
        id: 'threads-main',
        cols: numStrands * 2,
        rows: Math.max(14, Math.round(rows * 0.78)),
        x0: leftX,
        x1: rightX,
        y0,
        y1: y0 - H,
        fullness: 1.0,
        pleats: 1,
        kind: 'threads',
        slideSide: 'center',
      }));
      break;
    }

    case 'austrian': {
      const columns = 4;
      const tiers = 5;
      pieces.push(createClothPiece({
        id: 'austrian-main',
        cols: Math.max(44, cols),
        rows: Math.max(24, rows),
        x0: leftX,
        x1: rightX,
        y0,
        y1: y0 - H,
        fullness: F,
        pleats: columns * 2,
        scallopCols: columns,
        scallopDrop: 0.28,
        scallopStartV: 0.22,
        zProfileFn: (u, v) => {
          const colWave = Math.abs(Math.sin(u * columns * Math.PI));
          const upperPleat = Math.cos(u * 14 * Math.PI * 2) * 0.10 * Math.max(0, 1 - v * 2.2);
          const ruche = v > 0.25 ? colWave * (0.14 + 0.15 * Math.sin((v - 0.25) * tiers * Math.PI * 2)) : 0;
          return 0.05 + upperPleat + ruche;
        },
        heightFn: (u) => {
          const colWave = Math.abs(Math.sin(u * columns * Math.PI));
          return H * (0.85 + 0.15 * colWave);
        },
        shapeSpringFn: (u, v) => {
          const seam = Math.pow(1 - Math.abs(Math.sin(u * columns * Math.PI)), 3);
          return (v < 0.25 ? 0.35 : 0.05) + seam * 0.2;
        },
        slideSide: 'none',
      }));
      hardware.rodType = 'minimal_track';
      break;
    }

    case 'japanese': {
      hardware.rodType = 'minimal_track';
      hardware.rodWidth = W + 0.26;
      const panelCount = 3;
      const panelW = (W / panelCount) * 1.10;
      const pCols = 10;
      const pRows = Math.max(12, Math.round(rows * 0.65));

      for (let i = 0; i < panelCount; i++) {
        const t = i / (panelCount - 1);
        const px0 = leftX + t * (W - panelW);
        const px1 = px0 + panelW;
        const pz = 0.08 - i * 0.075;
        pieces.push(createClothPiece({
          id: `jp-panel-${i}`,
          cols: pCols,
          rows: pRows,
          x0: px0,
          x1: px1,
          y0: y0 - 0.04,
          y1: y0 - 0.04 - H,
          zBase: pz,
          fullness: 1.0,
          pleats: 1,
          pleatAmp: 0,
          kind: 'rigid_panel',
          slideSide: 'panel',
          panelIndex: i,
          panelCount,
          zOrder: panelCount - i,
          hasBottomBar: true,
        }));
      }
      break;
    }
  }

  updateCurtainOpenness(pieces, state);
  const totalNodes = pieces.reduce((sum, p) => sum + p.count, 0);

  return { pieces, hardware, totalNodes };
}

export function updateCurtainOpenness(pieces: ClothPiece[], state: SimState): void {
  const open = state.openRatio;
  const W = state.width / 100;
  const H = state.height / 100;
  const leftX = -W / 2;
  const rightX = W / 2;

  for (const p of pieces) {
    if (p.slideSide === 'none') continue;

    if (p.slideSide === 'roller') {
      // Scale vertical constraints & target positions smoothly to roll the blind up
      const scaleH = Math.max(0.14, 1.0 - open * 0.86);
      const cols = p.cols;
      const rows = p.rows;
      const segH = (H * scaleH) / (rows - 1);
      for (let i = 0; i < p.cCount; i++) {
        const a = p.cA[i];
        const b = p.cB[i];
        const ra = Math.floor(a / cols);
        const rb = Math.floor(b / cols);
        const ca = a % cols;
        const cb = b % cols;
        if (ca === cb) {
          const rowDiff = Math.abs(rb - ra);
          p.cLen[i] = segH * rowDiff;
        } else if (ra !== rb) {
          const dx = Math.abs(p.px[b] - p.px[a]);
          p.cLen[i] = Math.hypot(dx, segH);
        }
      }
      // Gently lift bottom bar immediately so rolling feels instantaneous
      for (let r = 1; r < rows; r++) {
        const targetY = p.y0 - r * segH;
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          p.py[idx] += (targetY - p.py[idx]) * 0.35;
          p.oy[idx] = p.py[idx];
        }
      }
      continue;
    }

    if (p.slideSide === 'panel') {
      const panelW = p.x1 - p.x0;
      const closedX0 = p.x0;
      // Stack all panels smoothly toward the left side when opening
      const openX0 = leftX + p.panelIndex * 0.08;
      const targetX0 = closedX0 + (openX0 - closedX0) * open;
      for (let c = 0; c < p.cols; c++) {
        if (!p.pinned[c]) continue;
        const u = p.uCoord[c];
        p.pinTargetX[c] = targetX0 + u * panelW;
      }
      continue;
    }

    if (p.slideSide === 'slat_left' || p.slideSide === 'slat_right') {
      const numSlats = Math.floor(p.cols / 2);
      const span = p.x1 - p.x0;
      const compressed = span * (1 - open * 0.78);
      for (let s = 0; s < numSlats; s++) {
        const iL = s * 2;
        const iR = s * 2 + 1;
        const slatU = (s + 0.5) / numSlats;
        const baseCx = p.x0 + slatU * span;
        const targetCx =
          p.slideSide === 'slat_left'
            ? leftX + slatU * compressed
            : rightX - (1 - slatU) * compressed;
        const shift = targetCx - baseCx;
        if (p.pinned[iL]) p.pinTargetX[iL] = p.pinBaseX[iL] + shift;
        if (p.pinned[iR]) p.pinTargetX[iR] = p.pinBaseX[iR] + shift;
      }
      continue;
    }

    // Standard top-row slide (left, right, center)
    const span = p.x1 - p.x0;
    const compress = 1 - open * 0.74;
    for (let c = 0; c < p.cols; c++) {
      // Check pin row (0 or 1 for cafe)
      const rPin = p.pinned[c] ? 0 : p.pinned[p.cols + c] ? 1 : -1;
      if (rPin < 0) continue;
      const idx = rPin * p.cols + c;
      const u = p.uCoord[idx];
      if (p.slideSide === 'left') {
        p.pinTargetX[idx] = leftX + u * span * compress;
      } else if (p.slideSide === 'right') {
        p.pinTargetX[idx] = rightX - (1 - u) * span * compress;
      } else if (p.slideSide === 'center') {
        p.pinTargetX[idx] = leftX + u * span * compress;
      }
    }
  }
}
