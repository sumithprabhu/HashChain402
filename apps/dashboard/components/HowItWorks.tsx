/** "How it works": four steps from the owner's hash-based key down to per-call hash payments. */

function KeyTree() {
  return (
    <svg viewBox="0 0 64 64" className="hiw-icon" aria-hidden="true">
      <g className="hiw-line" strokeWidth="2" fill="none">
        <path d="M32 14 L18 30 M32 14 L46 30 M18 30 L11 46 M18 30 L25 46 M46 30 L39 46 M46 30 L53 46" />
      </g>
      <circle cx="32" cy="12" r="6" className="hiw-fill-ink" />
      <circle cx="18" cy="30" r="4.5" className="hiw-fill-soft" />
      <circle cx="46" cy="30" r="4.5" className="hiw-fill-soft" />
      <rect x="6" y="44" width="10" height="10" rx="2.5" className="hiw-fill-hot" />
      <rect x="20" y="44" width="10" height="10" rx="2.5" className="hiw-fill-soft" />
      <rect x="34" y="44" width="10" height="10" rx="2.5" className="hiw-fill-soft" />
      <rect x="48" y="44" width="10" height="10" rx="2.5" className="hiw-fill-soft" />
    </svg>
  );
}

function Slip() {
  return (
    <svg viewBox="0 0 64 64" className="hiw-icon" aria-hidden="true">
      <path d="M14 8 h28 l8 8 v40 h-36 z" className="hiw-fill-paper" strokeWidth="2" />
      <g className="hiw-line" strokeWidth="2.2" strokeLinecap="round">
        <line x1="20" y1="20" x2="38" y2="20" />
        <line x1="20" y1="28" x2="44" y2="28" />
        <line x1="20" y1="36" x2="34" y2="36" />
      </g>
      <circle cx="42" cy="46" r="7" className="hiw-fill-hot" />
      <rect x="39" y="43" width="6" height="6" rx="1.5" className="hiw-fill-paper-solid" />
    </svg>
  );
}

function Channel() {
  return (
    <svg viewBox="0 0 64 64" className="hiw-icon" aria-hidden="true">
      <rect x="8" y="26" width="48" height="30" rx="6" className="hiw-fill-ink" />
      <rect x="14" y="32" width="36" height="6" rx="3" className="hiw-fill-soft" />
      <rect x="14" y="42" width="22" height="6" rx="3" className="hiw-fill-hot" />
      <g className="hiw-line" strokeWidth="2.4" fill="none" strokeLinecap="round">
        <path d="M32 26 V18" />
      </g>
      <rect x="25" y="6" width="14" height="12" rx="3" className="hiw-fill-hot" />
    </svg>
  );
}

function Payments() {
  return (
    <svg viewBox="0 0 64 64" className="hiw-icon" aria-hidden="true">
      <g className="hiw-line" strokeWidth="2" strokeLinecap="round">
        <line x1="14" y1="32" x2="20" y2="32" />
        <line x1="30" y1="32" x2="36" y2="32" />
        <line x1="46" y1="32" x2="52" y2="32" />
      </g>
      <rect x="2" y="26" width="12" height="12" rx="3" className="hiw-fill-soft" />
      <rect x="20" y="26" width="10" height="12" rx="3" className="hiw-fill-soft" />
      <rect x="36" y="26" width="10" height="12" rx="3" className="hiw-fill-hot" />
      <rect x="52" y="26" width="10" height="12" rx="3" className="hiw-fill-ink" />
      <path d="M40 18 C 44 10, 52 10, 56 18" className="hiw-line" strokeWidth="2" fill="none" />
      <path d="M53 15 l3 3 l3 -4" className="hiw-line" strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M8 48 h48" className="hiw-line-soft" strokeWidth="2" strokeDasharray="2 4" strokeLinecap="round" />
    </svg>
  );
}

const STEPS = [
  {
    icon: <KeyTree />,
    title: "Owner hash-key",
    tag: "PQVault",
    body: "Funds sit in a vault whose owner key is a Merkle tree of one-time WOTS keys: hash-based, so a quantum computer cannot forge it.",
  },
  {
    icon: <Slip />,
    title: "Grant",
    tag: "1 tx",
    body: "The owner signs one slip with one leaf: the agent's budget, an expiry and a seller allow-list. Anyone can relay it.",
  },
  {
    icon: <Channel />,
    title: "Channel",
    tag: "1 tx",
    body: "On its first 402 the agent locks n × unitPrice in ChannelHub and publishes the end of its hash chain, the anchor hₙ.",
  },
  {
    icon: <Payments />,
    title: "Per-call hash payments",
    tag: "0 tx",
    body: "Call j reveals the value one step further back. The seller checks it by hashing forward, then settles many calls in one claim.",
  },
];

export default function HowItWorks() {
  return (
    <ol className="hiw" aria-label="How Hashchain402 works, in four steps">
      {STEPS.map((s, i) => (
        <li key={s.title} className={`hiw-step${i === 3 ? " hot" : ""}`}>
          <div className="hiw-top">
            <span className="hiw-n">{String(i + 1).padStart(2, "0")}</span>
            <span className="mono-label">{s.tag}</span>
          </div>
          {s.icon}
          <h3>{s.title}</h3>
          <p>{s.body}</p>
          {i < 3 && (
            <svg className="hiw-arrow" viewBox="0 0 40 16" aria-hidden="true">
              <path d="M2 8 H34 M28 2 L36 8 L28 14" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </li>
      ))}
    </ol>
  );
}
