/** Logo mark: three linked blocks (a hash chain), the newest one lit. Uses theme tokens. */
export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" className="lm-bg" />
      <g className="lm-link" strokeWidth="2" strokeLinecap="round">
        <line x1="10" y1="16" x2="13" y2="16" />
        <line x1="19" y1="16" x2="22" y2="16" />
      </g>
      <rect x="4" y="12.5" width="7" height="7" rx="2" className="lm-block" />
      <rect x="12.5" y="12.5" width="7" height="7" rx="2" className="lm-block" />
      <rect x="21" y="12.5" width="7" height="7" rx="2" className="lm-hot" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <LogoMark />
      <span>
        Hashchain<b>402</b>
      </span>
    </span>
  );
}
