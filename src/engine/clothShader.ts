import * as THREE from 'three';
import { PatternType } from './types';

export function patternToInt(pattern: PatternType): number {
  switch (pattern) {
    case 'weave': return 1;
    case 'velvet': return 2;
    case 'sheer': return 3;
    case 'damask': return 4;
    case 'bamboo': return 5;
    case 'woven': return 6;
    default: return 0;
  }
}

export interface ClothShaderUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uColor: THREE.IUniform<THREE.Color>;
  uOpacity: THREE.IUniform<number>;
  uSheen: THREE.IUniform<number>;
  uFuzz: THREE.IUniform<number>;
  uRoughness: THREE.IUniform<number>;
  uTranslucency: THREE.IUniform<number>;
  uPattern: THREE.IUniform<number>;
  uKeyLightDir: THREE.IUniform<THREE.Vector3>;
  uFillLightDir: THREE.IUniform<THREE.Vector3>;
  uKeyColor: THREE.IUniform<THREE.Color>;
  uFillColor: THREE.IUniform<THREE.Color>;
  uAmbientColor: THREE.IUniform<THREE.Color>;
  uBacklightStrength: THREE.IUniform<number>;
  uPointerWorld: THREE.IUniform<THREE.Vector3>;
  uPointerActive: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  uSlatMode: THREE.IUniform<number>;
}

const VERTEX_SHADER = /* glsl */ `
  attribute float aFoldAO;
  attribute float aStrandShade;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec2 vUv;
  varying float vFoldAO;
  varying float vStrandShade;

  void main() {
    vUv = uv;
    vFoldAO = aFoldAO;
    vStrandShade = aStrandShade;

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uSheen;
  uniform float uFuzz;
  uniform float uRoughness;
  uniform float uTranslucency;
  uniform int uPattern;
  uniform vec3 uKeyLightDir;
  uniform vec3 uFillLightDir;
  uniform vec3 uKeyColor;
  uniform vec3 uFillColor;
  uniform vec3 uAmbientColor;
  uniform float uBacklightStrength;
  uniform vec3 uPointerWorld;
  uniform float uPointerActive;
  uniform float uTime;
  uniform float uSlatMode;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec2 vUv;
  varying float vFoldAO;
  varying float vStrandShade;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // Analytical procedural pattern height + gradient for smooth micro-normal perturbation
  vec3 evalPatternDetail(vec2 uv, int pat) {
    // Screen-space derivative anti-aliasing prevents moire stripes at studio camera distances
    vec2 uvRate = fwidth(uv);
    float maxRate = max(uvRate.x, uvRate.y);

    // returns vec3(albedoMod, microBumpDx, microBumpDy)
    if (pat == 1) {
      // Linen plain weave (natural slub + anti-aliased micro weave)
      float freq = 180.0;
      float aa = 1.0 - smoothstep(0.35, 1.15, maxRate * freq * 0.16);
      float wx = sin(uv.x * freq);
      float wy = sin(uv.y * freq);
      float slub = noise2(vec2(uv.x * 38.0, uv.y * 110.0)) * 0.055 + noise2(vec2(uv.x * 110.0, uv.y * 38.0)) * 0.055;
      float grain = (noise2(uv * 95.0) - 0.5) * 0.035;
      float weave = (wx * 0.35 + wy * 0.35) * aa;
      return vec3(0.955 + slub + grain + weave * 0.025, cos(uv.x * freq) * 0.04 * aa, cos(uv.y * freq) * 0.04 * aa);
    }
    if (pat == 2) {
      // Velvet micro-pile
      float n = noise2(uv * 160.0);
      return vec3(0.94 + n * 0.07, (n - 0.5) * 0.03, (n - 0.5) * 0.03);
    }
    if (pat == 3) {
      // Sheer / Organza fine gauze grid
      float freq = 260.0;
      float aa = 1.0 - smoothstep(0.35, 1.15, maxRate * freq * 0.16);
      float gx = abs(sin(uv.x * freq));
      float gy = abs(sin(uv.y * freq));
      float mesh = mix(0.96, mix(0.88, 1.06, gx * gy), aa);
      return vec3(mesh, cos(uv.x * freq) * 0.025 * aa, cos(uv.y * freq) * 0.025 * aa);
    }
    if (pat == 4) {
      // Damask / Jacquard floral medallion motif
      vec2 p = uv * vec2(12.0, 14.0);
      vec2 cell = fract(p) - 0.5;
      float r = length(cell);
      float angle = atan(cell.y, cell.x);
      float petal = sin(angle * 6.0) * 0.11 + cos(r * 22.0) * 0.45;
      float scroll = sin(p.x * 6.2831) * cos(p.y * 6.2831);
      float motif = smoothstep(-0.15, 0.35, petal * 0.65 + scroll * 0.35);
      float aa = 1.0 - smoothstep(0.35, 1.15, maxRate * 220.0 * 0.16);
      float weaveFine = sin(uv.x * 220.0) * sin(uv.y * 220.0) * 0.02 * aa;
      float dR = (cos(angle * 6.0) * 0.05 - sin(r * 22.0) * 0.18);
      return vec3(0.86 + motif * 0.24 + weaveFine, cell.x * dR, cell.y * dR);
    }
    if (pat == 5) {
      // Bamboo horizontal reeds & vertical binding threads
      float aa = 1.0 - smoothstep(0.35, 1.15, maxRate * 160.0 * 0.16);
      float reed = sin(uv.y * 160.0) * aa;
      float reedNoise = noise2(vec2(uv.x * 16.0, floor(uv.y * 30.0)));
      float stitch = smoothstep(0.92, 1.0, abs(sin(uv.x * 48.0)));
      float alb = 0.90 + reed * 0.045 + reedNoise * 0.11 - stitch * 0.08;
      return vec3(alb, stitch * 0.04, cos(uv.y * 160.0) * 0.18 * aa);
    }
    if (pat == 6) {
      // Woven Roller / Architectural blind texture (diamond twill)
      float aa = 1.0 - smoothstep(0.35, 1.15, maxRate * 140.0 * 0.16);
      vec2 p = uv * vec2(130.0, 130.0);
      float diag1 = sin(p.x + p.y);
      float diag2 = sin(p.x - p.y);
      float twill = (diag1 * 0.5 + diag2 * 0.5) * aa;
      return vec3(0.95 + twill * 0.05, (cos(p.x + p.y) + cos(p.x - p.y)) * 0.04 * aa, (cos(p.x + p.y) - cos(p.x - p.y)) * 0.04 * aa);
    }
    // Silk subtle fine warp thread
    float aa = 1.0 - smoothstep(0.35, 1.15, maxRate * 240.0 * 0.16);
    float warp = sin(uv.x * 240.0) * 0.012 * aa;
    return vec3(0.99 + warp, cos(uv.x * 240.0) * 0.015 * aa, 0.0);
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    if (!gl_FrontFacing) {
      N = -N;
    }

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L1 = normalize(uKeyLightDir);
    vec3 L2 = normalize(uFillLightDir);

    vec3 pat = evalPatternDetail(vUv, uPattern);
    // Perturb smooth normal subtly with micro-weave gradient
    N = normalize(N + vec3(pat.y, pat.z, 0.0));

    // Crease ambient occlusion from Verlet fold curvature & compression
    float ao = clamp(vFoldAO, 0.28, 1.0);
    // Subtle vertical gradient depth (slightly richer toward top header folds)
    float hemGrad = mix(0.95, 1.03, vUv.y);

    // Wrapped diffuse for soft cloth light scattering
    float wrap = 0.36;
    float NdotL1 = dot(N, L1);
    float diff1 = clamp((NdotL1 + wrap) / (1.0 + wrap), 0.0, 1.0);
    // Self-shadowing attenuation in deep creases
    diff1 *= mix(0.45, 1.0, ao);

    float NdotL2 = dot(N, L2);
    float diff2 = clamp((NdotL2 + 0.45) / 1.45, 0.0, 1.0) * mix(0.65, 1.0, ao);

    // Anisotropic / soft cloth specular highlight (stronger for silk & satin)
    vec3 H1 = normalize(L1 + V);
    float NdotH1 = max(dot(N, H1), 0.0);
    // Stretch highlight vertically along drape direction for silk look
    vec3 T = normalize(vec3(0.0, 1.0, 0.0) - N * N.y);
    float TdotH = dot(T, H1);
    float aniso = mix(NdotH1, sqrt(max(0.0, 1.0 - TdotH * TdotH)) * NdotH1, 0.45);
    float specPower = mix(10.0, 56.0, 1.0 - uRoughness);
    float spec = pow(max(aniso, 0.0), specPower) * uSheen * (0.28 + 0.72 * ao);

    // Secondary soft fill specular for luminous silk ridges
    vec3 H2 = normalize(L2 + V);
    float spec2 = pow(max(dot(N, H2), 0.0), specPower * 0.65) * uSheen * 0.28 * ao;

    // Charlie/Velvet grazing-angle fuzz sheen (illuminates fold edges)
    float NdotV = max(dot(N, V), 0.0);
    float fresnel = pow(1.0 - NdotV, mix(2.2, 3.6, 1.0 - uFuzz));
    float sheenTerm = fresnel * (uFuzz * 0.62 + uSheen * 0.34) * (0.45 + 0.55 * diff1);

    // Subsurface / backlit translucency when light passes through fabric folds
    float backDot = max(0.0, dot(V, -L1));
    float thinness = (1.0 - uOpacity * 0.55) * uTranslucency;
    float sss = (pow(backDot, 2.0) * 0.55 + (1.0 - abs(NdotL1)) * 0.35) * thinness;
    // Extra window backlighting glow
    float windowGlow = uBacklightStrength * uTranslucency * (0.35 + 0.65 * (1.0 - ao * 0.35));

    vec3 baseAlbedo = uColor * pat.x * vStrandShade * hemGrad;
    // Silk/velvet tinted specular sheen
    vec3 sheenColor = mix(baseAlbedo * 1.45 + vec3(0.18), vec3(1.0), 0.35);
    vec3 specTint = mix(vec3(1.0), baseAlbedo + vec3(0.45), 0.38);

    vec3 lighting =
      uAmbientColor * ao * 0.78 +
      uKeyColor * diff1 * 0.92 +
      uFillColor * diff2 * 0.48;

    vec3 color = baseAlbedo * lighting;
    color += specTint * (spec * uKeyColor + spec2 * uFillColor);
    color += sheenColor * sheenTerm * (uKeyColor * 0.8 + uFillColor * 0.5);
    color += baseAlbedo * (sss * uKeyColor + windowGlow * vec3(0.95, 0.98, 1.0));

    // Damask raised pattern extra sheen
    if (uPattern == 4) {
      float raised = smoothstep(0.96, 1.08, pat.x);
      color += baseAlbedo * raised * uSheen * 0.22 * diff1;
    }

    // Interactive tactile shader ripple/highlight near pointer
    if (uPointerActive > 0.01) {
      float d = distance(vWorldPos, uPointerWorld);
      float halo = exp(-d * d * 2.2) * uPointerActive;
      float ring = smoothstep(0.18, 0.0, abs(d - 0.55)) * 0.35 * uPointerActive;
      color += (vec3(0.98, 0.82, 0.45) * 0.14) * (halo + ring);
    }

    // Subtle tone-softening so highlights stay creamy like studio fabric photography
    color = color / (color + vec3(0.85)) * 1.85;

    // Slight fresnel opacity boost at grazing fold edges for realistic sheer/organza curtains
    float finalAlpha = clamp(uOpacity + fresnel * (1.0 - uOpacity) * 0.42, 0.12, 1.0);

    gl_FragColor = vec4(color, finalAlpha);
  }
`;

export function createClothMaterial(): THREE.ShaderMaterial {
  const uniforms: ClothShaderUniforms = {
    uColor: { value: new THREE.Color('#0a7a70') },
    uOpacity: { value: 0.96 },
    uSheen: { value: 0.88 },
    uFuzz: { value: 0.35 },
    uRoughness: { value: 0.28 },
    uTranslucency: { value: 0.22 },
    uPattern: { value: 0 },
    uKeyLightDir: { value: new THREE.Vector3(0.55, 0.7, 0.65).normalize() },
    uFillLightDir: { value: new THREE.Vector3(-0.65, 0.35, 0.55).normalize() },
    uKeyColor: { value: new THREE.Color('#fff9f0') },
    uFillColor: { value: new THREE.Color('#dce8f5') },
    uAmbientColor: { value: new THREE.Color('#efeae2') },
    uBacklightStrength: { value: 0.0 },
    uPointerWorld: { value: new THREE.Vector3(0, 0, 0) },
    uPointerActive: { value: 0.0 },
    uTime: { value: 0.0 },
    uSlatMode: { value: 0.0 },
  };

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
  });
}
