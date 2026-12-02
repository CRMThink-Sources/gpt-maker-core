'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** Rótulo de um nó: linha pequena em cima e linha grande embaixo. */
export type NodeLabel = readonly [small: string, big: string];

export interface RoutingMapLabels {
  /** Descrição do fluxo para leitores de tela, uma frase por etapa. */
  description: string;
  steps: readonly string[];
  zoneOpen: string;
  zoneOpenShort: string;
  zoneAreas: string;
  zoneAreasShort: string;
  customer: NodeLabel;
  connector: NodeLabel;
  reception: NodeLabel;
  person: NodeLabel;
  /** Atendentes de área, na ordem em que aparecem (o primeiro recebe o "token" animado). */
  areas: readonly NodeLabel[];
}

const PAD = 8;
const NODE_H = 60;
const TOP_Y = 112;
const BUS_Y = 214;
const AREAS_Y = 304;
const HEIGHT = 380;
/** Largura usada no primeiro render (servidor e antes de medir), para o diagrama nunca vir vazio. */
const DEFAULT_WIDTH = 640;
const NARROW = 520;

interface Layout {
  topW: number;
  top: number[];
  areaW: number;
  areas: number[];
  busFrom: number;
  busTo: number;
  narrow: boolean;
}

/** Posições dos nós para uma largura; puro para testar sem medir o DOM. */
export function layoutMap(width: number, areaCount: number): Layout {
  const narrow = width < NARROW;
  const topGap = narrow ? 8 : 18;
  const topW = Math.min(170, (width - 2 * PAD - 3 * topGap) / 4);
  const topStart = (width - (4 * topW + 3 * topGap)) / 2;
  const top = [0, 1, 2, 3].map((i) => topStart + topW / 2 + i * (topW + topGap));

  const gap = narrow ? 12 : 24;
  const areaW = Math.min(170, (width - 2 * PAD - (areaCount - 1) * gap) / areaCount);
  const areaStart = (width - (areaCount * areaW + (areaCount - 1) * gap)) / 2;
  const areas = Array.from(
    { length: areaCount },
    (_, i) => areaStart + areaW / 2 + i * (areaW + gap),
  );

  const xs = [...areas, top[2]!];
  return {
    topW,
    top,
    areaW,
    areas,
    busFrom: Math.min(...xs),
    busTo: Math.max(...xs),
    narrow,
  };
}

/** Largura estimada de um texto (sem medir o DOM): ~0,58 em por caractere. */
function estimateWidth(text: string, fontSize: number): number {
  return text.length * fontSize * 0.58;
}

/** `textLength` só quando o texto não cabe: o navegador comprime os glifos para caber na caixa. */
function fit(text: string, fontSize: number, max: number) {
  return estimateWidth(text, fontSize) > max
    ? { textLength: Math.max(max, 1), lengthAdjust: 'spacingAndGlyphs' as const }
    : {};
}

function Node({
  x,
  y,
  w,
  label,
  tone,
  compact,
}: {
  x: number;
  y: number;
  w: number;
  label: NodeLabel;
  tone: 'plain' | 'main' | 'area' | 'person';
  /** Tela estreita: fontes menores, para os nós de 60 px não estourarem. */
  compact: boolean;
}) {
  const fill = { plain: '#ffffff', main: '#ffd166', area: '#e8eefb', person: 'none' }[tone];
  const small = { plain: '#4a5568', main: '#6b5200', area: '#4a5568', person: '#dbe4f5' }[tone];
  const big = { plain: '#1a202c', main: '#3d2c00', area: '#1a202c', person: '#ffffff' }[tone];
  const smallSize = compact ? 10 : 13;
  const bigSize = compact ? 12 : 15;
  const room = w - 8;
  return (
    <g>
      <rect
        x={x - w / 2}
        y={y - NODE_H / 2}
        width={w}
        height={NODE_H}
        rx={10}
        fill={fill}
        stroke={tone === 'person' ? '#ffffff' : 'none'}
        strokeWidth={1.5}
        strokeDasharray={tone === 'person' ? '5 4' : undefined}
      />
      <text
        x={x}
        y={y - 9}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={smallSize}
        fill={small}
        {...fit(label[0], smallSize, room)}
      >
        {label[0]}
      </text>
      <text
        x={x}
        y={y + 12}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={bigSize}
        fontWeight={600}
        fill={big}
        {...fit(label[1], bigSize, room)}
      >
        {label[1]}
      </text>
    </g>
  );
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** Movimento reduzido: o diagrama aparece igual, só sem o "token" andando. */
function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia(REDUCED_MOTION).matches
    : false;
}

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/**
 * Mapa do roteamento (spec agent-team-guide, "Mapa de roteamento acessível"): cliente, GPTThink e
 * Recepção no canal; atendentes de área e consultor humano ao lado. O desenho é decorativo
 * (`aria-hidden`) e a lista `sr-only` conta o mesmo fluxo para leitores de tela. O primeiro render
 * é estático e com largura padrão: a medida real e a animação só entram depois de montar.
 */
export function RoutingMap({ labels }: { labels: RoutingMapLabels }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  // No servidor e na hidratação vale "reduzido" (diagrama estático); a animação só entra depois.
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    prefersReducedMotion,
    () => true,
  );
  const animate = !reducedMotion;

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Ao observar, o navegador já avisa a largura inicial: não é preciso medir à parte.
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? el.clientWidth);
      if (next > 0) setWidth(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const l = layoutMap(width, labels.areas.length);
  const main = l.top[2]!;
  const firstArea = l.areas[0]!;
  const tokenPath = `M${l.top[0]},${TOP_Y} L${l.top[1]},${TOP_Y} L${main},${TOP_Y} L${main},${BUS_Y} L${firstArea},${BUS_Y} L${firstArea},${AREAS_Y}`;
  const zoneH = HEIGHT - 244;
  const zoneOpen = l.narrow ? labels.zoneOpenShort : labels.zoneOpen;
  const zoneAreas = l.narrow ? labels.zoneAreasShort : labels.zoneAreas;

  return (
    <div ref={box} className="w-full">
      <svg
        data-testid="routing-map"
        aria-hidden="true"
        viewBox={`0 0 ${width} ${HEIGHT}`}
        width="100%"
        height={HEIGHT}
        style={{ display: 'block' }}
      >
        <defs>
          <marker
            id="tg-arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path
              d="M2 1L8 5L2 9"
              fill="none"
              stroke="#ffffff"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </marker>
        </defs>
        <rect
          x={PAD / 2}
          y={8}
          width={width - PAD}
          height={176}
          rx={14}
          fill="rgba(255,255,255,.07)"
          stroke="rgba(255,255,255,.28)"
        />
        <rect
          x={PAD / 2}
          y={236}
          width={width - PAD}
          height={zoneH}
          rx={14}
          fill="rgba(255,255,255,.04)"
          stroke="rgba(255,255,255,.28)"
          strokeDasharray="6 5"
        />
        <text
          x={PAD + 12}
          y={36}
          fontSize={14}
          fill="#dbe4f5"
          {...fit(zoneOpen, 14, width - 2 * (PAD + 12))}
        >
          {zoneOpen}
        </text>
        <text
          x={PAD + 12}
          y={HEIGHT - 24}
          fontSize={14}
          fill="#dbe4f5"
          {...fit(zoneAreas, 14, width - 2 * (PAD + 12))}
        >
          {zoneAreas}
        </text>

        {[0, 1].map((i) => (
          <line
            key={i}
            x1={l.top[i]! + l.topW / 2 + 2}
            y1={TOP_Y}
            x2={l.top[i + 1]! - l.topW / 2 - 4}
            y2={TOP_Y}
            stroke="#fff"
            strokeWidth={1.6}
            opacity={0.9}
            markerEnd="url(#tg-arrow)"
          />
        ))}
        <line
          x1={main + l.topW / 2 + 2}
          y1={TOP_Y}
          x2={l.top[3]! - l.topW / 2 - 4}
          y2={TOP_Y}
          stroke="#fff"
          strokeWidth={1.6}
          strokeDasharray="5 4"
          opacity={0.9}
          markerEnd="url(#tg-arrow)"
        />
        <path
          d={`M${main},${TOP_Y + NODE_H / 2} V${BUS_Y} M${l.busFrom},${BUS_Y} H${l.busTo}`}
          stroke="#fff"
          strokeWidth={1.6}
          fill="none"
          opacity={0.9}
        />
        {l.areas.map((x, i) => (
          <line
            key={i}
            x1={x}
            y1={BUS_Y}
            x2={x}
            y2={AREAS_Y - NODE_H / 2 - 3}
            stroke="#fff"
            strokeWidth={1.6}
            opacity={0.9}
            markerEnd="url(#tg-arrow)"
          />
        ))}

        {animate && (
          <circle r={7} fill="#ffd166" stroke="#0b3a6b" strokeWidth={2} data-testid="routing-token">
            <animateMotion
              dur="6s"
              repeatCount="indefinite"
              path={tokenPath}
              keyPoints="0;1;1"
              keyTimes="0;0.7;1"
              calcMode="linear"
            />
          </circle>
        )}

        <Node
          x={l.top[0]!}
          y={TOP_Y}
          w={l.topW}
          label={labels.customer}
          tone="plain"
          compact={l.narrow}
        />
        <Node
          x={l.top[1]!}
          y={TOP_Y}
          w={l.topW}
          label={labels.connector}
          tone="plain"
          compact={l.narrow}
        />
        <Node
          x={main}
          y={TOP_Y}
          w={l.topW}
          label={labels.reception}
          tone="main"
          compact={l.narrow}
        />
        <Node
          x={l.top[3]!}
          y={TOP_Y}
          w={l.topW}
          label={labels.person}
          tone="person"
          compact={l.narrow}
        />
        {labels.areas.map((label, i) => (
          <Node
            key={i}
            x={l.areas[i]!}
            y={AREAS_Y}
            w={l.areaW}
            label={label}
            tone="area"
            compact={l.narrow}
          />
        ))}
      </svg>
      <ol className="sr-only" aria-label={labels.description}>
        {labels.steps.map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
    </div>
  );
}
