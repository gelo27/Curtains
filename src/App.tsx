import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Feather,
  Hand,
  LayoutGrid,
  MoveHorizontal,
  Orbit,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Pin,
  Play,
  Repeat,
  RotateCcw,
  SlidersHorizontal,
  Wind,
} from 'lucide-react';
import {
  CurtainViewport,
  CurtainViewportHandle,
} from './components/CurtainViewport';
import {
  BackgroundMode,
  CURTAIN_STYLES,
  CurtainStyleId,
  InteractionTool,
  MATERIALS,
  MaterialId,
  QualityLevel,
  RodStyleMode,
  SWATCHES,
  SimState,
} from './engine/types';

type InspectorTab = 'styles' | 'fabric' | 'physics';

const INITIAL_STYLE = CURTAIN_STYLES[0];
const INITIAL_MAT = MATERIALS.find((m) => m.id === INITIAL_STYLE.mat) || MATERIALS[2];

export default function App() {
  const viewportRef = useRef<CurtainViewportHandle | null>(null);

  const stateRef = useRef<SimState>({
    styleId: INITIAL_STYLE.id,
    materialId: INITIAL_MAT.id,
    color: INITIAL_STYLE.defaultColor,
    width: INITIAL_STYLE.width,
    height: INITIAL_STYLE.height,
    fullness: INITIAL_STYLE.fullness,
    openRatio: 0,
    tieHeight: 0.58,
    opacity: INITIAL_MAT.opacity / 100,
    sheen: INITIAL_MAT.sheen / 100,
    pattern: INITIAL_MAT.pattern,
    bgMode: 'plaster',
    rodMode: 'iron',
    gravity: INITIAL_MAT.gravity,
    wind: 0.14,
    stiffness: INITIAL_MAT.stiff,
    iterations: 6,
    damping: INITIAL_MAT.damp,
    clothCollision: true,
    collisionThickness: 12,
    quality: 'med',
    tool: 'grab',
    paused: false,
    gustTimer: 0,
    gustStrength: 0,
  });

  // UI mirror state for responsive controls
  const [ui, setUi] = useState<SimState>({ ...stateRef.current });
  const [activeTab, setActiveTab] = useState<InspectorTab>('styles');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [orbitMode, setOrbitMode] = useState(false);
  const [autoOpenAnim, setAutoOpenAnim] = useState(false);
  const [stats, setStats] = useState({ fps: 60, nodes: 0, stepMs: 0 });
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 1800);
  }, []);

  const syncState = useCallback((patch: Partial<SimState>) => {
    Object.assign(stateRef.current, patch);
    setUi({ ...stateRef.current });
  }, []);

  const applyStyle = useCallback(
    (styleId: CurtainStyleId) => {
      const st = CURTAIN_STYLES.find((s) => s.id === styleId);
      if (!st) return;
      const mat = MATERIALS.find((m) => m.id === st.mat) || MATERIALS[0];

      syncState({
        styleId: st.id,
        color: st.defaultColor,
        width: st.width,
        height: st.height,
        fullness: st.fullness,
        openRatio: 0,
        materialId: mat.id,
        gravity: mat.gravity,
        stiffness: mat.stiff,
        damping: mat.damp,
        sheen: mat.sheen / 100,
        opacity: mat.opacity / 100,
        pattern: mat.pattern,
      });

      setAutoOpenAnim(false);
      viewportRef.current?.rebuild();
    },
    [syncState]
  );

  const applyMaterial = useCallback(
    (matId: MaterialId) => {
      const mat = MATERIALS.find((m) => m.id === matId);
      if (!mat) return;
      syncState({
        materialId: mat.id,
        gravity: mat.gravity,
        stiffness: mat.stiff,
        damping: mat.damp,
        sheen: mat.sheen / 100,
        opacity: mat.opacity / 100,
        pattern: mat.pattern,
      });
    },
    [syncState]
  );

  const handleOpenChange = useCallback(
    (val: number) => {
      setAutoOpenAnim(false);
      syncState({ openRatio: val / 100, paused: false });
      viewportRef.current?.updateOpenness();
    },
    [syncState]
  );

  useEffect(() => {
    if (!autoOpenAnim) return;
    let raf = 0;
    let start = performance.now();
    const startPhase = Math.acos(1 - 2 * Math.min(1, Math.max(0, stateRef.current.openRatio / 0.86)));

    const step = (now: number) => {
      const elapsed = (now - start) / 1000;
      // Smooth 4.5-second cycle between closed (0%) and open (86%)
      const wave = 0.5 * (1 - Math.cos(startPhase + elapsed * 1.4));
      const nextRatio = wave * 0.86;
      stateRef.current.openRatio = nextRatio;
      stateRef.current.paused = false;
      setUi((prev) => ({ ...prev, openRatio: nextRatio, paused: false }));
      viewportRef.current?.updateOpenness();
      raf = requestAnimationFrame(step);
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [autoOpenAnim]);

  const handleStatsUpdate = useCallback((fps: number, nodes: number, stepMs: number) => {
    setStats({ fps, nodes, stepMs });
  }, []);

  const activeStyleMeta = CURTAIN_STYLES.find((s) => s.id === ui.styleId) || CURTAIN_STYLES[0];

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#111318] text-stone-100 lg:overflow-hidden">
      {/* Top Studio Header */}
      <header className="flex items-center justify-between gap-4 px-4 sm:px-6 py-3 bg-[#151820] border-b border-white/[0.08] shrink-0 z-20">
        <div className="flex items-center gap-6 min-w-0">
          <span className="font-display text-xl sm:text-2xl font-bold tracking-tight text-stone-50 whitespace-nowrap shrink-0">
            Atelier Drapery
          </span>

          <div className="hidden md:flex items-center gap-2 text-xs text-stone-400 font-mono-num whitespace-nowrap">
            <span className="text-stone-200 font-medium">{activeStyleMeta.name}</span>
            <span aria-hidden="true">·</span>
            <span>{stats.fps} FPS</span>
            <span aria-hidden="true">·</span>
            <span>{stats.nodes} вузлів</span>
            <span aria-hidden="true">·</span>
            <span className="text-amber-300/90">{stats.stepMs.toFixed(1)} ms</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              stateRef.current.gustTimer = 1.4;
              stateRef.current.gustStrength = 920;
              if (stateRef.current.paused) syncState({ paused: false });
              showToast('Порив вітру');
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-stone-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Wind className="w-3.5 h-3.5 text-sky-300" />
            <span className="hidden sm:inline">Порив вітру</span>
          </button>

          <button
            type="button"
            onClick={() => {
              viewportRef.current?.rebuild();
              showToast('Симуляцію скинуто');
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-stone-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Скинути</span>
          </button>

          <button
            type="button"
            onClick={() => {
              viewportRef.current?.exportPng();
              showToast('Зображення збережено');
            }}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#e5a93c] hover:bg-[#eeb751] text-stone-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>PNG</span>
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="flex items-center justify-center p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-stone-300 transition-colors cursor-pointer"
            title={sidebarOpen ? 'Сховати панель' : 'Показати панель'}
            aria-label={sidebarOpen ? 'Сховати панель' : 'Показати панель'}
          >
            {sidebarOpen ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* 3D WebGL Viewport */}
        <main className="relative flex-1 min-h-[420px] sm:min-h-[500px] lg:min-h-0 bg-[#1a1c22] overflow-hidden">
          <CurtainViewport
            ref={viewportRef}
            stateRef={stateRef}
            orbitMode={orbitMode}
            onStatsUpdate={handleStatsUpdate}
            onPinToggleMessage={showToast}
          />

          {/* Top-left Interactive Toolbar (solid/rgba surface, no backdrop-blur over WebGL) */}
          <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2 pointer-events-auto">
            <div className="flex items-center bg-[#151820]/95 border border-white/10 rounded-lg p-1 shadow-lg">
              {(
                [
                  { id: 'grab', label: 'Тягнути', icon: Hand },
                  { id: 'brush', label: 'Помах', icon: Feather },
                  { id: 'pin', label: 'Закріпити', icon: Pin },
                ] as Array<{ id: InteractionTool; label: string; icon: typeof Hand }>
              ).map(({ id, label, icon: Icon }) => {
                const active = !orbitMode && ui.tool === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setOrbitMode(false);
                      syncState({ tool: id });
                    }}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#e5a93c] text-stone-950 font-semibold'
                        : 'text-stone-300 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setOrbitMode((v) => !v)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium shadow-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                orbitMode
                  ? 'bg-[#e5a93c] border-[#e5a93c] text-stone-950 font-semibold'
                  : 'bg-[#151820]/95 border-white/10 text-stone-200 hover:bg-[#1e222d]'
              }`}
            >
              <Orbit className="w-3.5 h-3.5" />
              <span>3D Огляд</span>
            </button>

            {orbitMode && (
              <button
                type="button"
                onClick={() => {
                  viewportRef.current?.resetCamera();
                  setOrbitMode(false);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#151820]/95 border border-white/10 text-xs font-medium text-stone-200 hover:bg-[#1e222d] shadow-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Вирівняти вид</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => syncState({ paused: !ui.paused })}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#151820]/95 border border-white/10 text-xs font-medium text-stone-200 hover:bg-[#1e222d] shadow-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {ui.paused ? (
                <>
                  <Play className="w-3.5 h-3.5 text-amber-400" />
                  <span>Продовжити</span>
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Пауза</span>
                </>
              )}
            </button>
          </div>

          {/* Bottom Bar: Quick Open + Hint */}
          <div className="absolute bottom-3 left-3 right-3 z-10 flex flex-col sm:flex-row items-center justify-between gap-2 pointer-events-none">
            {activeStyleMeta.supportsOpen ? (
              <div className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-[#151820]/95 border border-white/10 shadow-lg w-full sm:w-auto">
                <MoveHorizontal className="w-4 h-4 text-[#e5a93c] shrink-0" />
                <span className="text-xs text-stone-300 whitespace-nowrap">Розсунути:</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(ui.openRatio * 100)}
                  onChange={(e) => handleOpenChange(Number(e.target.value))}
                  className="studio-slider w-28 sm:w-36"
                />
                <span className="text-xs font-mono-num text-[#e5a93c] w-9 text-right">
                  {Math.round(ui.openRatio * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setAutoOpenAnim((v) => !v)}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    autoOpenAnim
                      ? 'bg-[#e5a93c] border-[#e5a93c] text-stone-950 font-semibold'
                      : 'bg-white/[0.05] border-white/10 text-stone-200 hover:bg-white/[0.1]'
                  }`}
                  title="Автоматична анімація розсування точок кріплення"
                >
                  <Repeat className="w-3 h-3" />
                  <span>Анімація</span>
                </button>
              </div>
            ) : (
              <div />
            )}

            <div className="hidden md:flex items-center px-3 py-1.5 rounded-lg bg-[#151820]/85 border border-white/[0.07] text-[11px] text-stone-300">
              {orbitMode
                ? 'Обертайте камеру мишею · Колесо для зуму · Натисніть «Тягнути» для взаємодії з тканиною'
                : ui.tool === 'pin'
                  ? 'Тягніть золоту точку для переміщення кріплення · Клік по точці знімає фіксацію · Клік по тканині додає точку'
                  : 'Перетягуйте тканину мишею або торканням · Перейдіть у «Закріпити», щоб рухати точки кріплення'}
            </div>
          </div>

          {/* Toast */}
          {toast && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-xl bg-[#1a1e28] border border-amber-500/35 text-xs font-medium text-stone-100 shadow-2xl pointer-events-none">
              {toast}
            </div>
          )}
        </main>

        {/* Right Controls Inspector */}
        {sidebarOpen && (
          <aside className="w-full lg:w-[372px] xl:w-[396px] bg-[#151820] border-t lg:border-t-0 lg:border-l border-white/[0.08] flex flex-col min-h-0 shrink-0">
            <div className="grid grid-cols-3 border-b border-white/[0.08] bg-[#12141b] shrink-0">
              {(
                [
                  { id: 'styles', label: 'Фасон', icon: LayoutGrid },
                  { id: 'fabric', label: 'Тканина', icon: Palette },
                  { id: 'physics', label: 'Фізика', icon: SlidersHorizontal },
                ] as Array<{ id: InspectorTab; label: string; icon: typeof LayoutGrid }>
              ).map(({ id, label, icon: Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveTab(id)}
                    className={`py-3 text-xs font-semibold border-b-2 flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'text-[#e5a93c] border-[#e5a93c]'
                        : 'text-stone-400 hover:text-stone-200 border-transparent'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto custom-scroll p-4 space-y-5">
              {/* TAB 1: STYLES */}
              {activeTab === 'styles' && (
                <section className="space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-2.5">
                      <h2 className="text-xs font-semibold text-stone-300">
                        Каталог фасонів · {CURTAIN_STYLES.length} моделей
                      </h2>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {CURTAIN_STYLES.map((s) => {
                        const active = s.id === ui.styleId;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => applyStyle(s.id)}
                            className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#e5a93c]/15 border-[#e5a93c]/60 text-white'
                                : 'bg-white/[0.025] border-white/[0.08] text-stone-300 hover:bg-white/[0.06]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold truncate">{s.name}</span>
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/25"
                                style={{ backgroundColor: s.defaultColor }}
                              />
                            </div>
                            <div className="text-[11px] text-stone-400 mt-0.5 truncate">{s.sub}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
                    <h3 className="text-xs font-semibold text-stone-300">Геометрія та крій</h3>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="text-stone-300">Ширина карниза</span>
                        <span className="font-mono-num text-[#e5a93c]">{ui.width} px</span>
                      </div>
                      <input
                        type="range"
                        min={360}
                        max={820}
                        step={10}
                        value={ui.width}
                        onChange={(e) => {
                          syncState({ width: Number(e.target.value) });
                          viewportRef.current?.rebuild();
                        }}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="text-stone-300">Висота / Довжина</span>
                        <span className="font-mono-num text-[#e5a93c]">{ui.height} px</span>
                      </div>
                      <input
                        type="range"
                        min={200}
                        max={520}
                        step={10}
                        value={ui.height}
                        onChange={(e) => {
                          syncState({ height: Number(e.target.value) });
                          viewportRef.current?.rebuild();
                        }}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="text-stone-300">Коефіцієнт збірки</span>
                        <span className="font-mono-num text-[#e5a93c]">{ui.fullness.toFixed(1)}x</span>
                      </div>
                      <input
                        type="range"
                        min={1.0}
                        max={2.8}
                        step={0.1}
                        value={ui.fullness}
                        onChange={(e) => {
                          syncState({ fullness: Number(e.target.value) });
                          viewportRef.current?.rebuild();
                        }}
                        className="studio-slider w-full"
                      />
                    </div>

                    {activeStyleMeta.supportsTieHeight && (
                      <div>
                        <div className="flex justify-between text-xs mb-1.5">
                          <span className="text-stone-300">Висота підхвату</span>
                          <span className="font-mono-num text-[#e5a93c]">
                            {Math.round(ui.tieHeight * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={28}
                          max={82}
                          step={1}
                          value={Math.round(ui.tieHeight * 100)}
                          onChange={(e) => {
                            syncState({ tieHeight: Number(e.target.value) / 100 });
                            viewportRef.current?.rebuild();
                          }}
                          className="studio-slider w-full"
                        />
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* TAB 2: FABRIC & SCENE */}
              {activeTab === 'fabric' && (
                <section className="space-y-4">
                  <div>
                    <h2 className="text-xs font-semibold text-stone-300 mb-2.5">Матеріал тканини</h2>
                    <div className="grid grid-cols-2 gap-2">
                      {MATERIALS.map((m) => {
                        const active = m.id === ui.materialId;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => applyMaterial(m.id)}
                            className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#e5a93c]/15 border-[#e5a93c]/60 text-white'
                                : 'bg-white/[0.025] border-white/[0.08] text-stone-300 hover:bg-white/[0.06]'
                            }`}
                          >
                            <div className="text-xs font-semibold">{m.name}</div>
                            <div className="text-[11px] text-stone-400 mt-0.5 truncate">{m.desc}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-stone-300">Колір полотна</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={ui.color}
                          onChange={(e) => syncState({ color: e.target.value })}
                          className="w-7 h-7 rounded cursor-pointer bg-transparent border-0 p-0"
                        />
                        <span className="text-xs font-mono-num text-stone-300 uppercase">
                          {ui.color}
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-8 gap-1.5">
                      {SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => syncState({ color: hex })}
                          className={`w-full aspect-square rounded-lg border transition-transform hover:scale-110 cursor-pointer ${
                            ui.color.toLowerCase() === hex.toLowerCase()
                              ? 'border-[#e5a93c] ring-2 ring-[#e5a93c]/40'
                              : 'border-white/20'
                          }`}
                          style={{ backgroundColor: hex }}
                          title={hex}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="pt-4 border-t border-white/[0.08] space-y-3.5">
                    <h3 className="text-xs font-semibold text-stone-300">Шейдер та сцена</h3>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="text-stone-300">Щільність / Прозорість</span>
                        <span className="font-mono-num text-[#e5a93c]">
                          {Math.round(ui.opacity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={25}
                        max={100}
                        step={1}
                        value={Math.round(ui.opacity * 100)}
                        onChange={(e) => syncState({ opacity: Number(e.target.value) / 100 })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="text-stone-300">Шовковистий блиск</span>
                        <span className="font-mono-num text-[#e5a93c]">
                          {Math.round(ui.sheen * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={Math.round(ui.sheen * 100)}
                        onChange={(e) => syncState({ sheen: Number(e.target.value) / 100 })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div>
                      <span className="text-xs text-stone-300 block mb-1.5">Фон сцени</span>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'plaster', label: 'Стіна' },
                            { id: 'window', label: 'Вікно' },
                            { id: 'dark', label: 'Студія' },
                          ] as Array<{ id: BackgroundMode; label: string }>
                        ).map(({ id, label }) => {
                          const on = ui.bgMode === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => syncState({ bgMode: id })}
                              className={`py-1.5 px-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                                on
                                  ? 'bg-[#e5a93c]/20 border-[#e5a93c]/50 text-[#f6d083]'
                                  : 'bg-white/[0.04] border-white/10 text-stone-300 hover:bg-white/[0.08]'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <span className="text-xs text-stone-300 block mb-1.5">Карниз</span>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'iron', label: 'Кований' },
                            { id: 'brass', label: 'Латунь' },
                            { id: 'wood', label: 'Дерево' },
                          ] as Array<{ id: RodStyleMode; label: string }>
                        ).map(({ id, label }) => {
                          const on = ui.rodMode === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => syncState({ rodMode: id })}
                              className={`py-1.5 px-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                                on
                                  ? 'bg-[#e5a93c]/20 border-[#e5a93c]/50 text-[#f6d083]'
                                  : 'bg-white/[0.04] border-white/10 text-stone-300 hover:bg-white/[0.08]'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* TAB 3: PHYSICS */}
              {activeTab === 'physics' && (
                <section className="space-y-4">
                  <div className="space-y-3.5">
                    <h2 className="text-xs font-semibold text-stone-300">Параметри солвера Верле</h2>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="text-stone-300">Гравітація (вага тканини)</span>
                        <span className="font-mono-num text-[#e5a93c]">{ui.gravity}</span>
                      </div>
                      <input
                        type="range"
                        min={200}
                        max={1800}
                        step={20}
                        value={ui.gravity}
                        onChange={(e) => syncState({ gravity: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="text-stone-300">Постійний бриз</span>
                        <span className="font-mono-num text-[#e5a93c]">
                          {Math.round(ui.wind * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={Math.round(ui.wind * 100)}
                        onChange={(e) => syncState({ wind: Number(e.target.value) / 100 })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="text-stone-300">Жорсткість зв&apos;язків</span>
                        <span className="font-mono-num text-[#e5a93c]">
                          {ui.stiffness.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.35}
                        max={1.0}
                        step={0.01}
                        value={ui.stiffness}
                        onChange={(e) => syncState({ stiffness: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="text-stone-300">Ітерації релаксації</span>
                        <span className="font-mono-num text-[#e5a93c]">{ui.iterations}</span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={12}
                        step={1}
                        value={ui.iterations}
                        onChange={(e) => syncState({ iterations: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <span className="text-stone-300">Затухання повітря</span>
                        <span className="font-mono-num text-[#e5a93c]">
                          {ui.damping.toFixed(3)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.93}
                        max={0.996}
                        step={0.002}
                        value={ui.damping}
                        onChange={(e) => syncState({ damping: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>

                  <div className="pt-4 border-t border-white/[0.08] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-stone-300">Колізія тканини</h3>
                      <div className="flex items-center p-0.5 rounded-lg bg-[#12141b] border border-white/10">
                        <button
                          type="button"
                          onClick={() => syncState({ clothCollision: true })}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                            ui.clothCollision
                              ? 'bg-[#e5a93c] text-stone-950 font-semibold'
                              : 'text-stone-400 hover:text-stone-200'
                          }`}
                        >
                          Увімкнено
                        </button>
                        <button
                          type="button"
                          onClick={() => syncState({ clothCollision: false })}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                            !ui.clothCollision
                              ? 'bg-[#e5a93c] text-stone-950 font-semibold'
                              : 'text-stone-400 hover:text-stone-200'
                          }`}
                        >
                          Вимкнено
                        </button>
                      </div>
                    </div>

                    {ui.clothCollision && (
                      <div>
                        <div className="flex justify-between text-xs mb-1.5">
                          <span className="text-stone-300">Відступ колізії (товщина шарів)</span>
                          <span className="font-mono-num text-[#e5a93c]">
                            {ui.collisionThickness} px
                          </span>
                        </div>
                        <input
                          type="range"
                          min={5}
                          max={24}
                          step={1}
                          value={ui.collisionThickness}
                          onChange={(e) =>
                            syncState({ collisionThickness: Number(e.target.value) })
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    )}

                    <p className="text-xs text-stone-400 leading-relaxed">
                      Просторова хеш-сітка запобігає проходженню шарів штор (сваги, жабо, складки) одне крізь одне.
                    </p>
                  </div>

                  <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
                    <h3 className="text-xs font-semibold text-stone-300">Деталізація 3D-сітки</h3>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'low', label: 'Економ' },
                          { id: 'med', label: 'Баланс' },
                          { id: 'high', label: 'Ультра' },
                        ] as Array<{ id: QualityLevel; label: string }>
                      ).map(({ id, label }) => {
                        const on = ui.quality === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => {
                              syncState({ quality: id });
                              viewportRef.current?.rebuild();
                            }}
                            className={`py-1.5 px-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                              on
                                ? 'bg-[#e5a93c]/20 border-[#e5a93c]/50 text-[#f6d083]'
                                : 'bg-white/[0.04] border-white/10 text-stone-300 hover:bg-white/[0.08]'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs text-stone-400 leading-relaxed">
                      3D-симуляція Верле із суб-кроками та безперервним перерахунком згладжених вершинних нормалей, локальної оклюзії складок і анізотропного GLSL-шейдера тканини.
                    </p>
                  </div>
                </section>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
