export type CurtainStyleId =
  | 'empire'
  | 'straight'
  | 'overlapping'
  | 'pleat'
  | 'cafe'
  | 'sandglass'
  | 'french'
  | 'roller'
  | 'asymmetric'
  | 'italian'
  | 'vertical_blinds'
  | 'drapery'
  | 'london'
  | 'threads'
  | 'austrian'
  | 'japanese';

export type MaterialId =
  | 'linen'
  | 'velvet'
  | 'silk'
  | 'sheer'
  | 'damask'
  | 'bamboo'
  | 'woven';

export type PatternType =
  | 'none'
  | 'weave'
  | 'velvet'
  | 'sheer'
  | 'damask'
  | 'bamboo'
  | 'woven';

export type BackgroundMode = 'plaster' | 'window' | 'dark';
export type RodStyleMode = 'iron' | 'brass' | 'wood';
export type QualityLevel = 'low' | 'med' | 'high';
export type InteractionTool = 'grab' | 'brush' | 'pin';

export interface CurtainStyleDef {
  id: CurtainStyleId;
  name: string;
  sub: string;
  defaultColor: string;
  mat: MaterialId;
  width: number;
  height: number;
  fullness: number;
  supportsOpen: boolean;
  supportsTieHeight: boolean;
}

export interface MaterialDef {
  id: MaterialId;
  name: string;
  desc: string;
  gravity: number;
  stiff: number;
  damp: number;
  sheen: number;
  opacity: number;
  pattern: PatternType;
  roughness: number;
  fuzz: number;
  translucency: number;
}

export interface SimState {
  styleId: CurtainStyleId;
  materialId: MaterialId;
  color: string;
  width: number;
  height: number;
  fullness: number;
  openRatio: number;
  tieHeight: number;
  opacity: number;
  sheen: number;
  pattern: PatternType;
  bgMode: BackgroundMode;
  rodMode: RodStyleMode;
  gravity: number;
  wind: number;
  stiffness: number;
  iterations: number;
  damping: number;
  clothCollision: boolean;
  collisionThickness: number;
  quality: QualityLevel;
  tool: InteractionTool;
  paused: boolean;
  gustTimer: number;
  gustStrength: number;
}

export const CURTAIN_STYLES: CurtainStyleDef[] = [
  { id: 'empire', name: 'Імперський', sub: 'Empire', defaultColor: '#0a7a70', mat: 'silk', width: 680, height: 420, fullness: 1.9, supportsOpen: false, supportsTieHeight: false },
  { id: 'straight', name: 'Прямі штори', sub: 'Straight', defaultColor: '#7a7671', mat: 'linen', width: 650, height: 450, fullness: 1.85, supportsOpen: true, supportsTieHeight: false },
  { id: 'overlapping', name: 'Перехресні сваги', sub: 'Overlapping Swags', defaultColor: '#c79b57', mat: 'silk', width: 700, height: 400, fullness: 1.9, supportsOpen: false, supportsTieHeight: false },
  { id: 'pleat', name: 'Зі складками', sub: 'Pleat', defaultColor: '#1f3059', mat: 'velvet', width: 650, height: 430, fullness: 2.3, supportsOpen: true, supportsTieHeight: false },
  { id: 'cafe', name: 'Кафе', sub: 'Cafe Style', defaultColor: '#dcc09e', mat: 'linen', width: 610, height: 280, fullness: 2.0, supportsOpen: true, supportsTieHeight: false },
  { id: 'sandglass', name: 'Пісочний годинник', sub: 'Sandglass', defaultColor: '#1a2c50', mat: 'velvet', width: 440, height: 430, fullness: 2.0, supportsOpen: false, supportsTieHeight: true },
  { id: 'french', name: 'Французькі', sub: 'French', defaultColor: '#be95bf', mat: 'silk', width: 660, height: 390, fullness: 2.0, supportsOpen: false, supportsTieHeight: false },
  { id: 'roller', name: 'Ролет', sub: 'Roller Shade', defaultColor: '#a8a49e', mat: 'woven', width: 620, height: 410, fullness: 1.0, supportsOpen: true, supportsTieHeight: false },
  { id: 'asymmetric', name: 'Асиметричні', sub: 'Asymmetric Drapery', defaultColor: '#915258', mat: 'velvet', width: 660, height: 440, fullness: 2.0, supportsOpen: false, supportsTieHeight: false },
  { id: 'italian', name: 'Італійські', sub: 'Italian', defaultColor: '#485932', mat: 'linen', width: 670, height: 450, fullness: 2.0, supportsOpen: false, supportsTieHeight: true },
  { id: 'vertical_blinds', name: 'Вертикальні жалюзі', sub: 'Vertical Blinds', defaultColor: '#e4e2dd', mat: 'woven', width: 660, height: 420, fullness: 1.0, supportsOpen: true, supportsTieHeight: false },
  { id: 'drapery', name: 'Драпірування', sub: 'Drapery', defaultColor: '#c98e3e', mat: 'silk', width: 700, height: 420, fullness: 1.8, supportsOpen: false, supportsTieHeight: false },
  { id: 'london', name: 'Лондонська', sub: 'London', defaultColor: '#4b6136', mat: 'linen', width: 620, height: 380, fullness: 1.6, supportsOpen: false, supportsTieHeight: false },
  { id: 'threads', name: 'Нитяні (Кісея)', sub: 'Threads', defaultColor: '#9e8266', mat: 'linen', width: 650, height: 430, fullness: 1.0, supportsOpen: true, supportsTieHeight: false },
  { id: 'austrian', name: 'Австрійські', sub: 'Austrian', defaultColor: '#0b6b62', mat: 'damask', width: 650, height: 400, fullness: 2.1, supportsOpen: false, supportsTieHeight: false },
  { id: 'japanese', name: 'Японські панелі', sub: 'Japanese Panels', defaultColor: '#c89a60', mat: 'bamboo', width: 650, height: 420, fullness: 1.0, supportsOpen: true, supportsTieHeight: false },
];

export const MATERIALS: MaterialDef[] = [
  { id: 'linen', name: 'Льон', desc: 'Матовий, природне плетіння', gravity: 960, stiff: 0.88, damp: 0.985, sheen: 18, opacity: 97, pattern: 'weave', roughness: 0.85, fuzz: 0.25, translucency: 0.24 },
  { id: 'velvet', name: 'Оксамит', desc: 'Важкий, глибокий ворс', gravity: 1320, stiff: 0.92, damp: 0.979, sheen: 45, opacity: 100, pattern: 'velvet', roughness: 0.72, fuzz: 0.92, translucency: 0.05 },
  { id: 'silk', name: 'Шовк / Атлас', desc: 'Легкий, шовковистий блиск', gravity: 780, stiff: 0.83, damp: 0.988, sheen: 88, opacity: 96, pattern: 'none', roughness: 0.28, fuzz: 0.35, translucency: 0.22 },
  { id: 'sheer', name: 'Тюль / Органза', desc: 'Невагомий, напівпрозорий', gravity: 520, stiff: 0.76, damp: 0.990, sheen: 55, opacity: 56, pattern: 'sheer', roughness: 0.45, fuzz: 0.4, translucency: 0.85 },
  { id: 'damask', name: 'Жаккард', desc: 'Щільний рельєфний візерунок', gravity: 1180, stiff: 0.91, damp: 0.982, sheen: 52, opacity: 99, pattern: 'damask', roughness: 0.50, fuzz: 0.45, translucency: 0.08 },
  { id: 'bamboo', name: 'Бамбук', desc: 'Фактурні горизонтальні рейки', gravity: 1080, stiff: 0.96, damp: 0.980, sheen: 26, opacity: 99, pattern: 'bamboo', roughness: 0.68, fuzz: 0.10, translucency: 0.14 },
  { id: 'woven', name: 'Ролетна тканина', desc: 'Щільне архітектурне полотно', gravity: 1120, stiff: 0.97, damp: 0.980, sheen: 16, opacity: 98, pattern: 'woven', roughness: 0.78, fuzz: 0.15, translucency: 0.18 },
];

export const SWATCHES: string[] = [
  '#0a7a70', '#1f3059', '#c79b57', '#485932',
  '#be95bf', '#915258', '#7a7671', '#e4e2dd',
  '#dcc09e', '#2b2e36', '#8b3a3a', '#355e7d',
  '#c98e3e', '#5b4b6e', '#e8dfd1', '#1a4731',
];
