import { getPrisma } from "../lib/db.ts";
import { DEFAULT_JAVA_PORT, getServerInfo, liveStatus, parseAddress, type PingResult } from "../services/server-info.ts";
import { CopyButton } from "./CopyButton.tsx";

function Status({ r }: { r: PingResult | null }) {
  if (!r) return null;
  return r.online
    ? <span className="inline-flex items-center gap-2 text-sm text-emerald-400"><span className="live-dot" /> Online{r.players !== undefined ? ` · ${r.players}${r.max !== undefined ? ` / ${r.max}` : ""} players` : ""}</span>
    : <span className="inline-flex items-center gap-2 text-sm text-red-400"><span className="inline-block h-2 w-2 rounded-full bg-red-500" /> Offline</span>;
}

/** "Join the server" box: Java address, Bedrock address and port, and (if switched on) live status. Shows nothing until an admin fills it in. */
export async function ServerInfo() {
  const info = await getServerInfo(getPrisma()).catch(() => null);
  if (!info || (!info.javaAddress && !info.bedrockAddress)) return null;
  const live = await liveStatus(info).catch(() => ({ java: null, bedrock: null }));
  let java = info.javaAddress;
  try { const a = parseAddress(java, DEFAULT_JAVA_PORT); java = a.port === DEFAULT_JAVA_PORT ? a.host : `${a.host}:${a.port}`; } catch { /* shown as typed */ }
  return (
    <section className="card space-y-4" aria-label="Join the server">
      <h2 className="text-sm font-semibold uppercase tracking-widest text-zinc-400">Join the server</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {info.javaAddress && (
          <div className="space-y-1">
            <p className="text-xs text-zinc-500">Minecraft: Java Edition</p>
            <p className="flex flex-wrap items-center gap-2"><code className="text-lg text-amber-400">{java}</code><CopyButton text={java} /></p>
            <Status r={live.java} />
            {live.java?.online && live.java.version && <p className="text-xs text-zinc-500">Version {live.java.version}</p>}
            {live.java?.online && live.java.motd && <p className="text-xs text-zinc-500">{live.java.motd}</p>}
          </div>)}
        {info.bedrockAddress && (
          <div className="space-y-1">
            <p className="text-xs text-zinc-500">Minecraft: Bedrock Edition</p>
            <p className="flex flex-wrap items-center gap-2"><span>Address <code className="text-lg text-amber-400">{info.bedrockAddress}</code></span><CopyButton text={info.bedrockAddress} /></p>
            <p className="flex flex-wrap items-center gap-2"><span>Port <code className="text-lg text-amber-400">{info.bedrockPort}</code></span><CopyButton text={String(info.bedrockPort)} /></p>
            <Status r={live.bedrock} />
          </div>)}
      </div>
    </section>
  );
}
