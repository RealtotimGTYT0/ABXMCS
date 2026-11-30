"use client";

/** Last safety net: if the whole page frame fails, show a plain message instead of a blank screen. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en"><body style={{ background: "#0f1115", color: "#f2f4f8", fontFamily: "system-ui, sans-serif", padding: "3rem" }}>
      <h1>Something went wrong</h1>
      <p>The website hit an error. If you just upgraded, run <code>npx prisma migrate deploy</code> once and reload. Otherwise tell the site owner this code: {error.digest ?? "none"}</p>
      <button onClick={() => reset()}>Try again</button>
    </body></html>
  );
}
