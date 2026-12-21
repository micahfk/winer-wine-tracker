#!/usr/bin/env node
// Setup helper. Run `node setup.mjs` for the list of steps, or `node setup.mjs status` to see what's left.
// Works on its own, and is also written so an AI coding assistant can drive it (see SETUP.md).
// No dependencies: Node 18+ and Cloudflare's `wrangler` (fetched by npx on first use).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createInterface } from "node:readline";

const WR = (process.env.WRANGLER || "npx --yes wrangler").split(" ");
const STATE = ".setup.json";
const ex = readFileSync("wrangler.toml.example", "utf8");
const pick = (re, s = ex) => ((s.match(re) || [])[1] || "");
const APP = { name: pick(/^name\s*=\s*"([^"]+)"/m), db: pick(/database_name\s*=\s*"([^"]+)"/), bucket: pick(/bucket_name\s*=\s*"([^"]+)"/) };
const SECRETS = { ANTHROPIC_API_KEY: "\"Go deeper\" research", APIFY_TOKEN: "critic scores and community scores" };

const ok = (m) => console.log("  ✓ " + m), bad = (m) => console.log("  ✗ " + m), info = (m) => console.log("    " + m);
const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {});
const saveState = (o) => writeFileSync(STATE, JSON.stringify({ ...state(), ...o }, null, 2) + "\n");
function die(m) { console.log("\n✗ " + m); process.exit(1); }

function wrangler(args, input) {
  const r = spawnSync(WR[0], [...WR.slice(1), ...args], { encoding: "utf8", input, shell: process.platform === "win32", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || ""), stdout: r.stdout || "" };
}
const json = (s) => { const i = s.search(/[\[{]/); try { return JSON.parse(s.slice(i)); } catch { return null; } };

// ---------- wrangler.toml ----------
function toml() { if (!existsSync("wrangler.toml")) copyFileSync("wrangler.toml.example", "wrangler.toml"); return readFileSync("wrangler.toml", "utf8"); }
function setVar(key, value) {
  let t = toml();
  const line = `${key} = ${JSON.stringify(String(value))}`; // JSON strings are valid TOML strings
  const vs = t.search(/^\[vars\]\s*$/m);
  if (vs < 0) t = t.trimEnd() + "\n\n[vars]\n" + line + "\n";
  else {
    const next = t.slice(vs + 6).search(/^\[/m), end = next < 0 ? t.length : vs + 6 + next;
    const sec = t.slice(vs, end), re = new RegExp(`^${key}\\s*=.*$`, "m");
    t = t.slice(0, vs) + (re.test(sec) ? sec.replace(re, () => line) : sec.replace(/^\[vars\]\s*\n/, (m) => m + line + "\n")) + t.slice(end);
  }
  writeFileSync("wrangler.toml", t);
}
function getVar(key) {
  const t = toml(), m = t.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, "m"));
  if (!m) return "";
  const v = m[1].trim();
  if (v.startsWith("'")) return v.slice(1, v.lastIndexOf("'"));
  try { return JSON.parse(v); } catch { return v; }
}
const placeholder = (v) => !v || /PUT-YOUR|yourteam\.|you@example\.com/.test(v);

// ---------- steps ----------
function login() {
  const r = wrangler(["whoami"]);
  if (r.code !== 0 || /not authenticated|You are not/i.test(r.out)) die("Not signed in to Cloudflare. Run:  npx wrangler login   (a browser window opens; sign in or create a free account), then run this step again.");
  const email = pick(/associated with the email\s+(\S+?)\.?\s*$/m, r.out);
  ok("Signed in to Cloudflare" + (email ? " as " + email : ""));
  return email;
}

function create() {
  console.log(`Creating the database (${APP.db}) and photo bucket (${APP.bucket})…`);
  login();
  let id = "";
  const list = json(wrangler(["d1", "list", "--json"]).stdout) || [];
  const have = list.find((d) => d.name === APP.db);
  if (have) { id = have.uuid; ok("Database already exists"); }
  else {
    const r = wrangler(["d1", "create", APP.db]);
    id = pick(/database_id"?\s*[:=]\s*"([0-9a-f-]{36})"/, r.out);
    if (!id) { const l2 = json(wrangler(["d1", "list", "--json"]).stdout) || []; id = (l2.find((d) => d.name === APP.db) || {}).uuid || ""; }
    if (!id) die("Couldn't create the database. Wrangler said:\n" + r.out.trim().slice(-800));
    ok("Database created");
  }
  let t = toml().replace(/database_id\s*=\s*"[^"]*"/, `database_id = "${id}"`);
  writeFileSync("wrangler.toml", t);
  ok("Database id written to wrangler.toml");
  const b = wrangler(["r2", "bucket", "create", APP.bucket]);
  if (b.code === 0) ok("Photo bucket created");
  else if (/already exists|10004/i.test(b.out)) ok("Photo bucket already exists");
  else if (/R2.*(enable|purchase|subscri)|10042/i.test(b.out)) die("Cloudflare needs R2 turned on first. In the Cloudflare dashboard open R2 Object Storage and click to enable it (it is free for this much use, but Cloudflare may ask for a card). Then run this step again.");
  else die("Couldn't create the photo bucket. Wrangler said:\n" + b.out.trim().slice(-800));
  const s = wrangler(["d1", "execute", APP.db, "--remote", "--file=schema.sql", "--yes"]);
  if (s.code !== 0) die("Couldn't create the tables. Wrangler said:\n" + s.out.trim().slice(-800));
  ok("Tables created");
  console.log("\nNext: node setup.mjs config --email you@example.com");
}

function config(args) {
  const get = (k) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : undefined; };
  let n = 0;
  const email = get("email");
  if (email !== undefined) {
    const list = email.split(",").map((s) => s.trim()).filter(Boolean);
    if (!list.length || list.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) die("That doesn't look like an email address: " + email);
    setVar("ALLOWED_EMAIL", list.join(",")); ok("Allowed email set: " + list.join(", ")); n++;
  }
  const team = get("team");
  if (team !== undefined) {
    const t = team.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(t)) die("The team domain should look like yourteam.cloudflareaccess.com");
    setVar("ACCESS_TEAM", t); ok("Access team set: " + t); n++;
  }
  const aud = get("aud");
  if (aud !== undefined) {
    if (!/^[0-9a-f]{64}$/i.test(aud.trim())) die("The AUD tag should be 64 letters and numbers (0-9, a-f).");
    setVar("ACCESS_AUD", aud.trim()); ok("Access AUD tag set"); n++;
  }
  const prof = get("profile");
  if (prof !== undefined) {
    let p; try { p = JSON.parse(readFileSync(prof, "utf8")); } catch (e) { die("The profile isn't valid JSON: " + e.message); }
    const problems = checkProfile(p);
    if (problems.length) die("Profile problems:\n  - " + problems.join("\n  - "));
    setVar("PROFILE", JSON.stringify(p)); ok("Taste profile set"); n++;
  }
  if (!n) die("Nothing to set. Options: --email, --team, --aud, --profile file.json");
  console.log("\nRun  node setup.mjs deploy  to put the change live.");
}
function checkProfile(p) {
  const out = [];
  if (!p || typeof p !== "object" || Array.isArray(p)) return ["it should be a JSON object { … }"];
  for (const k of ["average", "loved"]) if (p[k] !== undefined && !(typeof p[k] === "number" && p[k] >= 1 && p[k] <= 5)) out.push(`${k} should be a number from 1 to 5`);
  for (const k of ["name", "taste", "avoid", "avoid_words", "display_only"]) if (p[k] !== undefined && typeof p[k] !== "string") out.push(`${k} should be text`);
  if (p.region_avg !== undefined && (typeof p.region_avg !== "object" || Object.values(p.region_avg).some((v) => typeof v !== "number"))) out.push('region_avg should look like {"Burgundy": 4.0}');
  if (p.misses !== undefined && !Array.isArray(p.misses)) out.push('misses should be a list like [{"style": "Canadian blend", "label": "Canadian blends"}]');
  return out;
}

function deploy() {
  console.log("Deploying…");
  login();
  if (placeholder(pick(/database_id\s*=\s*"([^"]*)"/, toml()))) die("Run  node setup.mjs create  first.");
  const r = wrangler(["deploy"]);
  if (r.code !== 0) {
    if (/workers\.dev subdomain|register a workers\.dev/i.test(r.out)) die("Cloudflare wants you to pick a workers.dev name first. In the dashboard open Workers & Pages; it asks for one on that page. Then run this step again.");
    die("Deploy failed. Wrangler said:\n" + r.out.trim().slice(-1200));
  }
  const url = pick(/(https:\/\/[^\s]+\.workers\.dev)/, r.out);
  if (url) saveState({ url });
  ok("Deployed" + (url ? ": " + url : ""));
  if (url && placeholder(getVar("ACCESS_AUD"))) console.log("\nNext: put the login lock in front of it (SETUP.md, step 6), then run  node setup.mjs access");
}

async function access() {
  const url = state().url;
  if (!url) die("Run  node setup.mjs deploy  first.");
  const r = await fetch(url + "/", { redirect: "manual" }).catch((e) => die("Couldn't reach " + url + ": " + e.message));
  const loc = r.headers.get("location") || "";
  if (r.status >= 300 && r.status < 400 && /cloudflareaccess\.com/.test(loc)) {
    const u = new URL(loc), team = u.hostname, aud = u.searchParams.get("kid") || "";
    ok("The login lock is on (" + team + ")");
    setVar("ACCESS_TEAM", team); ok("Access team set");
    if (/^[0-9a-f]{64}$/i.test(aud)) { setVar("ACCESS_AUD", aud); ok("Access AUD tag set (read from the login page)"); }
    else info("Couldn't read the AUD tag automatically. Copy it from the Access app's Overview tab, then run  node setup.mjs config --aud <tag>");
    console.log("\nRun  node setup.mjs deploy  to put it live.");
  } else {
    bad("The app isn't behind the login lock yet (it answered " + r.status + " instead of sending you to a sign-in page).");
    info("Follow SETUP.md step 6, wait a minute, and run this step again.");
  }
}

function hiddenInput(prompt) {
  return new Promise((res) => {
    if (!process.stdin.isTTY) { let d = ""; process.stdin.on("data", (c) => (d += c)).on("end", () => res(d.trim())); return; }
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(prompt)) process.stdout.write(prompt); };
    rl.question(prompt, (a) => { rl.close(); process.stdout.write("\n"); res(a.trim()); });
  });
}
async function checkKey(name, v) {
  if (name === "ANTHROPIC_API_KEY") {
    const r = await fetch("https://api.anthropic.com/v1/models?limit=1", { headers: { "x-api-key": v, "anthropic-version": "2023-06-01" } }).catch(() => null);
    return r ? (r.status === 200 ? "" : r.status === 401 ? "Anthropic says this key isn't valid." : "Anthropic answered " + r.status + ".") : "Couldn't reach Anthropic to check the key.";
  }
  if (name === "APIFY_TOKEN") {
    const r = await fetch("https://api.apify.com/v2/users/me", { headers: { authorization: "Bearer " + v } }).catch(() => null);
    return r ? (r.status === 200 ? "" : r.status === 401 ? "Apify says this token isn't valid." : "Apify answered " + r.status + ".") : "Couldn't reach Apify to check the token.";
  }
  return "";
}
async function secret(name) {
  if (!SECRETS[name]) die("Secret name should be one of: " + Object.keys(SECRETS).join(", "));
  const v = await hiddenInput(`Paste your ${name} (it won't show) and press Enter: `);
  if (!v) die("Nothing entered.");
  const problem = await checkKey(name, v);
  if (problem) die(problem + " Nothing was saved.");
  ok("Key works");
  const r = wrangler(["secret", "put", name], v);
  if (r.code !== 0) die("Couldn't save it to Cloudflare. Wrangler said:\n" + r.out.trim().slice(-600));
  ok(name + " saved to your Cloudflare worker (it never goes in a file)");
}

async function status() {
  console.log(`Setup status for ${APP.name}\n`);
  const nodeOk = Number(process.versions.node.split(".")[0]) >= 18;
  nodeOk ? ok("Node.js " + process.versions.node) : bad("Node.js 18 or newer is needed (you have " + process.versions.node + ")");
  const who = wrangler(["whoami"]), signed = who.code === 0 && !/not authenticated|You are not/i.test(who.out);
  signed ? ok("Signed in to Cloudflare") : bad("Not signed in to Cloudflare  →  npx wrangler login");
  const t = existsSync("wrangler.toml") ? toml() : "";
  !placeholder(pick(/database_id\s*=\s*"([^"]*)"/, t)) ? ok("Database and bucket created") : bad("Database and bucket not created  →  node setup.mjs create");
  !placeholder(t && getVar("ALLOWED_EMAIL")) ? ok("Allowed email: " + getVar("ALLOWED_EMAIL")) : bad("Allowed email not set  →  node setup.mjs config --email you@example.com");
  let prof = null; try { prof = t ? JSON.parse(getVar("PROFILE")) : null; } catch {}
  prof && prof.name !== "Sam" ? ok("Taste profile set") : bad("Taste profile is still the example  →  see SETUP.md step 4");
  const url = state().url;
  url ? ok("Deployed: " + url) : bad("Not deployed yet  →  node setup.mjs deploy");
  if (url) {
    const r = await fetch(url + "/", { redirect: "manual" }).catch(() => null);
    r && r.status >= 300 && r.status < 400 && /cloudflareaccess\.com/.test(r.headers.get("location") || "") ? ok("Login lock is on") : bad("Login lock not on yet  →  SETUP.md step 6");
  }
  !placeholder(t && getVar("ACCESS_AUD")) && !placeholder(t && getVar("ACCESS_TEAM")) ? ok("Access settings filled in") : bad("Access settings not filled in  →  node setup.mjs access");
  if (signed && url) {
    const names = (json(wrangler(["secret", "list"]).stdout) || []).map((s) => s.name);
    for (const [k, why] of Object.entries(SECRETS)) names.includes(k) ? ok(k + " saved") : info("○ " + k + " not set (optional, for " + why + ")  →  node setup.mjs secret " + k);
  }
}

function help() {
  console.log(`${APP.name} setup. Steps, in order:

  npx wrangler login                     sign in to Cloudflare (opens a browser)
  node setup.mjs create                  make the database and photo bucket, fill in wrangler.toml
  node setup.mjs config --email <you>    who is allowed in (comma separated for more than one)
  node setup.mjs config --profile <file> your taste profile (see profile.example.json)
  node setup.mjs deploy                  put the app live and print its address
  (turn on the login lock: SETUP.md step 6)
  node setup.mjs access                  read the login lock's settings and fill them in
  node setup.mjs deploy                  again, so the lock settings take effect
  node setup.mjs secret ANTHROPIC_API_KEY   optional, checks the key then saves it
  node setup.mjs secret APIFY_TOKEN         optional, checks the token then saves it
  node setup.mjs status                  what's done and what's left`);
}

const [cmd, ...rest] = process.argv.slice(2);
const cmds = { create, config: () => config(rest), deploy, access, secret: () => secret(rest[0]), status, help };
await (cmds[cmd] || help)();
