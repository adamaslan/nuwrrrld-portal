import { describe, expect, it } from "vitest";
import { classifyRunCompleteness, type RunLogRow } from "@/lib/shared/universe-freshness";

const chunk: RunLogRow = { complete: false, status: "ok" };
const final = (status: string | null): RunLogRow => ({ complete: true, status });

describe("classifyRunCompleteness", () => {
  it("is partial when no rows were logged for the run (fail closed)", () => {
    expect(classifyRunCompleteness([])).toBe("partial");
  });

  it("is partial when only per-chunk rows exist and no final post was logged", () => {
    expect(classifyRunCompleteness([chunk, chunk, chunk])).toBe("partial");
  });

  it("is complete when a final post with status ok was logged", () => {
    expect(classifyRunCompleteness([chunk, chunk, final("ok")])).toBe("complete");
  });

  it("is complete when the final post is degraded", () => {
    expect(classifyRunCompleteness([chunk, final("degraded")])).toBe("complete");
  });

  it("is partial when the final post is partial or fail", () => {
    expect(classifyRunCompleteness([final("partial")])).toBe("partial");
    expect(classifyRunCompleteness([final("fail")])).toBe("partial");
  });

  it("is partial when the final post has no recorded status", () => {
    expect(classifyRunCompleteness([final(null)])).toBe("partial");
  });

  it("uses the final post even when chunk rows follow it in the list", () => {
    expect(classifyRunCompleteness([final("ok"), chunk])).toBe("complete");
  });
});
