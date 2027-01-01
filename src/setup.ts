import { randomBytes } from "node:crypto";
import { closeSync, fchmodSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, sep } from "node:path";

/**
 * #45 follow-ups of `acon serve` (H1): a bearer token file and a macOS LaunchAgent.
 * Neither prints or embeds a token value.
 */

export const tokenPath = (home: string): string => join(home, "console", "token");

/**
 * Writes 32 random bytes as base64url, mode 0600. Without `force` the file is created with O_EXCL, so an existing
 * file (or a symlink) is refused and left as it was; with `force` a new file replaces it by rename.
 */
export function newTokenFile(path: string, force: boolean): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const token = `${randomBytes(32).toString("base64url")}\n`;
  const target = force ? `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp` : path;
  const fd = openSync(target, "wx", 0o600);
  try {
    fchmodSync(fd, 0o600); // independent of the umask
    writeSync(fd, token);
  } catch (error) {
    closeSync(fd);
    rmSync(target, { force: true });
    throw error;
  }
  closeSync(fd);
  if (force) {
    try { renameSync(target, path); } catch (error) { rmSync(target, { force: true }); throw error; }
  }
}

export const LABEL = /^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/;
/** Environment names `setup launchd` copies into the plist. ACON_TOKEN_FILE is a path; no token value is ever copied. */
export const LAUNCHD_ENV = ["ACON_TOKEN_FILE", "ACON_ACCESS_TEAM", "ACON_ACCESS_AUD", "ACON_ORIGINS", "ACON_PORT", "ACON_READ_ONLY"] as const;

/**
 * The `bun` on PATH when it is the running binary, so a Homebrew `bin/bun` link survives `brew upgrade` (#56).
 * `process.execPath` is already resolved to the versioned Cellar file, which the next upgrade deletes.
 */
export function stableBun(execPath: string, pathEnv = "", tempRoots = [tmpdir(), "/tmp", "/private/tmp"]): string {
  let real: string;
  try { real = realpathSync(execPath); } catch { return execPath; }
  const temp = tempRoots.flatMap((root) => { try { return [realpathSync(root)]; } catch { return [root]; } });
  for (const dir of pathEnv.split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    // `bun run --bun` puts a per-run `bun-node-<hex>` shim first on PATH; it is deleted when the run ends (r57-f1).
    let realDir = dir;
    try { realDir = realpathSync(dir); } catch { continue; }
    if (/[\\/]bun-node-[0-9a-f]+[\\/]?$/.test(dir) || temp.some((root) => realDir === root || realDir.startsWith(root + sep))) continue;
    const candidate = join(dir, "bun");
    try { if (realpathSync(candidate) === real) return candidate; } catch { /* not there */ }
  }
  return execPath;
}

export type Launchctl = (...argv: string[]) => { exitCode: number | null; stderr: string };

/**
 * `bootout` returns before a running agent is gone, and a `bootstrap` then fails with error 5 (#56):
 * wait until `print` no longer finds the service (at most `timeoutMs`) before loading the new plist.
 */
export function reloadAgent(run: Launchctl, domain: string, label: string, file: string, timeoutMs = 10_000, sleep = (ms: number) => Bun.sleepSync(ms)): string | undefined {
  return reloadAgentDiagnostic(run, domain, label, file, timeoutMs, sleep)?.message;
}
export function reloadAgentDiagnostic(run: Launchctl, domain: string, label: string, file: string, timeoutMs = 10_000, sleep = (ms: number) => Bun.sleepSync(ms)): { message: string; next: string } | undefined {
  run("bootout", `${domain}/${label}`); // not loaded yet is fine
  for (let waited = 0; waited < timeoutMs && run("print", `${domain}/${label}`).exitCode === 0; waited += 200) sleep(200);
  const boot = run("bootstrap", domain, file);
  return boot.exitCode === 0 ? undefined : { message: `launchctl bootstrap failed (${boot.exitCode ?? "terminated by a signal"})${boot.stderr.trim() ? `: ${boot.stderr.trim()}` : ""}`, next: `launchctl print ${domain}/${label}` };
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const str = (s: string) => `<string>${xml(s)}</string>`;

export interface LaunchdOptions { label: string; bun: string; script: string; args: string[]; env: Record<string, string>; logDir: string }

/** A LaunchAgent that keeps `bun bin/acon.js serve ...` running, with logs under `logDir`. */
export function launchdPlist(o: LaunchdOptions): string {
  const env = Object.entries(o.env).map(([k, v]) => `\t\t<key>${xml(k)}</key>\n\t\t${str(v)}`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>Label</key>
\t${str(o.label)}
\t<key>ProgramArguments</key>
\t<array>
${[o.bun, o.script, "serve", ...o.args].map((a) => `\t\t${str(a)}`).join("\n")}
\t</array>
\t<key>EnvironmentVariables</key>
\t<dict>
${env}
\t</dict>
\t<key>RunAtLoad</key>
\t<true/>
\t<key>KeepAlive</key>
\t<true/>
\t<key>ProcessType</key>
\t<string>Background</string>
\t<key>StandardOutPath</key>
\t${str(join(o.logDir, `${o.label}.out.log`))}
\t<key>StandardErrorPath</key>
\t${str(join(o.logDir, `${o.label}.err.log`))}
</dict>
</plist>
`;
}
