import { notFound, redirect } from "next/navigation";
import { getPrisma } from "../../../lib/db.ts";
import { csrfToken, currentAuth } from "../../../web/session.ts";
import { commandsAllowed } from "../../../services/console.ts";
import { consoleSwitchAction } from "../../actions.ts";
import { AdminNav } from "../AdminNav.tsx";
import { Notice } from "../../Notice.tsx";
import { ConsoleView } from "./ConsoleView.tsx";

export const dynamic = "force-dynamic";

export default async function AdminConsole({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  const auth = await currentAuth();
  if (!auth) redirect("/login");
  if (auth.user.role !== "ADMIN" || auth.user.status !== "ACTIVE") notFound();
  const sp = await searchParams;
  const csrf = await csrfToken();
  const on = await commandsAllowed(getPrisma());
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Admin</h1>
      <AdminNav current="console" />
      <Notice ok={sp.ok} error={sp.e} />
      <section className="card space-y-3">
        <h2 className="font-semibold">Server console</h2>
        <p className="text-sm text-zinc-400">The server sends its log here and picks up the commands you type (they run as the console, exactly like the panel). It only works while the server is running with the TokenStore plugin. It does not replace your hosting panel: you cannot start a stopped server from here.</p>
        <ConsoleView csrf={csrf} commandsOn={on} />
      </section>
      <section className="card space-y-2">
        <h2 className="font-semibold">Commands from the website: {on ? "ON" : "OFF"}</h2>
        <p className="text-sm text-zinc-400">Every command is saved in the audit log with who typed it. Anyone who is a website admin can run any console command, so keep admin accounts few and passwords strong. Switch it off to make this page read-only.</p>
        <form action={consoleSwitchAction}><input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="enabled" value={on ? "0" : "1"} /><button className={on ? "btn-danger" : "btn"}>{on ? "Switch commands off" : "Switch commands on"}</button></form>
      </section>
    </div>
  );
}
