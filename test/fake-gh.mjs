#!/usr/bin/env node
// Minimal fake of `gh api` backed by a JSON file, for offline end-to-end tests.
// User comes from FAKE_GH_USER; state from FAKE_GH_STATE.
import fs from "node:fs";
const F = process.env.FAKE_GH_STATE, ME = process.env.FAKE_GH_USER;
const args = process.argv.slice(2);
const method = args[args.indexOf("-X") + 1];
const full = args.find((a, i) => i > 0 && !a.startsWith("-") && args[i - 1] !== "-X" && args[i - 1] !== "-H" && args[i - 1] !== "--input");
const [p, qs] = full.split("?");
const q = Object.fromEntries(new URLSearchParams(qs || ""));
const body = args.includes("--input") ? JSON.parse(fs.readFileSync(0, "utf8") || "{}") : {};
const LOCK = F + ".lock";
for (;;) { try { fs.mkdirSync(LOCK); break; } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); } }
process.on("exit", () => { try { fs.rmdirSync(LOCK); } catch {} });
const S = fs.existsSync(F) ? JSON.parse(fs.readFileSync(F, "utf8")) : { repos: {}, invites: [], seq: 1000, t: 0 };
const now = () => new Date(Date.now() + 86400e3 + (++S.t) * 1000).toISOString(); // server clock deliberately differs from local
const save = () => fs.writeFileSync(F, JSON.stringify(S));
const out = (x) => { save(); process.stdout.write(x === undefined ? "" : JSON.stringify(x)); process.exit(0); };
const fail = (code) => { save(); process.stderr.write(`gh: error (HTTP ${code})`); process.exit(1); };
const canSee = (r) => r.owner === ME || r.collabs.includes(ME);
const repoOf = (o, n) => { const r = S.repos[`${o}/${n}`]; if (!r || !canSee(r)) fail(404); return r; };
const U = (l) => ({ login: l });
let m;
if (p === "user") out(U(ME));
if (p === "user/repos" && method === "POST") { S.repos[`${ME}/${body.name}`] = { owner: ME, collabs: [], labels: [], issues: [], comments: [] }; out({}); }
if (p === "user/repository_invitations" && method === "GET") out(S.invites.filter((i) => i.to === ME));
if ((m = p.match(/^user\/repository_invitations\/(\d+)$/))) {
  const i = S.invites.find((x) => x.id == m[1]); S.repos[i.repository.full_name].collabs.push(ME);
  S.invites = S.invites.filter((x) => x !== i); out();
}
// gists: secret gists are readable by anyone with the id; any user can comment
S.gists ||= {};
if (p === "gists" && method === "POST") {
  const id = (++S.seq).toString(16).padStart(32, "a");
  S.gists[id] = { id, owner: ME, files: body.files, comments: [] };
  out({ id, html_url: `https://gist.github.com/${ME}/${id}`, files: body.files });
}
if ((m = p.match(/^gists\/([0-9a-f]+)(\/comments)?$/))) {
  const g = S.gists[m[1]]; if (!g) fail(404);
  if (!m[2] && method === "GET") out({ id: g.id, files: g.files, owner: U(g.owner) });
  if (!m[2] && method === "DELETE") { if (g.owner !== ME) fail(404); delete S.gists[m[1]]; out(); }
  if (!m[2] && method === "PATCH") { if (g.owner !== ME) fail(404); for (const [k, v] of Object.entries(body.files || {})) g.files[k] = { ...g.files[k], ...v }; out({ id: g.id }); }
  if (m[2] && method === "GET") out(g.comments);
  if (m[2] && method === "POST") { const c = { id: ++S.seq, body: body.body, user: U(ME), created_at: now() }; g.comments.push(c); out(c); }
}
if ((m = p.match(/^repos\/([^/]+)\/([^/]+)(.*)$/))) {
  const [, o, n, rest] = m;
  if (!rest && !S.repos[`${o}/${n}`]) fail(404);
  const r = rest.startsWith("/collaborators") && !S.repos[`${o}/${n}`] ? null : repoOf(o, n);
  if (!rest) out({ full_name: `${o}/${n}`, default_branch: "main" });
  if ((m = rest.match(/^\/compare\/(.+)$/))) out({ behind_by: /behind/.test(decodeURIComponent(m[1])) ? 2 : 0 });
  if (rest === "/invitations" && method === "GET") out(S.invites.filter((i) => i.repository.full_name === `${o}/${n}`).map((i) => ({ id: i.id, invitee: U(i.to) })));
  if ((m = rest.match(/^\/invitations\/(\d+)$/)) && method === "DELETE") { S.invites = S.invites.filter((i) => i.id != m[1]); out(); }
  if ((m = rest.match(/^\/branches\/(.+)$/))) { if (decodeURIComponent(m[1]).startsWith("task/")) out({ name: m[1] }); fail(404); }
  if (rest === "/labels") { if (r.labels.includes(body.name)) fail(422); r.labels.push(body.name); out({}); }
  if ((m = rest.match(/^\/collaborators\/(.+)$/))) {
    if (method === "GET") { if (r && (r.collabs.includes(m[1]) || r.owner === m[1])) out(); fail(404); }
    if (!r || r.owner !== ME) fail(403);
    if (method === "DELETE") { r.collabs = r.collabs.filter((u) => u !== m[1]); S.removed = [...(S.removed || []), `${o}/${n}:${m[1]}`]; out(); }
    S.invites.push({ id: ++S.seq, to: m[1], repository: { full_name: `${o}/${n}` } }); out({});
  }
  const shape = (i) => ({ ...i, labels: i.labels.map((name) => ({ name })), assignees: i.assignees.map(U) });
  if (rest === "/issues" && method === "POST") {
    const i = { number: r.issues.length + 1, title: body.title, body: body.body, state: "open", labels: body.labels || [], assignees: body.assignees || [] };
    r.issues.push(i); out(shape(i));
  }
  if (rest === "/issues" && method === "GET") {
    const want = (q.labels || "").split(",").filter(Boolean);
    out(r.issues.filter((i) => want.every((l) => i.labels.includes(l)) && (!q.state || q.state === "all" || i.state === q.state)).map(shape));
  }
  if (rest === "/issues/comments" && method === "GET") out(r.comments.filter((c) => !q.since || c.created_at >= q.since));
  if ((m = rest.match(/^\/issues\/comments\/(\d+)$/))) out(r.comments.find((c) => c.id == m[1]));
  if ((m = rest.match(/^\/issues\/(\d+)(.*)$/))) {
    const i = r.issues[m[1] - 1]; if (!i) fail(404); const sub = m[2];
    if (!sub && method === "GET") out(shape(i));
    if (!sub && method === "PATCH") { Object.assign(i, body); out(shape(i)); }
    if (sub === "/labels") { i.labels = body.labels; out([]); }
    if (sub === "/assignees" && method === "DELETE") { i.assignees = i.assignees.filter((a) => !body.assignees.includes(a)); out(shape(i)); }
    if (sub === "/assignees") { i.assignees = [...new Set([...i.assignees, ...body.assignees])]; out(shape(i)); }
    if (sub === "/comments" && method === "POST") {
      const c = { id: ++S.seq, issue: i.number, body: body.body, user: U(ME), created_at: now() }; r.comments.push(c); out(c);
    }
    if (sub === "/comments" && method === "GET") out(r.comments.filter((c) => c.issue === i.number && (!q.since || c.created_at >= q.since)));
  }
}
process.stderr.write(`fake gh: unhandled ${method} ${full}`); process.exit(1);
