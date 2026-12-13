#!/usr/bin/env node
// Health check for the built packages. Spawns the real stdio binaries and
// runs initialize + tools/list, then boots the HTTP transport and hits /health.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";

const EXPECTED_TOOLS = [
  "build_swap_transaction",
  "check_agent_policy",
  "check_launchpad_site",
  "check_token_risk",
  "check_watchlist",
  "get_nft_collection",
  "get_safe_onboarding_guide",
  "get_swap_quote",
  "get_token_info",
  "get_wallet_nfts",
  "get_wallet_portfolio",
  "plan_token_launch",
  "prepare_nft_purchase",
  "search_tokens",
  "verify_fee_claims",
];
const version = JSON.parse(readFileSync("packages/mcp/package.json", "utf8")).version;

function fail(msg) {
  console.error("smoke: FAIL " + msg);
  process.exit(1);
}

function stdioSmoke(label, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env } });
    let buf = "";
    let stderr = "";
    const pending = new Map();
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(label + ": timed out. stderr: " + stderr));
    }, 15000);
    child.stderr.on("data", (d) => (stderr += d));
    child.stdout.on("data", (d) => {
      buf += d;
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      }
    });
    const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");
    const request = (id, method, params) =>
      new Promise((res) => {
        pending.set(id, res);
        send({ jsonrpc: "2.0", id, method, params });
      });
    (async () => {
      const init = await request(1, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "solmarshal-ci-smoke", version: "1.0.0" },
      });
      if (init.error) throw new Error(label + ": initialize error " + JSON.stringify(init.error));
      const info = init.result.serverInfo;
      if (info.name !== "solmarshal") throw new Error(label + ": unexpected server name " + info.name);
      if (info.version !== version) throw new Error(label + ": version " + info.version + " != package " + version);
      if (!/^solmarshal /.test(init.result.instructions ?? "")) throw new Error(label + ": instructions must start with lowercase solmarshal");
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      const list = await request(2, "tools/list", {});
      const names = list.result.tools.map((t) => t.name).sort();
      if (JSON.stringify(names) !== JSON.stringify(EXPECTED_TOOLS)) throw new Error(label + ": tools " + names.join(","));
      for (const tool of list.result.tools) {
        if (tool.annotations?.readOnlyHint !== true || tool.annotations?.destructiveHint !== false) {
          throw new Error(label + ": " + tool.name + " must be annotated readOnlyHint true and destructiveHint false");
        }
      }
      const guide = await request(3, "tools/call", { name: "get_safe_onboarding_guide", arguments: { goal: "set up an AI agent" } });
      const payload = JSON.parse(guide.result.content[0].text);
      if (guide.result.isError || payload.readOnly !== true) throw new Error(label + ": onboarding call failed");
      clearTimeout(timer);
      child.kill();
      console.log("smoke: ok " + label + " (initialize " + info.name + "@" + info.version + ", " + names.length + " tools, tools/call ok)");
      resolve();
    })().catch((e) => {
      clearTimeout(timer);
      child.kill();
      reject(e);
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

async function httpSmoke() {
  const port = await freePort();
  const child = spawn(process.execPath, ["packages/mcp/dist/cli.js", "http"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
  });
  try {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch("http://127.0.0.1:" + port + "/health");
        const body = await res.json();
        if (res.status !== 200 || body.ok !== true || body.readOnly !== true) throw new Error("bad health " + JSON.stringify(body));
        console.log("smoke: ok http /health (" + res.status + ", service " + body.service + ")");
        return;
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("bad health")) throw e;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    throw new Error("http server never became healthy");
  } finally {
    child.kill();
  }
}

async function cliFlags() {
  const out = await new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ["packages/cli/bin/solmarshal.js", "--version"]);
    let s = "";
    c.stdout.on("data", (d) => (s += d));
    c.on("close", (code) => (code === 0 ? resolve(s.trim()) : reject(new Error("cli --version exit " + code))));
  });
  if (out !== JSON.parse(readFileSync("packages/cli/package.json", "utf8")).version) throw new Error("cli --version printed " + out);
  console.log("smoke: ok @solmarshal/cli --version " + out);
}

try {
  await stdioSmoke("@solmarshal/mcp stdio", ["packages/mcp/dist/cli.js"]);
  await stdioSmoke("@solmarshal/cli stdio", ["packages/cli/bin/solmarshal.js"]);
  await stdioSmoke("solmarshal-mcp alias stdio", ["packages/solmarshal-mcp/bin/solmarshal-mcp.js"]);
  await cliFlags();
  await httpSmoke();
  console.log("smoke: all checks passed");
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
