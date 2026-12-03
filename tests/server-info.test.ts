import { validateDiscordUrl } from "../src/services/server-info.ts";
import dgram from "node:dgram";
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db.ts";
import { getServerInfo, isPrivateAddress, parseAddress, pingBedrock, pingJava, setServerInfo } from "../src/services/server-info.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });

const vi = (n: number) => { const o: number[] = []; let v = n; do { let b = v & 0x7f; v >>>= 7; if (v) b |= 0x80; o.push(b); } while (v); return Buffer.from(o); };

function fakeJava(json: object): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve) => {
    const srv = net.createServer((s) => {
      s.on("data", () => {
        const body = Buffer.from(JSON.stringify(json));
        const inner = Buffer.concat([vi(0), vi(body.length), body]);
        s.write(Buffer.concat([vi(inner.length), inner]));
      });
    }).listen(0, "127.0.0.1", () => resolve({ port: (srv.address() as net.AddressInfo).port, close: () => srv.close() }));
  });
}
function fakeBedrock(text: string): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve) => {
    const srv = dgram.createSocket("udp4");
    srv.on("message", (_m, r) => {
      const str = Buffer.from(text); const len = Buffer.alloc(2); len.writeUInt16BE(str.length);
      srv.send(Buffer.concat([Buffer.from([0x1c]), Buffer.alloc(8), Buffer.alloc(8), Buffer.from("00ffff00fefefefefdfdfdfd12345678", "hex"), len, str]), r.port, r.address);
    });
    srv.bind(0, "127.0.0.1", () => resolve({ port: srv.address().port, close: () => srv.close() }));
  });
}

describe("server address and live status", () => {
  it("parses addresses and rejects junk", () => {
    expect(parseAddress("play.example.com", 25565)).toEqual({ host: "play.example.com", port: 25565 });
    expect(parseAddress(" mc.example.com:25566 ", 25565)).toEqual({ host: "mc.example.com", port: 25566 });
    for (const bad of ["", "http://x.com", "a b", "x.com:0", "x.com:99999", "bad_host.com", "x.com/evil"]) expect(() => parseAddress(bad, 25565), bad).toThrow();
  });
  it("saves and reads the settings, with defaults", async () => {
    expect(await getServerInfo(t.prisma)).toEqual({ javaAddress: "", bedrockAddress: "", bedrockPort: 19132, showStatus: true, bedrockConnectUrl: "", motd: "" });
    await setServerInfo(t.prisma, { javaAddress: "play.example.com", bedrockAddress: "bedrock.example.com", bedrockPort: 19133, showStatus: false, bedrockConnectUrl: "", motd: "" });
    expect(await getServerInfo(t.prisma)).toEqual({ javaAddress: "play.example.com", bedrockAddress: "bedrock.example.com", bedrockPort: 19133, showStatus: false, bedrockConnectUrl: "", motd: "" });
    await expect(setServerInfo(t.prisma, { javaAddress: "bad address", bedrockAddress: "", bedrockPort: 19132, showStatus: true })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(setServerInfo(t.prisma, { javaAddress: "", bedrockAddress: "x.com:19132", bedrockPort: 19132, showStatus: true })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(setServerInfo(t.prisma, { javaAddress: "", bedrockAddress: "", bedrockPort: 0, showStatus: true })).rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("knows which addresses are private", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.16.0.1", "169.254.1.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });
  it("reads a Java server's status", async () => {
    const s = await fakeJava({ version: { name: "Paper 26.3" }, players: { online: 7, max: 100 }, description: { text: "Hello ", extra: [{ text: "world" }] } });
    expect(await pingJava("127.0.0.1", s.port, { allowPrivate: true })).toMatchObject({ online: true, players: 7, max: 100, version: "Paper 26.3", motd: "Hello world", motdRich: expect.any(Array) });
    s.close();
  });
  it("says offline for nothing listening, bad answers, and private addresses", async () => {
    expect((await pingJava("127.0.0.1", 1, { allowPrivate: true, timeoutMs: 500 })).online).toBe(false);
    expect((await pingJava("127.0.0.1", 25565)).online).toBe(false);   // private: never contacted
    expect((await pingBedrock("127.0.0.1", 19132)).online).toBe(false);
  });
  it("reads a Bedrock server's status", async () => {
    const s = await fakeBedrock("MCPE;My Bedrock;800;1.21;3;50;123;World;Survival;1;19132;19133;");
    expect(await pingBedrock("127.0.0.1", s.port, { allowPrivate: true })).toMatchObject({ online: true, motd: "My Bedrock World", motdRich: expect.any(Array), version: "1.21", players: 3, max: 50 });
    s.close();
  });
});

describe("discord link", () => {
  it("accepts https links only", () => {
    expect(validateDiscordUrl(" https://discord.gg/abc123 ")).toBe("https://discord.gg/abc123");
    expect(validateDiscordUrl("")).toBe("");
    for (const bad of ["javascript:alert(1)", "http://discord.gg/x", "discord.gg/x", "https://u:p@discord.gg/x", "https://discord.gg/<x>", "ftp://x"]) expect(() => validateDiscordUrl(bad)).toThrow();
  });
});
