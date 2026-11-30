"use client";

/** Any admin page that fails shows this instead of a blank screen. */
export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <section className="card space-y-3">
      <h1 className="text-xl font-bold text-red-400">This admin page hit a problem</h1>
      <p className="text-sm text-zinc-400">Most often the database update has not been run after an upgrade: run <code className="text-amber-400">npx prisma migrate deploy</code> once in the <code>web</code> folder, then try again. If it keeps happening, tell me the code below.</p>
      {error.digest && <p className="text-xs text-zinc-500">Error code: {error.digest}</p>}
      <p className="flex gap-2"><button className="btn" onClick={() => reset()}>Try again</button><a className="btn-ghost" href="/admin">Back to Admin</a></p>
    </section>
  );
}
