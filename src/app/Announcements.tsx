import { getPrisma } from "../lib/db.ts";
import { activeAnnouncements } from "../services/news.ts";
import { Rich } from "./Rich.tsx";

const LOOK: Record<string, string> = {
  INFO: "border-sky-700 bg-sky-950/60 text-sky-100",
  WARN: "border-amber-600 bg-amber-950/60 text-amber-100",
  GOOD: "border-emerald-700 bg-emerald-950/60 text-emerald-100",
};

/** Short banners from Admin > News, shown at the top of every page while switched on and inside their dates. Never breaks the page. */
export async function Announcements() {
  const list = await activeAnnouncements(getPrisma()).catch(() => []);
  if (list.length === 0) return null;
  return (
    <div className="mx-auto max-w-4xl space-y-2 px-4 pt-4" aria-label="Announcements">
      {list.map((a) => <p key={a.id} role="status" className={`rounded-lg border px-4 py-2 text-sm ${LOOK[a.style] ?? LOOK.INFO}`}><Rich text={a.text} /></p>)}
    </div>
  );
}
