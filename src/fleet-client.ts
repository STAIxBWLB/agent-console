import { createFleet, type Post, type Source } from "../shell/fleet.js";
import type { startServer } from "./server.ts";

// Use the same short-lived loopback session and action handler as acon ui.
// Keep both the single-use ticket and its cookie inside this process.
export async function localFleet(server: ReturnType<typeof startServer>, readOnly: boolean) {
  const base = { "Content-Type": "application/json", Origin: server.origin };
  async function login() {
    const ticket = new URL(server.issue()).hash.slice(1);
    const session = await fetch(server.origin + "/session", {
      method: "POST", headers: base, body: JSON.stringify({ ticket }), redirect: "error", signal: AbortSignal.timeout(5000),
    });
    const cookie = session.headers.get("set-cookie")?.split(";", 1)[0];
    if (!session.ok || !cookie) throw new Error("Could not open a local Fleet session.");
    return cookie;
  }
  let cookie = await login();
  const post: Post = async (path, input, headers) => {
    if (readOnly && path.endsWith("/action")) return { status: 403, data: { error: "Read-only session" } };
    const request = () => fetch(server.origin + path, {
      method: "POST", headers: { ...base, ...headers, Cookie: cookie }, body: JSON.stringify(input),
      redirect: "error", signal: AbortSignal.timeout(35_000),
    });
    let response = await request();
    // Renew a private session only on a read. Never replay an action or a challenge.
    if (response.status === 401 && path.endsWith("/snapshot")) {
      await response.body?.cancel();
      cookie = await login();
      response = await request();
    }
    return { status: response.status, data: await response.json() };
  };
  const { status, data } = await post("/tools", {});
  if (status !== 200 || !Array.isArray(data?.tools)) throw new Error("Could not read the console tool list.");
  const sources = (data.tools as Source[]).map((s) => ({ ...s, readOnly: readOnly || data.readOnly === true }));
  return createFleet(() => sources, post);
}
