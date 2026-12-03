import { SkinHead } from "./SkinHead.tsx";

/** The player's own picture if they uploaded one, otherwise their Minecraft skin head, otherwise a letter. */
export function ProfileAvatar({ userId, hasAvatar, version, skin, name, size = 96 }: { userId: string; hasAvatar: boolean; version: number; skin?: { id: string; v: number } | null; name: string; size?: number }) {
  const box = { width: size, height: size } as const;
  if (hasAvatar) return <img src={`/api/profile/${userId}/avatar?v=${version}`} alt={`${name}'s avatar`} className="shrink-0 rounded-xl border-2 border-zinc-900 object-cover" style={box} width={size} height={size} />;
  if (skin) return <span className="inline-block shrink-0 overflow-hidden rounded-xl border-2 border-zinc-900"><SkinHead id={skin.id} v={skin.v} size={size - 4} /></span>;
  return <span className="inline-flex shrink-0 items-center justify-center rounded-xl border-2 border-zinc-900 bg-zinc-800 text-3xl font-bold text-zinc-300" style={box} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>;
}
