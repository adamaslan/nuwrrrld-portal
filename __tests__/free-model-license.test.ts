/**
 * Unit tests for the refresh-free-models license gate. Mocked fetch, no
 * network. A model is approved only with an allowed license tag AND a LICENSE
 * file in its Hugging Face repo; everything else is held.
 */
import { describe, expect, it } from "vitest";
import { evaluateLicense, gateByLicense } from "../scripts/free-model-license.mjs";

const file = (rfilename: string) => ({ rfilename });

describe("evaluateLicense", () => {
  it("approves Apache-2.0 with a LICENSE file", () => {
    const v = evaluateLicense({ cardData: { license: "apache-2.0" }, siblings: [file("README.md"), file("LICENSE")] });
    expect(v.approved).toBe(true);
  });

  it("falls back to the license: tag when cardData has none", () => {
    const v = evaluateLicense({ tags: ["license:mit"], siblings: [file("LICENSE.md")] });
    expect(v).toMatchObject({ approved: true, license: "mit" });
  });

  it("holds a declared allowed license when the repo has no LICENSE file", () => {
    const v = evaluateLicense({ cardData: { license: "apache-2.0" }, siblings: [file("README.md")] });
    expect(v.approved).toBe(false);
    expect(v.reason).toMatch(/no LICENSE file/);
  });

  it("holds license 'other' even with a LICENSE file", () => {
    const v = evaluateLicense({ cardData: { license: "other" }, siblings: [file("LICENSE")] });
    expect(v.approved).toBe(false);
  });

  it("holds when no license is declared or metadata is missing", () => {
    expect(evaluateLicense({ siblings: [file("LICENSE")] }).approved).toBe(false);
    expect(evaluateLicense(null).approved).toBe(false);
  });
});

describe("gateByLicense", () => {
  const info: Record<string, unknown> = {
    "org/good": { cardData: { license: "mit" }, siblings: [file("LICENSE")] },
    "org/nofile": { cardData: { license: "apache-2.0" }, siblings: [file("README.md")] },
  };
  const fetchImpl = async (url: string) => {
    const id = url.replace("https://huggingface.co/api/models/", "");
    return id in info
      ? new Response(JSON.stringify(info[id]), { status: 200 })
      : new Response("nope", { status: 404 });
  };

  it("keeps approved models in order and holds the rest with reasons", async () => {
    const hf = new Map<string, string | null>([
      ["a/good:free", "org/good"],
      ["b/nofile:free", "org/nofile"],
      ["c/nohf:free", null],
      ["d/missing:free", "org/missing"],
    ]);
    const logs: string[] = [];
    const out = await gateByLicense([...hf.keys()], hf, fetchImpl as typeof fetch, (l: string) => logs.push(l));
    expect(out.approved).toEqual(["a/good:free"]);
    expect(out.held.map((h: { model: string }) => h.model)).toEqual(["b/nofile:free", "c/nohf:free", "d/missing:free"]);
    expect(logs.filter((l) => l.startsWith("  held")).length).toBe(3);
  });
});
