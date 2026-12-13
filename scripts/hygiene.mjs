#!/usr/bin/env node
// Brand and repo hygiene check. Fails CI on: em dashes, the capitalized
// brand word, private employer references, committed env files, and
// anything shaped like a secret or private key.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

const join = (...parts) => parts.join("");
const rules = [
  { name: "em dash", re: new RegExp("\u2014") },
  { name: "capitalized brand word (write solmarshal in lowercase)", re: new RegExp(join("\\b", "Sol", "marshal", "\\b")) },
  { name: "private employer reference", re: new RegExp(join("\\b(", "Cit", "rix|", "C", "SG|", "Cloud ", "Software ", "Group)\\b"), "i") },
  { name: "private key block", re: new RegExp(join("-----BEGIN [A-Z ]*", "PRIVATE ", "KEY-----")) },
  { name: "GitHub token", re: new RegExp(join("\\b(gh", "[pousr]_[A-Za-z0-9]{30,}|github", "_pat_[A-Za-z0-9_]{30,})")) },
  { name: "npm token", re: new RegExp(join("\\bnp", "m_[A-Za-z0-9]{30,}")) },
  { name: "AWS access key", re: new RegExp(join("\\bAK", "IA[0-9A-Z]{16}\\b")) },
  { name: "Slack token", re: new RegExp(join("\\bxo", "x[abprs]-[A-Za-z0-9-]{10,}")) },
  { name: "OpenAI style key", re: new RegExp(join("\\bs", "k-[A-Za-z0-9_-]{32,}")) },
  { name: "Google API key", re: new RegExp(join("\\bAI", "za[0-9A-Za-z_-]{35}\\b")) },
  { name: "Solana keypair array", re: /\[\s*(\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/ },
  { name: "hardcoded API key assignment", re: new RegExp(join("(HELIUS|GOPLUS)_API_KEY\\s*[=:]\\s*['\"]?[A-Za-z0-9-]{16,}")) },
];

const skip = [/^package-lock\.json$/, /(^|\/)node_modules\//, /(^|\/)dist\//, /(^|\/)coverage\//, /\.(png|jpg|jpeg|gif|ico|webp|tgz)$/];
const forbiddenFiles = [/(^|\/)\.env(\..+)?$/, /\.(pem|key|p12|pfx)$/, /(^|\/)id_(rsa|ed25519)/];

let files;
try {
  files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
} catch {
  console.error("hygiene: git ls-files failed, run inside the repo.");
  process.exit(2);
}

const problems = [];
for (const file of files) {
  if (forbiddenFiles.some((re) => re.test(file)) && !file.endsWith(".env.example")) {
    problems.push(file + ": file type must never be committed");
    continue;
  }
  if (skip.some((re) => re.test(file))) continue;
  let text;
  try {
    if (statSync(file).size > 2_000_000) continue;
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  text.split("\n").forEach((line, i) => {
    for (const rule of rules) {
      if (rule.re.test(line)) problems.push(file + ":" + (i + 1) + ": " + rule.name);
    }
  });
}

if (problems.length > 0) {
  console.error("hygiene: " + problems.length + " problem(s)");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log("hygiene: ok (" + files.length + " files, zero em dashes, zero secrets, lowercase brand)");
