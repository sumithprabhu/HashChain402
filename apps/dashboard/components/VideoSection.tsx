import { DEMO_VIDEO_URL } from "@/lib/site";

/** YouTube URL (watch, youtu.be, or embed) → embed URL; anything else is treated as a video file. */
function youtubeEmbed(url: string): string | undefined {
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/);
  return m ? `https://www.youtube-nocookie.com/embed/${m[1]}` : undefined;
}

export default function VideoSection() {
  const url = DEMO_VIDEO_URL.trim();
  const yt = url ? youtubeEmbed(url) : undefined;
  return (
    <div className="video-frame">
      {yt ? (
        <iframe src={yt} title="Hashchain402 demo video" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" loading="lazy" />
      ) : url ? (
        <video src={url} controls preload="metadata" />
      ) : (
        <div className="video-placeholder">
          <svg viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice" aria-hidden="true" className="video-art">
            <rect width="640" height="360" className="va-bg" />
            {Array.from({ length: 7 }, (_, i) => {
              const x = 40 + i * 86;
              return (
                <g key={i}>
                  {i > 0 && <line x1={x - 50} y1="290" x2={x} y2="290" className="va-link" strokeWidth="3" />}
                  <rect x={x} y="272" width="36" height="36" rx="8" className={i === 4 ? "va-hot" : "va-block"} />
                </g>
              );
            })}
          </svg>
          <div className="video-overlay">
            <span className="play" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="28" height="28">
                <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
              </svg>
            </span>
            <p className="video-title">Demo video coming soon</p>
            <p className="muted small">Until then, replay the last real Tachi Signet run on the demo page.</p>
          </div>
        </div>
      )}
    </div>
  );
}
