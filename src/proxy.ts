import { NextResponse, type NextRequest } from "next/server";
import { verifyFlash } from "./lib/flash.ts";

/**
 * Runs before every page. It checks the signed banner message in the address (see lib/flash.ts) and hands the page only a
 * message that this site made itself, in the "x-flash" header. A header sent by a visitor is always thrown away first.
 */
export function proxy(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.delete("x-flash");
  const sp = req.nextUrl.searchParams;
  for (const kind of ["e", "ok"] as const) {
    const msg = verifyFlash(kind, sp.get(kind), sp.get("ts"), sp.get("sig"));
    if (msg) { headers.set("x-flash", `${kind}:${encodeURIComponent(msg)}`); break; }
  }
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/((?!_next/|api/|img/|embed/|favicon.ico|default-icon.svg).*)"] };
