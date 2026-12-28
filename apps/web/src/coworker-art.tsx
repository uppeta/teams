import type { ReactNode } from "react";
import type { WorkKind } from "./coworkers";

/**
 * 工作的图：一种工作一张，只说明是哪一类、做到哪个阶段（排队 / 正在做 / 做完），
 * 不表示做了百分之几——Agent 不报步数。每张图由几块组成：做完的上色，正在做的那块闪动，还没做的是虚线。
 */
export type ArtStage = "queued" | "working" | "done";

const INK = "#23252b";
const WHITE = "#fff";
const GREY = "#d5d7dd";
const BLUE = "#2f6fb5";
const SKY = "#8fc1ea";
const YELLOW = "#f2b632";
const GREEN = "#4c9a6a";
const CORAL = "#e4684a";
const WINE = "#7d2438";

type Part = { x: number; y: number; w: number; h: number; rx?: number; art: ReactNode };
type Drawing = { ground: string; base?: ReactNode; parts: Part[]; tilt?: number };

const box = (x: number, y: number, w: number, h: number, fill: string, rx = 3) => (
  <rect x={x} y={y} width={w} height={h} rx={rx} fill={fill} />
);
const line = (x: number, y: number, w: number, fill = GREY, h = 5) => box(x, y, w, h, fill, 2.5);
const block = (x: number, y: number, w: number, h: number, fill: string, rx = 3): Part => ({
  x,
  y,
  w,
  h,
  rx,
  art: box(x, y, w, h, fill, rx),
});
const lines = (x: number, y: number, widths: readonly number[], fill = GREY): Part => ({
  x: x - 4,
  y: y - 6,
  w: Math.max(...widths) + 8,
  h: widths.length * 12 + 5,
  art: widths.map((w, i) => <g key={i}>{line(x, y + i * 12, w, fill)}</g>),
});
const range = (count: number) => Array.from({ length: count }, (_, i) => i);
const at = <T,>(list: readonly T[], i: number): T => list[i % list.length]!;

const drawings: Record<WorkKind, Drawing> = {
  poster: {
    ground: "#f3cdb9",
    base: box(38, 8, 124, 184, WINE),
    parts: [
      {
        x: 60,
        y: 26,
        w: 80,
        h: 80,
        rx: 40,
        art: (
          <>
            <circle cx="100" cy="66" r="38" fill={YELLOW} />
            <path d="M62 66a38 38 0 0 0 76 0z" fill={CORAL} />
          </>
        ),
      },
      block(56, 118, 88, 12, WHITE),
      block(66, 138, 68, 8, "#e9c9b4"),
      block(78, 160, 44, 18, WHITE, 9),
    ],
  },
  quotes: {
    ground: "#cbe0d1",
    base: range(3).map((i) => {
      const x = 5 + i * 65;
      const y = 40 - (i % 2) * 14;
      return (
        <g key={i}>
          {box(x, y, 60, 126, WHITE, 4)}
          {line(x + 8, y + 12, 30, INK, 6)}
          {range(4).map((j) => (
            <g key={j}>{line(x + 8, y + 30 + j * 13, j % 2 ? 28 : 44)}</g>
          ))}
        </g>
      );
    }),
    parts: range(3).map((i) =>
      block(13 + i * 65, 132 - (i % 2) * 14, 44, 22, at([BLUE, GREEN, CORAL], i)),
    ),
  },
  email: {
    ground: "#c6dbf1",
    base: (
      <>
        {box(36, 6, 128, 188, WHITE, 5)}
        {box(36, 6, 128, 16, "#e8eaee", 5)}
        {[CORAL, YELLOW, GREEN].map((fill, i) => (
          <circle key={fill} cx={46 + i * 10} cy="14" r="3" fill={fill} />
        ))}
      </>
    ),
    parts: [
      {
        x: 46,
        y: 30,
        w: 108,
        h: 46,
        art: (
          <>
            {box(46, 30, 108, 46, BLUE)}
            <path d="M46 76l34-30 22 18 18-12 34 24z" fill={SKY} />
          </>
        ),
      },
      lines(50, 90, [84, 100]),
      block(46, 116, 50, 40, YELLOW),
      block(104, 116, 50, 40, CORAL),
      block(70, 166, 60, 16, INK, 8),
    ],
  },
  mail: {
    ground: "#ecd3b5",
    base: range(3).map((i) => (
      <g key={i}>
        {box(6 + i * 65, 122, 58, 60, "#8a6a49", 4)}
        {box(6 + i * 65, 122, 58, 16, "#a78460", 4)}
      </g>
    )),
    parts: range(6).map((i): Part => {
      const x = 10 + (i % 3) * 65;
      const y = 88 - Math.floor(i / 3) * 42;
      return {
        x,
        y,
        w: 50,
        h: 30,
        art: (
          <>
            {box(x, y, 50, 30, WHITE)}
            <path
              d={`M${x} ${y + 2}l25 16 25-16`}
              fill="none"
              stroke={at([BLUE, CORAL, GREEN], i)}
              strokeWidth="2.4"
            />
          </>
        ),
      };
    }),
  },
  locks: {
    ground: "#c7d6ce",
    base: box(4, 16, 192, 168, "#262a31", 8),
    parts: range(6).map((i): Part => {
      const x = 16 + (i % 3) * 60;
      const y = 32 + Math.floor(i / 3) * 72;
      return {
        x,
        y,
        w: 48,
        h: 60,
        rx: 4,
        art: (
          <>
            {box(x, y, 48, 60, "#39404a", 4)}
            <path
              d={`M${x + 16} ${y + 29}v-6a8 8 0 0 1 16 0v6`}
              fill="none"
              stroke="#9be0b5"
              strokeWidth="3"
            />
            {box(x + 11, y + 28, 26, 18, "#9be0b5", 2)}
          </>
        ),
      };
    }),
  },
  ledger: {
    ground: "#c9e4d5",
    base: (
      <>
        {box(18, 6, 164, 188, WHITE, 4)}
        {box(18, 6, 164, 24, GREEN, 4)}
        <path d="M28 166h144" stroke={INK} strokeWidth="2" />
        {line(122, 175, 48, INK, 7)}
      </>
    ),
    parts: range(5).map((i): Part => {
      const y = 40 + i * 25;
      return {
        x: 28,
        y,
        w: 144,
        h: 18,
        art: (
          <>
            {line(32, y + 6, 54 + ((i * 6) % 20))}
            {line(130, y + 6, 38, i === 2 ? CORAL : INK, 6)}
          </>
        ),
      };
    }),
  },
  model: {
    ground: "#f3e2ad",
    base: (
      <>
        {box(6, 6, 188, 188, "#eceef2", 8)}
        {range(4).map((i) => (
          <path key={i} d={`M6 ${166 + i * 8}h188`} stroke="#cfd3db" />
        ))}
      </>
    ),
    // 奖杯：从底座往上一层层做出来
    parts: [
      block(56, 146, 88, 22, WINE),
      block(86, 116, 28, 30, "#c98a12", 2),
      block(66, 82, 68, 34, YELLOW, 14),
      block(50, 30, 100, 54, YELLOW, 6),
    ],
  },
  film: {
    ground: "#d8cbe8",
    base: (
      <>
        {box(6, 22, 188, 156, INK, 6)}
        {range(9).map((i) => (
          <g key={i}>
            {box(14 + i * 20.5, 27, 10, 7, "#fff8", 1.5)}
            {box(14 + i * 20.5, 166, 10, 7, "#fff8", 1.5)}
          </g>
        ))}
      </>
    ),
    parts: range(6).map((i): Part => {
      const x = 14 + (i % 3) * 59;
      const y = 42 + Math.floor(i / 3) * 60;
      return {
        x,
        y,
        w: 54,
        h: 54,
        art: (
          <>
            {box(x, y, 54, 54, at([WINE, BLUE, YELLOW, CORAL, GREEN, SKY], i))}
            {i % 2 ? (
              <path d={`M${x} ${y + 54}l20-26 14 14 8-8 12 20z`} fill="#fff9" />
            ) : (
              <circle cx={x + 27} cy={y + 26} r="13" fill="#fff9" />
            )}
          </>
        ),
      };
    }),
  },
  calendar: {
    ground: "#f8d0c1",
    base: (
      <>
        {box(6, 14, 188, 172, WHITE, 8)}
        {box(6, 14, 188, 26, CORAL, 8)}
        {range(15).map((i) => (
          <g key={i}>{box(13 + (i % 5) * 35.5, 50 + Math.floor(i / 5) * 45, 31, 39, "#f1f2f5")}</g>
        ))}
      </>
    ),
    parts: [1, 4, 6, 8, 11, 13].map((cell, i) =>
      block(
        13 + (cell % 5) * 35.5,
        50 + Math.floor(cell / 5) * 45,
        31,
        39,
        at([WINE, BLUE, YELLOW, GREEN, CORAL, BLUE], i),
      ),
    ),
  },
  shots: {
    ground: "#c8e3e3",
    base: range(6).map((i) => (
      <g key={i}>
        {box(6 + (i % 2) * 98, 4 + Math.floor(i / 2) * 65, 90, 58, WHITE, 4)}
        {box(6 + (i % 2) * 98, 4 + Math.floor(i / 2) * 65, 90, 9, "#e3e5ea", 4)}
      </g>
    )),
    parts: range(6).map((i): Part => {
      const x = 11 + (i % 2) * 98;
      const y = 18 + Math.floor(i / 2) * 65;
      return {
        x,
        y,
        w: 80,
        h: 39,
        art: (
          <>
            {box(x, y, 34, 39, at([BLUE, YELLOW, WINE, GREEN, CORAL], i), 2)}
            {line(x + 40, y + 4, 34, INK)}
            {line(x + 40, y + 15, 26)}
            <circle cx={x + 71} cy={y + 32} r="9" fill={GREEN} />
            <path
              d={`M${x + 67} ${y + 32}l3 3 5-6`}
              fill="none"
              stroke={WHITE}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </>
        ),
      };
    }),
  },
  chart: {
    ground: "#c6dbf1",
    base: (
      <>
        {box(4, 20, 192, 160, WHITE, 8)}
        {line(18, 34, 64, INK, 8)}
        <path d="M14 166h172" stroke={INK} strokeWidth="2" />
      </>
    ),
    parts: [30, 46, 38, 64, 58, 84, 96].map((h, i) =>
      block(20 + i * 24, 164 - h, 16, h, i === 6 ? CORAL : BLUE, 2),
    ),
  },
  brand: {
    ground: "#e5d8c2",
    base: box(6, 22, 188, 156, WHITE, 5),
    parts: [
      {
        x: 16,
        y: 32,
        w: 84,
        h: 84,
        art: (
          <>
            {box(16, 32, 84, 84, INK)}
            <circle cx="58" cy="74" r="22" fill="none" stroke={WHITE} strokeWidth="11" />
          </>
        ),
      },
      block(108, 32, 76, 38, YELLOW),
      lines(114, 86, [64, 48], INK),
      block(16, 126, 80, 42, BLUE),
      block(104, 126, 80, 42, CORAL),
    ],
  },
  draft: {
    ground: "#f1d2d7",
    tilt: -2,
    base: box(30, 6, 140, 188, WHITE, 4),
    parts: [
      block(46, 24, 92, 12, INK),
      lines(48, 56, [102, 96, 70]),
      {
        x: 44,
        y: 94,
        w: 112,
        h: 40,
        art: (
          <>
            {line(48, 100, 98)}
            {line(48, 112, 58)}
            {line(48, 124, 84)}
            <path d="M108 114q12-10 24 0t20-2" fill="none" stroke={CORAL} strokeWidth="2.6" />
          </>
        ),
      },
      lines(48, 148, [102, 90, 40]),
    ],
  },
  sources: {
    ground: "#eadcc0",
    base: (
      <>
        <g transform="rotate(-7 76 84)">{box(22, 14, 110, 142, "#f7f5f0", 4)}</g>
        {box(58, 26, 114, 160, WHITE, 4)}
        {line(70, 40, 74, INK, 8)}
        {[82, 94, 126, 138].map((y, i) => (
          <g key={y}>{line(70, y, i % 2 ? 66 : 88)}</g>
        ))}
      </>
    ),
    parts: [
      block(70, 58, 88, 14, YELLOW),
      block(70, 106, 88, 12, YELLOW),
      block(70, 154, 60, 14, YELLOW),
    ],
  },
  dispatch: {
    ground: "#f3e2ad",
    base: (
      <>
        {box(0, 6, 200, 188, "#1d2b45", 10)}
        {box(14, 80, 42, 40, YELLOW, 6)}
        {line(21, 90, 28, INK)}
        {line(21, 101, 20, INK)}
        {range(4).map((i) => (
          <path
            key={i}
            d={`M56 100C100 100 90 ${31 + i * 46} 132 ${31 + i * 46}`}
            fill="none"
            stroke="#5b6a86"
            strokeWidth="3"
          />
        ))}
      </>
    ),
    parts: range(4).map((i) =>
      block(132, 15 + i * 46, 54, 32, at([SKY, CORAL, YELLOW, GREEN], i), 6),
    ),
  },
  code: {
    ground: "#c9cfda",
    base: (
      <>
        {box(8, 26, 184, 148, "#1f2329", 8)}
        {box(8, 26, 184, 18, "#30353d", 8)}
        {[CORAL, YELLOW, GREEN].map((fill, i) => (
          <circle key={fill} cx={20 + i * 12} cy="35" r="3.5" fill={fill} />
        ))}
      </>
    ),
    parts: [
      [0, 60],
      [14, 96],
      [14, 74],
      [28, 88],
      [28, 60],
      [0, 28],
    ].map(([indent = 0, w = 0], i): Part => ({
      x: 20 + indent,
      y: 52 + i * 19,
      w: w + 12,
      h: 14,
      art: line(24 + indent, 56 + i * 19, w, i % 3 ? "#aeb6c2" : SKY, 6),
    })),
  },
  board: {
    ground: "#dbe4bf",
    base: (
      <>
        {box(4, 18, 192, 164, "#f3f0ea", 6)}
        {range(3).map((i) => (
          <g key={i}>
            {box(12 + i * 61, 28, 54, 146, "#e4e0d6", 4)}
            {line(18 + i * 61, 35, 26, "#8b8778")}
          </g>
        ))}
      </>
    ),
    parts: range(6).map((i): Part => {
      const x = 17 + Math.floor(i / 2) * 61;
      const y = 50 + (i % 2) * 54;
      return {
        x,
        y,
        w: 44,
        h: 44,
        art: (
          <>
            {box(x, y, 44, 44, at([YELLOW, "#f7a8b8", "#9cd3e6", YELLOW, "#a9d8a0", "#c6a6e8"], i))}
            {line(x + 6, y + 10, 30, "#0005", 4)}
            {line(x + 6, y + 19, 22, "#0005", 4)}
          </>
        ),
      };
    }),
  },
};

const HIDDEN_GROUND = "#cfcdd3";

export function artGround(kind: WorkKind | "hidden"): string {
  return kind === "hidden" ? HIDDEN_GROUND : drawings[kind].ground;
}

export function WorkArt({ kind, stage }: { kind: WorkKind | "hidden"; stage: ArtStage }) {
  if (kind === "hidden")
    return (
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <path d="M30 34q70-26 140 0l16 146q-20 10-40 0t-46 2-44-1-42-1z" fill="#e9e7ea" />
        <path
          d="M58 32q-6 80-16 150M100 22q4 80 0 158M142 30q4 80 18 150"
          fill="none"
          stroke="#c9c6cc"
          strokeWidth="3"
        />
      </svg>
    );
  const { base, parts, tilt } = drawings[kind];
  const active = stage === "done" ? parts.length : stage === "queued" ? 0 : parts.length >> 1;
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true">
      <g {...(tilt ? { transform: `rotate(${tilt} 100 100)` } : {})}>
        {base}
        {parts.map(({ x, y, w, h, rx = 3, art }, i) =>
          i < active ? (
            <g key={i}>{art}</g>
          ) : (
            <rect
              key={i}
              className={
                i === active && stage === "working" ? "coworker-art-now" : "coworker-art-todo"
              }
              x={x}
              y={y}
              width={w}
              height={h}
              rx={rx}
            />
          ),
        )}
      </g>
    </svg>
  );
}
