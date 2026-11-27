import { headers } from "next/headers";

/**
 * The green/red banner. It only shows a message this site signed itself (src/proxy.ts checks the signature and passes
 * the text on in the "x-flash" header), so a typed ?ok= or ?e= in the address does nothing. It lives in the page, not the
 * layout, because after a button press the browser keeps the layout and only swaps the page.
 */
export async function Notice(_props: { error?: string; ok?: string }) {
  const flash = (await headers()).get("x-flash");
  const m = /^(e|ok):(.*)$/.exec(flash ?? "");
  if (!m) return null;
  let text = "";
  try { text = decodeURIComponent(m[2]!); } catch { return null; }
  const bad = m[1] === "e";
  return <p role={bad ? "alert" : "status"} className={`mb-4 rounded-lg border px-3 py-2 text-sm ${bad ? "border-red-800 bg-red-950 text-red-200" : "border-emerald-800 bg-emerald-950 text-emerald-200"}`}>{text}</p>;
}
