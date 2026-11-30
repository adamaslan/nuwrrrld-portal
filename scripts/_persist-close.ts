import fs from "fs";
for (const l of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
}
delete process.env.OPENROUTER_API_KEY;
async function main() {
  const { runAccountSlot } = await import("../lib/paper-engine");
  const { PAPER_ACCOUNTS } = await import("../lib/shared/paper-policy");
  for (const a of PAPER_ACCOUNTS) {
    try {
      const r = await runAccountSlot(a, "2026-10-05", "preopen", { late: true });
      console.log(a, r.status, "cands", r.candidatesN, "orders", r.ordersN, r.alreadyRan ? "(already ran)" : "");
    } catch (e) { console.error(a, "ERR", e instanceof Error ? e.message : e); }
  }
}
main();
