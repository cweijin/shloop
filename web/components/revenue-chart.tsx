'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { date, rm } from '@/lib/format';
import type { Overview } from '@/lib/types';
import { Empty } from './ui';

const trendColors = { Up: '#21754a', Down: '#b13f41', Flat: '#657280' };

export function RevenueChart({ series }: { series: NonNullable<Overview['dailyRevenue']> }) {
  const id = useId();
  const canvas = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 900, height: 266 });
  const hasSeries = series.length > 0;
  useEffect(() => {
    const svg = canvas.current;
    if (!svg) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width, height });
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, [hasSeries]);
  const [selected, setSelected] = useState<number | null>(null);
  if (!series.length)
    return (
      <section className="panel chart">
        <h3>Revenue by day</h3>
        <Empty>Daily revenue hasn’t been reported yet.</Empty>
      </section>
    );
  const W = size.width,
    H = size.height,
    left = 54,
    right = 6,
    top = 12,
    bottom = 24;
  const step = Math.max(1, Math.ceil(Math.max(...series.map((p) => p.value)) / 4 / 50) * 50);
  const base = H - bottom;
  const points = series.map((d, i) => ({
    x: left + ((W - left - right) * i) / Math.max(1, series.length - 1),
    y: base - ((base - top) * d.value) / (step * 4),
  }));
  const segments = points.slice(1).map((end, i) => {
    const start = points[i],
      before = points[Math.max(0, i - 1)],
      after = points[Math.min(i + 2, points.length - 1)];
    const clampY = (y: number) => Math.max(Math.min(start.y, end.y), Math.min(Math.max(start.y, end.y), y));
    const x1 = start.x + (end.x - before.x) / 6,
      y1 = clampY(start.y + (end.y - before.y) / 6),
      x2 = end.x - (after.x - start.x) / 6,
      y2 = clampY(end.y - (after.y - start.y) / 6);
    const delta = (Math.round(series[i + 1].value * 100) - Math.round(series[i].value * 100)) / 100;
    const trend = delta > 0 ? 'Up' : delta < 0 ? 'Down' : 'Flat';
    return { curve: `C ${x1} ${y1} ${x2} ${y2} ${end.x} ${end.y}`, delta, trend } as const;
  });
  const area = `M ${points[0].x} ${points[0].y} ${segments.map((s) => s.curve).join(' ')} L ${points.at(-1)!.x} ${base} L ${points[0].x} ${base} Z`;
  const point = selected !== null ? points[selected] : undefined;
  const change = selected !== null ? segments[selected - 1] : undefined;
  const tickCount = Math.min(series.length, Math.max(2, Math.min(10, Math.floor((W - left - right) / 66))));
  const ticks = new Set(
    Array.from({ length: tickCount }, (_, i) =>
      Math.round((i * (series.length - 1)) / Math.max(1, tickCount - 1)),
    ),
  );
  return (
    <section className="panel chart">
      <div className="section-head chart-head">
        <h3>Revenue by day</h3>
        <span className="chart-legend">
          {Object.entries(trendColors).map(([label, color]) => (
            <span key={label}>
              <i aria-hidden="true" style={{ backgroundColor: color }} />
              {label}
            </span>
          ))}
        </span>
      </div>
      <p className="section-caption" aria-live="polite" aria-atomic="true">
        {point && selected !== null ? (
          <span className="chart-value">
            {date(series[selected].date)} · {rm(series[selected].value)}
            {change &&
              (change.trend === 'Flat' ? ' · No change' : ` · ${change.trend} ${rm(Math.abs(change.delta))}`)}
          </span>
        ) : (
          'Last 30 days'
        )}
      </p>
      <svg
        ref={canvas}
        viewBox={'0 0 ' + W + ' ' + H}
        role="img"
        aria-label="Daily revenue in Malaysian ringgit. Use left and right arrow keys to explore."
        tabIndex={0}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * W;
          setSelected(
            Math.max(
              0,
              Math.min(
                series.length - 1,
                Math.round(((x - left) / (W - left - right)) * (series.length - 1)),
              ),
            ),
          );
        }}
        onPointerLeave={() => setSelected(null)}
        onFocus={() => setSelected(0)}
        onBlur={() => setSelected(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            setSelected(
              Math.max(0, Math.min(series.length - 1, (selected ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))),
            );
          }
        }}
      >
        <title>
          Daily revenue, {date(series[0].date)} to {date(series[series.length - 1].date)}
        </title>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#788391" stopOpacity=".14" />
            <stop offset="100%" stopColor="#788391" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3, 4].map((i) => {
          const y = base - ((base - top) * i) / 4;
          return (
            <g key={i}>
              <line x1={left} x2={W - right} y1={y} y2={y} className="grid-line" />
              <text x={left - 7} y={y + 4} textAnchor="end">
                RM{(i * step).toLocaleString('en-MY')}
              </text>
            </g>
          );
        })}
        <path d={area} fill={'url(#' + id + ')'} />
        {segments.map(({ curve, trend }, i) => (
          <path
            key={series[i + 1].date}
            d={`M ${points[i].x} ${points[i].y} ${curve}`}
            fill="none"
            stroke={trendColors[trend]}
            strokeWidth="2.3"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {points.length === 1 && <circle cx={points[0].x} cy={points[0].y} r="3" fill={trendColors.Flat} />}
        {points.map(
          (p, i) =>
            ticks.has(i) && (
              <text
                className={i % 2 ? 'axis-alt' : ''}
                key={i}
                x={p.x}
                y={H - 4}
                textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}
              >
                {date(series[i].date)}
              </text>
            ),
        )}
        {point && (
          <g>
            <line x1={point.x} x2={point.x} y1={top} y2={base} stroke="#a8b1d1" strokeDasharray="3 3" />
            <circle
              cx={point.x}
              cy={point.y}
              r="4"
              fill={trendColors[change?.trend ?? 'Flat']}
              stroke="white"
              strokeWidth="2"
            />
          </g>
        )}
      </svg>
    </section>
  );
}
