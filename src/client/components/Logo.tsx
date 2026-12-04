import { useId } from "react";

/** Chimera mark: a stitched ghost with neck bolts. The eyes blink now and then (decorative, off for reduced motion). */
export function Logo({ size = 26 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#D3C3FA" />
          <stop offset="1" stopColor="#9478E6" />
        </linearGradient>
        <radialGradient id={`b${id}`} cx="0.5" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#2A2440" />
          <stop offset="1" stopColor="#131118" />
        </radialGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill={`url(#b${id})`} />
      <g className="logo-bolts">
        <rect x="6" y="17.6" width="3" height="2.6" rx="0.8" fill="#ECEAF2" />
        <rect x="23" y="17.6" width="3" height="2.6" rx="0.8" fill="#ECEAF2" />
      </g>
      <path d="M8.5 27V14.5a7.5 7.5 0 0 1 15 0V27l-2.5-1.9-2.5 1.9-2.5-1.9-2.5 1.9-2.5-1.9z" fill={`url(#g${id})`} />
      <path d="M11.2 10.6h9.6M13 9.4v2.4M16 9.1v2.4M19 9.4v2.4" stroke="#17151F" strokeWidth="1.1" strokeLinecap="round" />
      <g className="logo-eyes">
        <ellipse cx="13.3" cy="15.6" rx="1.5" ry="2" fill="#17151F" />
        <ellipse cx="18.7" cy="15.6" rx="1.5" ry="2" fill="#17151F" />
      </g>
      <path d="M14.4 20.4q1.6 1.1 3.2 0" stroke="#17151F" strokeWidth="1.1" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** Larger floating mascot for the landing page and empty states. */
export function GhostMascot({ size = 96 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  return (
    <div className="mascot" style={{ width: size, height: size * 1.15 }} aria-hidden="true">
      <svg className="mascot-body" viewBox="0 0 64 74" width={size} height={size * 1.15}>
        <defs>
          <linearGradient id={`m${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#EEE8FF" />
            <stop offset="0.6" stopColor="#C2AEF7" />
            <stop offset="1" stopColor="#8F72E0" stopOpacity="0.85" />
          </linearGradient>
        </defs>
        <rect x="4" y="36" width="7" height="6" rx="2" fill="#ECEAF2" />
        <rect x="53" y="36" width="7" height="6" rx="2" fill="#ECEAF2" />
        <path d="M11 68V30a21 21 0 0 1 42 0v38l-7-5-7 5-7-5-7 5-7-5z" fill={`url(#m${id})`} />
        <path d="M18 19h28M22 16v6M28 15v6M34 15v6M40 16v6" stroke="#2A2440" strokeWidth="2" strokeLinecap="round" />
        <g className="logo-eyes">
          <ellipse cx="25" cy="32" rx="3.6" ry="4.8" fill="#1B1824" />
          <ellipse cx="39" cy="32" rx="3.6" ry="4.8" fill="#1B1824" />
          <circle cx="26.2" cy="30.4" r="1.1" fill="#ECEAF2" />
          <circle cx="40.2" cy="30.4" r="1.1" fill="#ECEAF2" />
        </g>
        <path d="M28 44q4 3 8 0" stroke="#1B1824" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      </svg>
      <span className="mascot-shadow" />
    </div>
  );
}

/** Corner cobweb. Purely decorative. */
export function Cobweb({ className = "" }: { className?: string }) {
  return (
    <svg className={`cobweb ${className}`} viewBox="0 0 120 120" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="0.8" strokeLinecap="round">
        <path d="M0 0L120 60M0 0L95 95M0 0L60 120M0 0L120 25M0 0L25 120" />
        <path d="M30 6Q24 18 6 30" />
        <path d="M60 12Q50 32 26 48Q16 54 12 60" />
        <path d="M92 18Q78 48 46 76Q34 86 18 92" />
        <path d="M116 34Q104 70 66 102Q52 112 34 116" />
      </g>
    </svg>
  );
}

/** A small bat silhouette for the landing sky. */
export function Bat({ className = "" }: { className?: string }) {
  return (
    <svg className={`bat ${className}`} viewBox="0 0 48 20" aria-hidden="true">
      <g className="bat-wings">
        <path
          fill="currentColor"
          d="M24 6c-1.3-2-3.4-2-4 0-2.8-3-7-4.3-11-2.8 1.6 1 2.4 2.4 2.6 4-2.4-.9-5.4-.6-7.6 1 2.4.4 4 1.6 4.8 3.4 2.6-1.8 6.6-1.8 9.2.4 1.6-2 4.4-2.4 6-.2 1.6-2.2 4.4-1.8 6 .2 2.6-2.2 6.6-2.2 9.2-.4.8-1.8 2.4-3 4.8-3.4-2.2-1.6-5.2-1.9-7.6-1 .2-1.6 1-3 2.6-4-4-1.5-8.2-.2-11 2.8-.6-2-2.7-2-4 0z"
        />
      </g>
    </svg>
  );
}
