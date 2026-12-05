"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { formatCompactMoney, formatPeriodTick } from "@/lib/format";

/*
 * Gráficos en SVG propio (sin librerías). Reglas de la guía de visualización:
 * marcas finas (columnas ≤ 24px con punta redondeada de 4px y base recta, líneas
 * de 2px), separación de 2px en color de superficie entre segmentos, grilla en
 * hairline sólida, etiquetas selectivas, tooltip al pasar el mouse / tocar /
 * recorrer con flechas, y una vista de tabla en quien los usa.
 */

/**
 * Paleta categórica validada (scripts/validate_palette.js de la guía de dataviz,
 * modo claro sobre #ffffff). El ORDEN es parte de la validación: asignar por
 * posición fija de la entidad, nunca por ranking ni por lo que quede filtrado.
 * Los 3 primeros pasan incluso comparando todos contra todos.
 */
export const SERIES_COLORS = [
  "#257de0",
  "#f47230",
  "#00b894",
  "#f2a600",
  "#ee7fac",
  "#008a17",
  "#6a4ce2",
  "#ec4647",
] as const;

export function seriesColor(slot: number) {
  return SERIES_COLORS[Math.max(0, slot) % SERIES_COLORS.length];
}

const GRID = "var(--color-line)";
const BASELINE = "#c2c2c7";
const SURFACE = "var(--color-surface)";
const ACCENT = "var(--color-accent)";
const DEEMPHASIS = "#a1a1aa";

const PLOT_HEIGHT = 220;
const M = { top: 22, right: 12, bottom: 30, left: 64 };

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setWidth(Math.round(entry.contentRect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Ticks "lindos" desde 0 (1, 2, 2,5 o 5 × 10^n). */
function niceTicks(max: number, target = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  const ticks: number[] = [];
  for (let v = 0; v < max + step * 0.999; v += step) ticks.push(v);
  return ticks;
}

/** Columna con punta redondeada (4px) y base recta. */
function columnPath(x: number, y: number, w: number, h: number, rounded: boolean) {
  const r = rounded ? Math.min(4, w / 2, h) : 0;
  return [
    `M${x},${y + h}`,
    `L${x},${y + r}`,
    r ? `Q${x},${y} ${x + r},${y}` : "",
    `L${x + w - r},${y}`,
    r ? `Q${x + w},${y} ${x + w},${y + r}` : "",
    `L${x + w},${y + h}`,
    "Z",
  ].join(" ");
}

/** Cada cuántos meses poner etiqueta en X; siempre se etiqueta el último. */
function tickEvery(band: number) {
  return Math.max(1, Math.ceil(52 / Math.max(band, 1)));
}

/* ---------- Marco común: ejes, interacción y tooltip ---------- */

function useActiveIndex(count: number) {
  const [active, setActive] = useState<number | null>(null);
  const clamp = useCallback(
    (i: number) => Math.max(0, Math.min(count - 1, i)),
    [count]
  );
  const onKeyDown = (e: KeyboardEvent) => {
    if (count === 0) return;
    const cur = active ?? count - 1;
    const next =
      e.key === "ArrowLeft"
        ? cur - 1
        : e.key === "ArrowRight"
          ? cur + 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? count - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    setActive(clamp(next));
  };
  return { active, setActive, clamp, onKeyDown };
}

function ChartFrame({
  periods,
  ticks,
  yMax,
  width,
  active,
  onPointerIndex,
  onLeave,
  children,
  overlay,
}: {
  periods: string[];
  ticks: number[];
  yMax: number;
  width: number;
  active: number | null;
  onPointerIndex: (i: number) => void;
  onLeave: () => void;
  children: (geo: Geometry) => ReactNode;
  overlay?: (geo: Geometry) => ReactNode;
}) {
  const n = periods.length;
  const plotW = Math.max(0, width - M.left - M.right);
  const band = n > 0 ? plotW / n : 0;
  const geo: Geometry = {
    band,
    x: (i) => M.left + band * i + band / 2,
    y: (v) => M.top + PLOT_HEIGHT - (yMax > 0 ? (v / yMax) * PLOT_HEIGHT : 0),
    baseline: M.top + PLOT_HEIGHT,
  };
  const every = tickEvery(band);

  function indexFromEvent(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left - M.left;
    if (px < 0 || px > plotW) return null;
    return Math.max(0, Math.min(n - 1, Math.floor(px / band)));
  }

  return (
    <svg
      width={width}
      height={M.top + PLOT_HEIGHT + M.bottom}
      className="block touch-pan-y select-none"
      aria-hidden="true"
      onPointerMove={(e) => {
        const i = indexFromEvent(e);
        if (i !== null) onPointerIndex(i);
      }}
      onPointerDown={(e) => {
        const i = indexFromEvent(e);
        if (i !== null) onPointerIndex(i);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") onLeave();
      }}
    >
      {/* Banda del mes activo: el mes "se levanta" al pasar el mouse */}
      {active !== null && (
        <rect
          x={M.left + band * active}
          y={M.top}
          width={band}
          height={PLOT_HEIGHT}
          fill="var(--color-subtle)"
        />
      )}

      {/* Grilla horizontal y eje Y */}
      {ticks.map((t) => (
        <g key={t}>
          <line
            x1={M.left}
            x2={width - M.right}
            y1={geo.y(t)}
            y2={geo.y(t)}
            stroke={t === 0 ? BASELINE : GRID}
            strokeWidth={1}
            shapeRendering="crispEdges"
          />
          <text
            x={M.left - 8}
            y={geo.y(t)}
            dy="0.32em"
            textAnchor="end"
            className="fill-ink-3 text-[0.6875rem] tabular-nums"
          >
            {formatCompactMoney(t)}
          </text>
        </g>
      ))}

      {children(geo)}

      {/* Eje X: anclado al último mes para que el actual siempre tenga etiqueta */}
      {periods.map((p, i) => {
        if ((n - 1 - i) % every !== 0) return null;
        const isLast = i === n - 1;
        const tight = isLast && band / 2 + M.right < 24;
        return (
          <text
            key={p}
            x={tight ? width - 2 : geo.x(i)}
            y={geo.baseline + 18}
            textAnchor={tight ? "end" : "middle"}
            className={`text-[0.6875rem] tabular-nums ${
              active === i ? "fill-ink" : "fill-ink-3"
            }`}
          >
            {formatPeriodTick(p)}
          </text>
        );
      })}

      {overlay?.(geo)}
    </svg>
  );
}

type Geometry = {
  band: number;
  x: (i: number) => number;
  y: (v: number) => number;
  baseline: number;
};

function Tooltip({
  x,
  width,
  children,
}: {
  x: number;
  width: number;
  children: ReactNode;
}) {
  // Centrado sobre el mes, pero sin salirse del gráfico.
  const half = 88;
  const left = Math.max(half, Math.min(width - half, x));
  return (
    <div
      className="pointer-events-none absolute top-0 z-10 w-44 -translate-x-1/2 rounded-panel border border-line bg-surface px-3 py-2 text-xs shadow-float"
      style={{ left }}
    >
      {children}
    </div>
  );
}

/** Fila de tooltip: el valor manda, el nombre acompaña; clave con un trazo corto del color. */
export function TooltipRow({
  color,
  label,
  value,
  strong = false,
}: {
  color?: string;
  label: ReactNode;
  value: ReactNode;
  strong?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <span className="flex min-w-0 items-center gap-1.5 text-ink-3">
        {color && (
          <span
            aria-hidden="true"
            className="h-0.5 w-2.5 shrink-0 rounded-full"
            style={{ background: color }}
          />
        )}
        <span className="truncate">{label}</span>
      </span>
      <span
        className={`shrink-0 tabular-nums ${strong ? "font-medium text-ink" : "text-ink-2"}`}
      >
        {value}
      </span>
    </div>
  );
}

/* ---------- Columnas (apiladas) ---------- */

export type ColumnStack = {
  key: string | number;
  color: string;
  values: number[];
};

export function ColumnChart({
  periods,
  stacks,
  label,
  tooltip,
  describe,
}: {
  periods: string[];
  /** De abajo hacia arriba. */
  stacks: ColumnStack[];
  label: string;
  tooltip: (index: number) => ReactNode;
  /** Texto para lectores de pantalla del mes activo. */
  describe: (index: number) => string;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const n = periods.length;
  const totals = periods.map((_, i) =>
    stacks.reduce((acc, s) => acc + (s.values[i] ?? 0), 0)
  );
  const ticks = niceTicks(Math.max(0, ...totals));
  const yMax = ticks[ticks.length - 1];
  const { active, setActive, onKeyDown } = useActiveIndex(n);

  const maxIdx = totals.reduce((best, v, i) => (v > totals[best] ? i : best), 0);

  return (
    <div
      ref={ref}
      tabIndex={0}
      role="group"
      aria-label={`${label}. Usá las flechas para recorrer los meses.`}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
      className="relative rounded-control focus-visible:outline-2 focus-visible:outline-offset-4"
      style={{ minHeight: M.top + PLOT_HEIGHT + M.bottom }}
    >
      {width > 0 && n > 0 && (
        <ChartFrame
          periods={periods}
          ticks={ticks}
          yMax={yMax}
          width={width}
          active={active}
          onPointerIndex={setActive}
          onLeave={() => setActive(null)}
          overlay={(geo) => {
            // Etiquetas selectivas: el mes más alto y el actual (último). Una etiqueta
            // va solo si ninguna columna vecina bajo su ancho (~32px por lado) es más
            // alta, para no pisarla; si no entra, el valor queda en tooltip y tabla.
            const fits = (i: number) =>
              totals.every(
                (v, j) => j === i || Math.abs(j - i) * geo.band >= 32 || v <= totals[i]
              );
            const labelIdx = [maxIdx];
            if (
              n - 1 !== maxIdx &&
              Math.abs(n - 1 - maxIdx) * geo.band > 64 &&
              fits(n - 1)
            ) {
              labelIdx.push(n - 1);
            }
            return labelIdx.map((i) =>
              totals[i] > 0 ? (
                <text
                  key={`cap-${i}`}
                  x={Math.max(M.left + 24, Math.min(width - 28, geo.x(i)))}
                  y={geo.y(totals[i]) - 6}
                  textAnchor="middle"
                  className="fill-ink-2 text-[0.6875rem] font-medium tabular-nums"
                >
                  {formatCompactMoney(totals[i])}
                </text>
              ) : null
            );
          }}
        >
          {(geo) => {
            const barW = Math.max(2, Math.min(24, geo.band * 0.62));
            return periods.map((p, i) => {
              let acc = 0;
              const topStack = stacks.reduce<number>(
                (top, s, si) => ((s.values[i] ?? 0) > 0 ? si : top),
                -1
              );
              return (
                <g key={p}>
                  {stacks.map((s, si) => {
                    const v = s.values[i] ?? 0;
                    if (v <= 0) return null;
                    const yTop = geo.y(acc + v);
                    const yBottom = geo.y(acc);
                    const isFirst = acc === 0;
                    acc += v;
                    // 2px de superficie entre segmentos apilados.
                    const h = yBottom - yTop - (isFirst ? 0 : 2);
                    if (h <= 0.5) return null;
                    return (
                      <path
                        key={s.key}
                        d={columnPath(geo.x(i) - barW / 2, yTop, barW, h, si === topStack)}
                        fill={s.color}
                      />
                    );
                  })}
                </g>
              );
            });
          }}
        </ChartFrame>
      )}
      {width > 0 && active !== null && (
        <>
          <Tooltip x={M.left + (Math.max(0, width - M.left - M.right) / n) * (active + 0.5)} width={width}>
            {tooltip(active)}
          </Tooltip>
          <p className="sr-only" aria-live="polite">
            {describe(active)}
          </p>
        </>
      )}
    </div>
  );
}

/* ---------- Línea (un pago a lo largo del tiempo) ---------- */

export function LineChart({
  periods,
  values,
  color = ACCENT,
  label,
  tooltip,
  describe,
}: {
  periods: string[];
  /** null = ese mes no hubo cargo (bimestrales, altas/bajas). */
  values: (number | null)[];
  color?: string;
  label: string;
  tooltip: (index: number) => ReactNode;
  describe: (index: number) => string;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const n = periods.length;
  const ticks = niceTicks(Math.max(0, ...values.map((v) => v ?? 0)));
  const yMax = ticks[ticks.length - 1];
  const { active, setActive, onKeyDown } = useActiveIndex(n);

  const points = values
    .map((v, i) => (v === null ? null : { i, v }))
    .filter((p): p is { i: number; v: number } => p !== null);

  return (
    <div
      ref={ref}
      tabIndex={0}
      role="group"
      aria-label={`${label}. Usá las flechas para recorrer los meses.`}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
      className="relative rounded-control focus-visible:outline-2 focus-visible:outline-offset-4"
      style={{ minHeight: M.top + PLOT_HEIGHT + M.bottom }}
    >
      {width > 0 && n > 0 && (
        <ChartFrame
          periods={periods}
          ticks={ticks}
          yMax={yMax}
          width={width}
          active={active}
          onPointerIndex={setActive}
          onLeave={() => setActive(null)}
          overlay={(geo) => {
            if (active === null) return null;
            const v = values[active];
            return (
              <g>
                <line
                  x1={geo.x(active)}
                  x2={geo.x(active)}
                  y1={M.top}
                  y2={geo.baseline}
                  stroke={BASELINE}
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                {v !== null && (
                  <circle
                    cx={geo.x(active)}
                    cy={geo.y(v)}
                    r={5}
                    fill={color}
                    stroke={SURFACE}
                    strokeWidth={2}
                  />
                )}
              </g>
            );
          }}
        >
          {(geo) => {
            if (points.length === 0) return null;
            const line = points
              .map((p, k) => `${k === 0 ? "M" : "L"}${geo.x(p.i)},${geo.y(p.v)}`)
              .join(" ");
            const first = points[0];
            const last = points[points.length - 1];
            const area = `${line} L${geo.x(last.i)},${geo.baseline} L${geo.x(first.i)},${geo.baseline} Z`;
            const showAllDots = geo.band >= 14 || points.length <= 2;
            return (
              <g>
                <path d={area} fill={color} opacity={0.1} />
                <path
                  d={line}
                  fill="none"
                  stroke={color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {(showAllDots ? points : [last]).map((p) => (
                  <circle
                    key={p.i}
                    cx={geo.x(p.i)}
                    cy={geo.y(p.v)}
                    r={4}
                    fill={color}
                    stroke={SURFACE}
                    strokeWidth={2}
                  />
                ))}
              </g>
            );
          }}
        </ChartFrame>
      )}
      {width > 0 && active !== null && (
        <>
          <Tooltip x={M.left + (Math.max(0, width - M.left - M.right) / n) * (active + 0.5)} width={width}>
            {tooltip(active)}
          </Tooltip>
          <p className="sr-only" aria-live="polite">
            {describe(active)}
          </p>
        </>
      )}
    </div>
  );
}

/* ---------- Sparkline (solo la forma; escala propia) ---------- */

/**
 * Mide 7rem × 2rem: como ambos lados escalan con la raíz tipográfica, el viewBox
 * fijo no deforma la línea ni el punto final.
 */
export function Sparkline({
  values,
  highlight = false,
}: {
  values: (number | null)[];
  highlight?: boolean;
}) {
  const W = 112;
  const H = 32;
  const P = 4;
  const pts = values
    .map((v, i) => (v === null ? null : { i, v }))
    .filter((p): p is { i: number; v: number } => p !== null);
  if (pts.length === 0) return <span className="block h-8 w-28" />;
  const min = Math.min(...pts.map((p) => p.v));
  const max = Math.max(...pts.map((p) => p.v));
  const n = values.length;
  const x = (i: number) => (n <= 1 ? W / 2 : P + ((W - 2 * P) * i) / (n - 1));
  const y = (v: number) =>
    max === min ? H / 2 : H - P - ((H - 2 * P) * (v - min)) / (max - min);
  const d = pts.map((p, k) => `${k === 0 ? "M" : "L"}${x(p.i)},${y(p.v)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block h-8 w-28 shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <path
        d={d}
        fill="none"
        stroke={highlight ? ACCENT : DEEMPHASIS}
        strokeWidth={1.75}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={x(last.i)} cy={y(last.v)} r={3.5} fill={ACCENT} stroke={SURFACE} strokeWidth={1.5} />
    </svg>
  );
}
