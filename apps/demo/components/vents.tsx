import type { ReactNode } from 'react';

/** Where each worm stands, how tall it is, and how far it leans. */
const WORMS = [
  ...[
    [452, 70, -16],
    [470, 104, -10],
    [489, 82, -4],
    [506, 122, 2],
    [525, 94, 8],
    [543, 112, 14],
    [562, 74, 18],
  ],
  ...[
    [700, 62, -12],
    [716, 92, -5],
    [734, 76, 4],
    [751, 98, 10],
    [768, 60, 16],
  ],
] as const;

const MUSSELS = [
  [404, 268],
  [424, 274],
  [586, 272],
  [608, 266],
  [632, 274],
  [664, 270],
] as const;

/** A camera on a cable finds life at a hot spring on the sea floor. */
export function Vents(): ReactNode {
  return (
    <svg className="vents" viewBox="0 0 800 300" aria-hidden="true">
      <defs>
        <linearGradient id="water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1a2199" />
          <stop offset="1" stopColor="#0c0f4a" />
        </linearGradient>
        <radialGradient id="light" gradientUnits="userSpaceOnUse" cx="150" cy="92" r="500">
          <stop offset="0" stopColor="#ffe9a8" stopOpacity="0.6" />
          <stop offset="1" stopColor="#ffe9a8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="smoke" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#8f93d9" stopOpacity="0.75" />
          <stop offset="1" stopColor="#8f93d9" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path fill="url(#water)" d="M0 0H800V300H0z" />
      <path fill="#151b80" d="M0 214Q90 168 190 206T400 190 600 204 800 168V300H0z" />
      <path
        fill="url(#smoke)"
        d="M622 150C596 118 636 92 612 58 600 38 616 14 600 0H690C712 28 676 46 690 74 704 104 662 118 660 150z"
      />
      <path
        fill="url(#smoke)"
        d="M336 186C318 160 344 142 328 112 318 92 334 74 322 52H376C390 76 366 92 376 116 388 144 360 158 362 186z"
      />
      <path fill="#2a2f9e" d="M596 300L614 212 608 186 622 148H660L668 190 662 214 690 300z" />
      <path fill="#3a41c4" d="M596 300L614 212 608 186 622 148H634L628 188 634 216 622 300z" />
      <path fill="#2a2f9e" d="M312 300L326 236 322 212 334 184H363L370 214 366 238 388 300z" />
      <path fill="#3a41c4" d="M312 300L326 236 322 212 334 184H344L340 214 346 240 336 300z" />
      <path fill="url(#light)" d="M156 84L680 120 640 300H250L156 106z" />
      <g fill="none" strokeLinecap="round">
        {WORMS.map(([x, height, lean]) => (
          <g key={x}>
            <path
              stroke="#eceaff"
              strokeWidth="9"
              d={`M${x} 290Q${x} ${290 - height / 2} ${x + lean} ${284 - height}`}
            />
            <path
              stroke="#f0679f"
              strokeWidth="13"
              d={`M${x + lean} ${276 - height}L${x + lean * 1.25} ${262 - height}`}
            />
          </g>
        ))}
      </g>
      <path fill="#0a0c38" d="M0 262Q120 238 260 268T520 276 800 258V300H0z" />
      {MUSSELS.map(([x, y]) => (
        <ellipse key={x} cx={x} cy={y} rx="12" ry="7" fill="#e0a13a" />
      ))}
      <path stroke="#8f93d9" strokeWidth="2" d="M126 0V62" />
      <path
        fill="#eceaff"
        d="M96 62H156V70H96zM102 70H108V118H102zM144 70H150V118H144zM96 118H156V126H96z"
      />
      <path fill="#2b36d9" d="M112 80H140V108H112z" />
      <path fill="#ffd35c" d="M140 86L156 78V112L140 102z" />
    </svg>
  );
}
