/**
 * Hand-made hero illustration: layered hills at dusk, and a trail of linked stepping-stone
 * blocks (the hash chain) winding down the valley, each block carrying a small lantern.
 * Every colour comes from CSS tokens (see .scene-* in globals.css), so it follows the theme.
 */

// far → near: centre x, centre y, size
const BLOCKS: [number, number, number][] = [
  [742, 438, 10],
  [720, 452, 12],
  [738, 469, 14],
  [776, 488, 17],
  [798, 512, 20],
  [774, 540, 24],
  [720, 566, 28],
  [656, 594, 32],
  [596, 624, 36],
];

const STARS: [number, number, number][] = [
  [120, 250, 1.4], [260, 236, 1], [410, 282, 1.2], [560, 228, 1], [640, 300, 0.9], [880, 246, 1.3], [1000, 262, 1],
  [1120, 298, 1.1], [1260, 238, 1.4], [1360, 284, 1], [330, 320, 0.8], [1190, 330, 0.8], [70, 312, 1], [1420, 322, 0.9],
];

function Tree({ x, y, h }: { x: number; y: number; h: number }) {
  const w = h * 0.42;
  return (
    <g className="scene-tree">
      <path d={`M${x} ${y - h} L${x + w / 2} ${y - h * 0.45} L${x + w * 0.3} ${y - h * 0.45} L${x + w * 0.62} ${y} L${x - w * 0.62} ${y} L${x - w * 0.3} ${y - h * 0.45} L${x - w / 2} ${y - h * 0.45} Z`} />
    </g>
  );
}

export default function HeroScene() {
  return (
    <svg className="scene" viewBox="0 200 1440 440" preserveAspectRatio="xMidYMax slice" role="img" aria-label="Illustration: hills at dusk with a winding trail of linked, lantern-lit blocks, a hash chain">
      <defs>
        <linearGradient id="sky" x1="0" y1="200" x2="0" y2="470" gradientUnits="userSpaceOnUse">
          <stop offset="0" className="scene-sky0" />
          <stop offset="0.2" className="scene-sky0" />
          <stop offset="0.6" className="scene-sky1" />
          <stop offset="1" className="scene-sky2" />
        </linearGradient>
        <radialGradient id="glow">
          <stop offset="0" className="scene-glow0" />
          <stop offset="1" className="scene-glow1" />
        </radialGradient>
        <radialGradient id="sunglow">
          <stop offset="0" className="scene-sunglow0" />
          <stop offset="1" className="scene-glow1" />
        </radialGradient>
      </defs>

      <rect x="0" y="200" width="1440" height="440" fill="url(#sky)" />
      <g className="scene-stars">
        {STARS.map(([x, y, r]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />
        ))}
      </g>
      <circle cx="1010" cy="372" r="150" fill="url(#sunglow)" />
      <circle cx="1010" cy="372" r="46" className="scene-sun" />

      {/* far range */}
      <path
        className="scene-m1"
        d="M0 430 L60 396 L120 414 L215 336 L300 404 L360 382 L455 318 L545 398 L610 372 L690 410 L760 386 L850 330 L930 392 L1010 362 L1095 300 L1180 388 L1250 360 L1335 400 L1440 344 L1440 640 L0 640 Z"
      />
      {/* middle hills */}
      <path className="scene-m2" d="M0 468 C 140 424, 270 430, 390 462 S 600 438, 700 448 C 760 452, 800 452, 850 444 C 950 426, 1060 414, 1190 440 S 1380 468, 1440 456 L1440 640 L0 640 Z" />
      {/* near hills framing the valley */}
      <path className="scene-m3" d="M0 512 C 170 476, 370 470, 560 516 C 640 536, 676 584, 690 640 L0 640 Z" />
      <path className="scene-m3" d="M1440 498 C 1260 468, 1050 476, 905 522 C 846 542, 824 588, 836 640 L1440 640 Z" />

      {/* the trail */}
      <path className="scene-trail" d="M742 432 C 712 444, 708 460, 738 469 S 806 494, 798 512 S 746 548, 720 566 S 620 606, 590 640" />

      {/* chain links, then blocks with lanterns */}
      <g className="scene-links">
        {BLOCKS.slice(1).map(([x, y, s], i) => {
          const [px, py] = BLOCKS[i]!;
          return <line key={i} x1={px} y1={py} x2={x} y2={y} strokeWidth={Math.max(1.2, s / 9)} />;
        })}
      </g>
      {BLOCKS.map(([x, y, s], i) => (
        <g key={i}>
          <circle cx={x} cy={y - s * 0.95} r={s * 1.25} fill="url(#glow)" />
          <rect className="scene-block" x={x - s / 2} y={y - s * 0.4} width={s} height={s * 0.8} rx={s * 0.18} strokeWidth={Math.max(0.8, s / 16)} />
          <rect className="scene-block-top" x={x - s / 2} y={y - s * 0.4} width={s} height={s * 0.22} rx={s * 0.12} />
          <line className="scene-post" x1={x} y1={y - s * 0.4} x2={x} y2={y - s * 0.78} strokeWidth={Math.max(0.7, s / 22)} />
          <circle className="scene-lantern" cx={x} cy={y - s * 0.92} r={Math.max(1.6, s * 0.16)} />
        </g>
      ))}

      {/* foreground trees */}
      <Tree x={70} y={640} h={120} />
      <Tree x={128} y={640} h={86} />
      <Tree x={420} y={600} h={54} />
      <Tree x={462} y={604} h={40} />
      <Tree x={1010} y={606} h={58} />
      <Tree x={1300} y={640} h={130} />
      <Tree x={1368} y={640} h={96} />
      <Tree x={1196} y={630} h={64} />
    </svg>
  );
}
