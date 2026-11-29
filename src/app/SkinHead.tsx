import type { CSSProperties } from "react";

/** A player's head (face + hat layer) cut out of their skin picture. Draws a plain square when there is no skin. */
export function SkinHead({ id, v, size = 32 }: { id: string; v?: number; size?: number }) {
  if (v === undefined) return <span aria-hidden="true" className="inline-block shrink-0 rounded-sm bg-zinc-700" style={{ width: size, height: size }} />;
  const url = `/api/skin/${id}?v=${v}`;
  const layer = (x: string): CSSProperties => ({ position: "absolute", inset: 0, backgroundImage: `url(${url})`, backgroundSize: "800% 800%", backgroundPosition: `${x} 14.2857%`, imageRendering: "pixelated" });
  return (
    <span aria-hidden="true" className="relative inline-block shrink-0 overflow-hidden rounded-sm" style={{ width: size, height: size }}>
      <span style={layer("14.2857%")} /><span style={layer("71.4286%")} />
    </span>
  );
}
