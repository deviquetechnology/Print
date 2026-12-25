/**
 * Lightweight hero art (pure SVG + CSS). Shown on phones, low-power devices, reduced motion,
 * and on desktop until the 3D scene has loaded. Same look as the 3D hero: phone with the shop QR,
 * floating print pages and soft rings in the brand blues.
 */
const SIZE = 29;
const QR_PATH = (() => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const cells = [];
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const inFinder = (x < 8 && y < 8) || (x > SIZE - 9 && y < 8) || (x < 8 && y > SIZE - 9);
      if (!inFinder && rnd() > 0.52) cells.push(`M${x} ${y}h1v1h-1z`);
    }
  }
  return cells.join('');
})();

function Finder({ x, y }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="7" height="7" fill="#1442E1" />
      <rect x="1" y="1" width="5" height="5" fill="#fff" />
      <rect x="2" y="2" width="3" height="3" fill="#1442E1" />
    </g>
  );
}

function Page({ x, y, rotate, scale = 1, tint = '#ffffff' }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate}) scale(${scale})`}>
      <g>
        <rect x="3" y="5" width="74" height="100" rx="6" fill="rgba(27,85,245,.10)" />
        <rect width="74" height="100" rx="6" fill={tint} stroke="#D9E8FF" />
        <rect x="10" y="12" width="34" height="5" rx="2.5" fill="#1B55F5" />
        {[26, 36, 46, 56, 66].map((ly) => <rect key={ly} x="10" y={ly} width="54" height="4" rx="2" fill="#D9E8FF" />)}
      </g>
    </g>
  );
}

// Each layer is its own composited element: the float animation moves whole layers (transform only),
// so the SVG is painted once and never repainted while it moves.
const VB = '0 0 420 460';
const layer = 'absolute inset-0 grid place-items-center';
const svgCls = 'h-full w-full max-w-[520px]';

export default function HeroStatic({ className = '' }) {
  return (
    <div className={`pointer-events-none absolute inset-0 ${className}`} aria-hidden="true">
      <div className={layer}>
        <svg viewBox={VB} className={svgCls}>
          <circle cx="220" cy="230" r="168" fill="none" stroke="#8EBEFF" strokeWidth="1.5" />
          <circle cx="220" cy="230" r="205" fill="none" stroke="#BCD7FF" strokeWidth="1" strokeDasharray="2 10" strokeLinecap="round" />
        </svg>
      </div>
      <div className={`${layer} anim-float`} style={{ animationDuration: '8s', animationDelay: '-2s' }}>
        <svg viewBox={VB} className={svgCls}>
          <Page x={52} y={70} rotate={-14} />
          <Page x={318} y={292} rotate={12} scale={0.85} />
          <Page x={64} y={316} rotate={18} scale={0.72} tint="#F4F8FF" />
          <Page x={330} y={60} rotate={-10} scale={0.62} />
        </svg>
      </div>
      <div className={`${layer} anim-float`} style={{ animationDuration: '6s' }}>
        <svg viewBox={VB} className={svgCls}>
          <g transform="translate(220 232) rotate(-6)">
            <rect x="-70" y="-136" width="140" height="272" rx="24" fill="rgba(15,27,61,.10)" transform="translate(6 10)" />
            <rect x="-70" y="-136" width="140" height="272" rx="24" fill="#0F1B3D" />
            <rect x="-63" y="-128" width="126" height="256" rx="18" fill="#F4F8FF" />
            <rect x="-22" y="-121" width="44" height="7" rx="3.5" fill="#0F1B3D" />
            <g transform="translate(-50 -96) scale(3.4482)">
              <rect width="29" height="29" rx="1" fill="#fff" />
              <path d={QR_PATH} fill="#1442E1" shapeRendering="crispEdges" />
              <Finder x={0} y={0} />
              <Finder x={22} y={0} />
              <Finder x={0} y={22} />
            </g>
            <rect x="-50" y="22" width="100" height="24" rx="8" fill="#1B55F5" />
            <rect x="-28" y="31" width="56" height="6" rx="3" fill="#BCD7FF" />
            <rect x="-36" y="60" width="72" height="8" rx="4" fill="#BCD7FF" />
            <rect x="-26" y="76" width="52" height="6" rx="3" fill="#D9E8FF" />
          </g>
        </svg>
      </div>
    </div>
  );
}
