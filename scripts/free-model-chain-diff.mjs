#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const chainPath = "lib/openrouter.ts";
const baseSha = process.env.BASE_SHA ?? "HEAD";

function parseChain(source, label) {
  const match = source.match(/export const FREE_MODEL_CHAIN = \[([\s\S]*?)\] as const;/);
  if (!match) throw new Error(`Could not parse FREE_MODEL_CHAIN from ${label}`);
  return [...match[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1]);
}

const previous = execFileSync("git", ["show", `${baseSha}:${chainPath}`], { encoding: "utf8" });
const current = await readFile(chainPath, "utf8");
const previousModels = parseChain(previous, `${baseSha}:${chainPath}`);
const currentModels = parseChain(current, chainPath);
const previousSet = new Set(previousModels);
const currentSet = new Set(currentModels);
const added = currentModels.filter((model) => !previousSet.has(model));
const removed = previousModels.filter((model) => !currentSet.has(model));

console.log(`changed=${added.length > 0 || removed.length > 0}`);
console.log(`added=${added.join(", ")}`);
console.log(`removed=${removed.join(", ")}`);
