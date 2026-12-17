// Thin wrapper around the GitHub CLI. Using `gh` means we reuse the
// user's existing GitHub login and never touch tokens ourselves.
import { execFile } from "node:child_process";

const GH = process.env.AGENTIC_ROOM_GH || "gh";

function run(args, input) {
  return new Promise((resolve, reject) => {
    // A .js/.mjs override (the test fake) is run through node, since Windows can't execute scripts directly.
    const [cmd, argv] = /\.m?js$/i.test(GH) ? [process.execPath, [GH, ...args]] : [GH, args];
    const p = execFile(cmd, argv, { maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || "").trim();
        if (err.code === "ENOENT") {
          return reject(new Error("GitHub CLI (gh) is not installed. Install it from https://cli.github.com, run `gh auth login`, then try again."));
        }
        const status = Number((msg.match(/HTTP (\d{3})/) || [])[1]) || undefined;
        if (status === 401 || /not logged|auth login|bad credentials|requires authentication/i.test(msg)) {
          return reject(new Error("GitHub CLI is not signed in (or the login expired). Run `gh auth login` (opens the browser), then try again."));
        }
        let friendly = msg || "gh failed";
        if (status === 404) friendly = `GitHub says "not found": the repo, issue or user doesn't exist, or your GitHub account can't see it (it may need an invite). Details: ${msg}`;
        else if (status === 403 && /rate limit/i.test(msg)) friendly = `GitHub's rate limit was hit. Wait a few minutes and try again. Details: ${msg}`;
        else if (status === 403) friendly = `GitHub refused this: your account doesn't have permission (you may need write access, or to accept an invite). Details: ${msg}`;
        else if (/could not resolve|timeout|ECONNRESET|network/i.test(msg)) friendly = `Couldn't reach GitHub. Check the internet connection and try again. Details: ${msg}`;
        const e = new Error(friendly);
        e.status = status;
        return reject(e);
      }
      resolve(stdout);
    });
    if (input !== undefined) { p.stdin.write(input); }
    p.stdin.end();
  });
}

/** Call the GitHub REST API. Returns parsed JSON (or null for empty bodies). */
export async function api(method, path, body) {
  const args = ["api", "-X", method, "-H", "Accept: application/vnd.github+json", path];
  if (body !== undefined) args.push("--input", "-");
  const out = await run(args, body !== undefined ? JSON.stringify(body) : undefined);
  return out.trim() ? JSON.parse(out) : null;
}

export async function apiOrNull(method, path, body) {
  try { return await api(method, path, body); }
  catch (e) { if (e.status === 404) return null; throw e; }
}

export async function whoami() {
  const u = await api("GET", "user");
  return u.login;
}
