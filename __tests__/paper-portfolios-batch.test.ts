import { beforeEach, describe, expect, it, vi } from "vitest";

const sqlMock = vi.hoisted(() => {
  const queue: unknown[] = [];
  let failing = false;
  const fn = Object.assign(
    (..._args: unknown[]) => {
      fn.calls += 1;
      if (failing) return new Promise((_, reject) => setTimeout(() => reject(new Error("boom")), 0));
      return Promise.resolve(queue.shift() ?? []);
    },
    {
      calls: 0,
      reset: () => { fn.calls = 0; queue.length = 0; failing = false; },
      resolveOnce: (rows: unknown[]) => { queue.push(rows); },
      fail: () => { failing = true; },
    },
  );
  return fn;
});
vi.mock("@/lib/db", () => ({ default: sqlMock }));

import { getLatestNavByAccount, getLatestRunsAnySlot, getLatestRunsBySlot } from "@/lib/paper-db";
import { PAPER_ACCOUNTS } from "@/lib/shared/paper-policy";

const runRow = (account: string) => ({
  id: "r", account, trade_date: "2026-10-02", slot: "settle", status: "ok",
  started_at: "2026-10-02T21:00:00Z", finished_at: null, detail: { metrics: { m: 1 } },
});

describe("batched paper reads", () => {
  beforeEach(() => sqlMock.reset());

  it("issues exactly one query per batch and keys results by account", async () => {
    sqlMock.resolveOnce([runRow("t1"), runRow("spy")]);
    const runs = await getLatestRunsBySlot(PAPER_ACCOUNTS, "settle");
    expect(sqlMock.calls).toBe(1);
    expect([...runs.keys()]).toEqual(["t1", "spy"]);
    expect(runs.get("t1")?.detail?.metrics).toEqual({ m: 1 });

    sqlMock.resolveOnce([
      { account: "t1", trade_date: "2026-10-02", slot: "settle", cash: "1", positions_mv: "2", nav: "3",
        day_return: null, total_return: "0.1", positions_n: "1", turnover: "0" },
    ]);
    const navs = await getLatestNavByAccount(PAPER_ACCOUNTS);
    expect(sqlMock.calls).toBe(2);
    expect(navs.get("t1")).toMatchObject({ nav: 3, dayReturn: null, totalReturn: 0.1, tradeDate: "2026-10-02" });
    expect(navs.has("t2")).toBe(false);
  });

  it("swallows errors for slot/nav batches but propagates for any-slot", async () => {
    sqlMock.fail();
    expect((await getLatestRunsBySlot(PAPER_ACCOUNTS, "settle")).size).toBe(0);
    expect((await getLatestNavByAccount(PAPER_ACCOUNTS)).size).toBe(0);
    let thrown: unknown = null;
    try {
      await getLatestRunsAnySlot(PAPER_ACCOUNTS);
    } catch (e) {
      thrown = e;
    }
    expect(String(thrown)).toContain("boom");
  });
});
