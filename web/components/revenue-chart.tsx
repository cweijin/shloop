'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { date, rm } from '@/lib/format';
import type { Overview } from '@/lib/types';
import { Empty } from './ui';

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
  const path = points.reduce((line, p, i) => {
    if (i === 0) return 'M ' + p.x + ' ' + p.y;
    const a = points[i - 1],
      before = points[Math.max(0, i - 2)],
      after = points[Math.min(i + 1, points.length - 1)];
    const clamp = (n: number) => Math.max(Math.min(a.y, p.y), Math.min(Math.max(a.y, p.y), n));
    return (
      line +
      ' C ' +
      (a.x + (p.x - before.x) / 6) +
      ' ' +
      clamp(a.y + (p.y - before.y) / 6) +
      ' ' +
      (p.x - (after.x - a.x) / 6) +
      ' ' +
      clamp(p.y - (after.y - a.y) / 6) +
      ' ' +
      p.x +
      ' ' +
      p.y
    );
  }, '');
  const point = selected !== null ? points[selected] : undefined;
  const tickCount = Math.min(series.length, Math.max(2, Math.min(10, Math.floor((W - left - right) / 66))));
  const ticks = new Set(
    Array.from({ length: tickCount }, (_, i) =>
      Math.round((i * (series.length - 1)) / Math.max(1, tickCount - 1)),
    ),
  );
  return (
    <section className="panel chart">
      <div className="section-head">
        <h3>Revenue by day</h3>
        {point && selected !== null && (
          <span className="chart-value" aria-live="polite">
            {date(series[selected].date)} · {rm(series[selected].value)}
          </span>
        )}
      </div>
      <p className="section-caption">Last 30 days</p>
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
              Math.min(series.length - 1, Math.round(((x - left) / (W - left - right)) * (series.length - 1))),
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
            <stop offset="0%" stopColor="#536dc6" stopOpacity=".14" />
            <stop offset="100%" stopColor="#536dc6" stopOpacity="0" />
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
        <path
          d={path + ' L ' + points.at(-1)!.x + ' ' + base + ' L ' + points[0].x + ' ' + base + ' Z'}
          fill={'url(#' + id + ')'}
        />
        <path d={path} fill="none" stroke="#4b62ad" strokeWidth="1.7" vectorEffect="non-scaling-stroke" />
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
            <circle cx={point.x} cy={point.y} r="4" fill="#4860ad" stroke="white" strokeWidth="2" />
          </g>
        )}
      </svg>
    </section>
  );
}
