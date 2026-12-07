// The room's mark (a spade in a red-to-blue gradient with two drops) and the branding printed on the felt.
// The felt's title, logo and room name come from the server (FELT_TITLE, FELT_LOGO, ROOM_NAME);
// anything the server leaves unset shows a placeholder.
import { useEffect, useId, useState } from "react";

interface Brand {
  roomName: string | null;
  feltTitle: string | null;
  /** "file": the server has an image; "none": no image; "placeholder": not set up yet. */
  logo: "file" | "none" | "placeholder";
}
const PLACEHOLDER = { roomName: "YOUR ROOM", feltTitle: "YOUR TITLE HERE" };

let brandLoad: Promise<Brand | null> | null = null;
function loadBrand() {
  brandLoad ??= fetch("/api/brand").then(r => (r.ok ? (r.json() as Promise<Brand>) : null)).catch(() => null);
  return brandLoad;
}
function useBrand() {
  const [brand, setBrand] = useState<Brand | null>(null);
  useEffect(() => {
    let live = true;
    loadBrand().then(b => live && setBrand(b ?? { roomName: null, feltTitle: null, logo: "placeholder" }));
    return () => { live = false; };
  }, []);
  return brand;
}

const SPADE = "M32 7C25 19 10 25 10 37c0 8 6.5 13 13.5 12 3-.4 5.3-2 6.5-4.3-.4 5-3 8.8-7 10.8h18c-4-2-6.6-5.8-7-10.8 1.2 2.3 3.5 3.9 6.5 4.3C47.5 50 54 45 54 37 54 25 39 19 32 7Z";

export function Logo({ size = 28, badge = true }: { size?: number; badge?: boolean }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff2d55" />
          <stop offset="1" stopColor="#2f7bff" />
        </linearGradient>
      </defs>
      {badge && <rect x="1" y="1" width="62" height="62" rx="15" fill="#0d1430" stroke="#26345f" strokeWidth="2" />}
      <path d={SPADE} fill={`url(#g${id})`} transform={badge ? "translate(6 6) scale(.81)" : undefined} />
      <path d="M50 8c-2.2 3.4-3.5 5.4-3.5 7a3.5 3.5 0 0 0 7 0c0-1.6-1.3-3.6-3.5-7Z" fill="#7fb0ff" transform={badge ? "translate(1 2)" : undefined} />
      <path d="M57 19c-1.5 2.3-2.4 3.6-2.4 4.7a2.4 2.4 0 0 0 4.8 0c0-1.1-.9-2.4-2.4-4.7Z" fill="#ff7a93" transform={badge ? "translate(-1 1)" : undefined} />
    </svg>
  );
}

/** Printed on the felt: the big title (with its logo) at the top, the spade mark and room name at the bottom. */
export function FeltMark() {
  const brand = useBrand();
  const [imgOk, setImgOk] = useState(true);
  if (!brand) return null; // Wait for the server's branding rather than flash the placeholders.
  return (
    <>
      <div className="felt-title" aria-hidden="true">
        {brand.logo === "file" && imgOk && <img src="/brand/logo" alt="" onError={() => setImgOk(false)} />}
        {brand.logo === "placeholder" && <div className="logo-slot">LOGO</div>}
        <span className={brand.feltTitle ? undefined : "placeholder"}>{brand.feltTitle ?? PLACEHOLDER.feltTitle}</span>
      </div>
      <div className="felt-mark" aria-hidden="true">
        <Logo badge={false} size={40} />
        <span>{brand.roomName ?? PLACEHOLDER.roomName}</span>
      </div>
    </>
  );
}
