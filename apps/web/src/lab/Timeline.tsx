import { useMemo } from 'react';
import type { TraceSample } from '@tunnelvision/sdk';
import { STEP_LABELS, type StepDef } from './scenario';
import { zoneSpans, type Span } from './zones';

const W = 1000;
const H = 74;
const BAR_Y = 14;
const BAR_H = 30;

const spanWords = (s: Span): string =>
  `${s.label ?? (s.kind === 'outage' ? 'No signal' : 'Weak signal')}: ${s.kind === 'outage' ? 'no signal' : 'weak signal'}, ${s.from} to ${s.to} s`;

/**
 * The trace as a bar: dead zones are hatched and dark, weak stretches are dotted, and a playhead
 * shows where the shared clock is. Each shaded stretch is also listed in words underneath, and the
 * rider's steps are numbered along the axis.
 */
export function Timeline({ trace, steps, t }: { trace: readonly TraceSample[]; steps: readonly StepDef[]; t: number }) {
  const duration = trace.length > 0 ? trace[trace.length - 1].t + 1 : 1;
  const spans = useMemo(() => zoneSpans(trace), [trace]);
  const x = (sec: number): number => (Math.min(Math.max(sec, 0), duration) / duration) * W;
  const ticks = useMemo(() => {
    const every = duration > 120 ? 30 : duration > 40 ? 10 : 5;
    return Array.from({ length: Math.floor(duration / every) + 1 }, (_, i) => i * every);
  }, [duration]);

  return (
    <figure className="rounded-2xl border border-ink-600 bg-ink-800 px-4 py-3">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-[84px] w-full"
        role="img"
        aria-label={`Trace timeline, ${duration} seconds. ${spans.length === 0 ? 'No dead zones.' : spans.map(spanWords).join('. ')}. Playhead at ${Math.round(t)} seconds.`}
      >
        <defs>
          <pattern id="tl-outage" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="8" height="8" fill="#0A0F18" />
            <line x1="0" y1="0" x2="0" y2="8" stroke="#F3F1EA" strokeWidth="3" />
          </pattern>
          <pattern id="tl-weak" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill="#1B2A3F" />
            <circle cx="4" cy="4" r="1.6" fill="#F2B33D" />
          </pattern>
        </defs>
        <rect x="0" y={BAR_Y} width={W} height={BAR_H} rx="6" fill="#1B2A3F" />
        {spans.map((s) => (
          <rect
            key={`${s.kind}-${s.from}`}
            x={x(s.from)}
            y={BAR_Y}
            width={Math.max(2, x(s.to) - x(s.from))}
            height={BAR_H}
            fill={s.kind === 'outage' ? 'url(#tl-outage)' : 'url(#tl-weak)'}
            stroke={s.kind === 'outage' ? '#F3F1EA' : '#F2B33D'}
            strokeWidth="1.5"
          />
        ))}
        {ticks.map((sec) => (
          <g key={sec}>
            <line x1={x(sec)} x2={x(sec)} y1={BAR_Y + BAR_H} y2={BAR_Y + BAR_H + 5} stroke="#F3F1EA" strokeOpacity="0.6" />
            <text x={x(sec)} y={BAR_Y + BAR_H + 17} textAnchor={sec === 0 ? 'start' : 'middle'} fontSize="12" fill="#F3F1EA" fillOpacity="0.75">
              {sec}s
            </text>
          </g>
        ))}
        {steps.map((s, i) => (
          <g key={s.id}>
            <circle cx={x(s.at)} cy={BAR_Y + BAR_H + 31} r="9" fill="#0E1622" stroke="#3CC6B4" strokeWidth="1.5" />
            <text x={x(s.at)} y={BAR_Y + BAR_H + 35} textAnchor="middle" fontSize="11" fontWeight="700" fill="#F3F1EA">
              {i + 1}
            </text>
          </g>
        ))}
        <g>
          <line x1={x(t)} x2={x(t)} y1="2" y2={BAR_Y + BAR_H + 6} stroke="#3CC6B4" strokeWidth="3" />
          <path d={`M ${x(t) - 7} 0 L ${x(t) + 7} 0 L ${x(t)} 11 Z`} fill="#3CC6B4" />
        </g>
      </svg>

      <figcaption className="mt-1 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm">
        <span className="num font-semibold">
          t = {Math.floor(t)} s <span className="font-normal text-paper/70">of {duration} s</span>
        </span>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-paper/80">
          {spans.length === 0 && <li>No dead zones in this trace</li>}
          {spans.map((s) => (
            <li key={`${s.kind}-${s.from}`}>
              <span aria-hidden="true">{s.kind === 'outage' ? '▨ ' : '∷ '}</span>
              <span className="num">
                {s.from}–{s.to} s
              </span>{' '}
              {s.label ? `${s.label} · ` : ''}
              {s.kind === 'outage' ? 'no signal' : 'weak signal'}
            </li>
          ))}
        </ul>
      </figcaption>
      <p className="mt-1 text-xs text-paper/60">
        Numbered circles are the rider&apos;s steps:{' '}
        {steps.map((s, i) => `${i + 1} ${STEP_LABELS[s.id].replace(/ \(.*\)/, '').toLowerCase()} at ${s.at} s`).join(' · ')}.
      </p>
    </figure>
  );
}
