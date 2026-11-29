// Copy-paste link for a voucher: /events?ac=<code as Base64URL>. Opening it only fills the code in;
// the player still presses Redeem (a link preview or a bot opening the link can never burn a code).
const CODE_OK = /^[A-Z0-9][A-Z0-9_-]{2,63}$/;

export const encodeVoucherParam = (code: string): string => Buffer.from(code.trim().toUpperCase(), "utf8").toString("base64url");

/** Returns the code inside ?ac=..., or null when it is missing or not a sensible code. Never throws. */
export function decodeVoucherParam(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 90 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const s = Buffer.from(raw, "base64url").toString("utf8").trim().toUpperCase();
    return CODE_OK.test(s) ? s : null;
  } catch { return null; }
}

export const voucherLink = (origin: string, code: string): string => `${origin.replace(/\/+$/, "")}/events?ac=${encodeVoucherParam(code)}`;
