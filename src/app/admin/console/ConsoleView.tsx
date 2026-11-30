"use client";
import { useEffect, useRef, useState } from "react";
import { consoleCommandAction } from "../../actions.ts";

interface Line { id: string; at: string; level: string; text: string }
interface Cmd { id: string; command: string; by: string; status: string; at: string; error: string | null }
const COLOR: Record<string, string> = { WARN: "text-amber-300", ERROR: "text-red-400", FATAL: "text-red-400", DEBUG: "text-zinc-500", TRACE: "text-zinc-500" };
const MAX_KEEP = 2000;

export function ConsoleView({ csrf, commandsOn }: { csrf: string; commandsOn: boolean }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [cmds, setCmds] = useState<Cmd[]>([]);
  const [seen, setSeen] = useState<number | null>(null);
  const [problem, setProblem] = useState("");
  const [filter, setFilter] = useState("");
  const [follow, setFollow] = useState(true);
  const [text, setText] = useState("");
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const last = useRef("0");
  const hist = useRef<string[]>([]);
  const histPos = useRef(-1);
  const box = useRef<HTMLPreElement>(null);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await fetch(`/api/admin/console?after=${last.current}`, { cache: "no-store" });
        if (!r.ok) {
          let hint = "";
          try { hint = String(((await r.json()) as { hint?: string }).hint ?? ""); } catch { /* not JSON */ }
          throw new Error(r.status === 403 ? "Please sign in again" : hint || `The website did not answer (error ${r.status})`);
        }
        const d = await r.json() as { lines: Line[]; commands: Cmd[]; lastId: string; pluginSeenSecondsAgo: number | null };
        if (stop) return;
        last.current = d.lastId; setProblem(""); setSeen(d.pluginSeenSecondsAgo); setCmds(d.commands);
        if (d.lines.length) setLines((old) => [...old, ...d.lines].slice(-MAX_KEEP));
      } catch (e) { if (!stop) setProblem(e instanceof Error ? e.message : "Connection problem"); }
    };
    void tick();
    const t = setInterval(tick, 2000);
    return () => { stop = true; clearInterval(t); };
  }, []);

  useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight; }, [lines, follow, filter]);

  const send = async () => {
    const c = text.trim(); if (!c || busy) return;
    setBusy(true);
    const fd = new FormData(); fd.set("_csrf", csrf); fd.set("command", c);
    try { const r = await consoleCommandAction(fd); setNote(r); if (r.ok) { hist.current = [c, ...hist.current.filter((x) => x !== c)].slice(0, 50); histPos.current = -1; setText(""); } }
    catch { setNote({ ok: false, message: "The website did not answer" }); }
    setBusy(false);
  };
  const shown = filter ? lines.filter((l) => l.text.toLowerCase().includes(filter.toLowerCase())) : lines;
  const online = seen !== null && seen < 150;

  return (
    <div className="space-y-3">
      <p className="text-sm">
        <span className={online ? "text-green-400" : "text-red-400"}>{seen === null ? "The server has never reported in" : online ? "Server online" : `Server silent for ${Math.round(seen / 60)} min`}</span>
        {problem && <span className="ml-3 text-red-400">{problem}</span>}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input className="input max-w-xs" placeholder="Search the log..." value={filter} onChange={(e) => setFilter(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow new lines</label>
        <button type="button" className="btn-ghost" onClick={() => setLines([])}>Clear view</button>
      </div>
      <pre ref={box} className="h-[28rem] overflow-auto rounded-lg border border-zinc-800 bg-black/60 p-3 font-mono text-xs leading-5 whitespace-pre-wrap break-words">
        {shown.length === 0 ? <span className="text-zinc-500">{lines.length === 0 ? "Waiting for log lines from the server... (needs the plugin's console feature, version 5.5.0 or newer)" : "No lines match your search."}</span>
          : shown.map((l) => <div key={l.id} className={COLOR[l.level] ?? "text-zinc-200"}><span className="text-zinc-600">{new Date(l.at).toLocaleTimeString()} </span>{l.text}</div>)}
      </pre>
      {commandsOn ? (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <input className="input grow font-mono" value={text} maxLength={500} autoComplete="off" spellCheck={false} placeholder="Type a command, e.g. list  or  say Hello  (no slash needed)"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp" && hist.current.length) { e.preventDefault(); histPos.current = Math.min(histPos.current + 1, hist.current.length - 1); setText(hist.current[histPos.current]!); }
              if (e.key === "ArrowDown") { e.preventDefault(); histPos.current = Math.max(histPos.current - 1, -1); setText(histPos.current < 0 ? "" : hist.current[histPos.current]!); }
            }} />
          <button className="btn" disabled={busy}>Send</button>
        </form>
      ) : <p className="text-sm text-amber-400">Running commands from the website is switched off. Switch it on below.</p>}
      {note && <p className={`text-sm ${note.ok ? "text-green-400" : "text-red-400"}`}>{note.message}</p>}
      {cmds.length > 0 && (
        <div className="text-xs text-zinc-400"><p className="mb-1 font-semibold text-zinc-300">Recent commands</p>
          <ul className="space-y-0.5">{cmds.map((c) => (
            <li key={c.id}><span className="font-mono text-zinc-200">{c.command}</span> · {c.by} · {new Date(c.at).toLocaleTimeString()} · <span className={c.status === "DONE" ? "text-green-400" : c.status === "FAILED" || c.status === "EXPIRED" ? "text-red-400" : "text-amber-300"}>{c.status === "DONE" ? "run" : c.status === "SENT" ? "sent, running" : c.status === "PENDING" ? "waiting for the server" : c.status.toLowerCase()}</span>{c.error ? ` (${c.error})` : ""}</li>))}</ul></div>)}
    </div>
  );
}
