import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  user: vi.fn(),
  update: vi.fn(),
  getUser: vi.fn(),
  findRequest: vi.fn(),
  countPending: vi.fn(),
  insertRequest: vi.fn(),
  decideRequest: vi.fn(),
  findInviteByCode: vi.fn(),
  getOrCreateInvite: vi.fn(),
  countInviteUses: vi.fn(),
  recordInviteUse: vi.fn(),
  send: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: m.auth,
  currentUser: m.user,
  clerkClient: async () => ({
    users: { updateUserMetadata: m.update, getUser: m.getUser },
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/beta-program-db", () => ({
  BetaProgramUnavailable: class BetaProgramUnavailable extends Error {},
  findRequest: m.findRequest,
  countPendingRequests: m.countPending,
  insertRequest: m.insertRequest,
  decideRequest: m.decideRequest,
  findInviteByCode: m.findInviteByCode,
  getOrCreateInvite: m.getOrCreateInvite,
  countInviteUses: m.countInviteUses,
  recordInviteUse: m.recordInviteUse,
}));
vi.mock("@/lib/notify/brevo", () => ({
  createBrevoProvider: () => ({ send: m.send }),
}));

import {
  acceptBetaInvite,
  approveBetaRequest,
  getBetaProgramState,
  getMyInviteLink,
  rejectBetaRequest,
  requestBeta,
} from "@/lib/beta-program-actions";
import {
  INVITES_PER_MEMBER,
  addMonthsDay,
  buildInviteGrant,
  invitesExhausted,
  notificationConfigured,
  parseBetaProgramConfig,
} from "@/lib/beta-program";
import { hasActiveBetaGrant } from "@/lib/beta-grant";
import { BetaProgramUnavailable } from "@/lib/beta-program-db";
import { __resetRateLimitState } from "@/lib/rate-limit";

const old = { ...process.env };

const visitor = () => ({
  primaryEmailAddressId: "email_1",
  publicMetadata: {},
  emailAddresses: [
    { id: "email_1", emailAddress: "Friend@Example.com", verification: { status: "verified" } },
  ],
});

const admin = () => ({
  primaryEmailAddressId: "email_a",
  twoFactorEnabled: true,
  publicMetadata: {},
  emailAddresses: [
    { id: "email_a", emailAddress: "owner@example.com", verification: { status: "verified" } },
  ],
});

const pendingRow = {
  clerkUserId: "user_new",
  email: "friend@example.com",
  status: "pending" as const,
  requestedAt: "2026-12-08T00:00:00Z",
  decidedAt: null,
  decidedBy: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  __resetRateLimitState();
  process.env.NWF_BETA_REQUESTS = "true";
  process.env.NWF_BETA_INVITES = "true";
  delete process.env.NWF_BETA_REQUESTS_PENDING_CAP;
  delete process.env.BETA_REQUEST_NOTIFY_TO;
  delete process.env.BETA_REQUEST_NOTIFY_FROM;
  delete process.env.BREVO_API_KEY;
  m.auth.mockResolvedValue({ userId: "user_new" });
  m.user.mockResolvedValue(visitor());
  m.findRequest.mockResolvedValue(null);
  m.countPending.mockResolvedValue(0);
  m.insertRequest.mockResolvedValue(true);
  m.decideRequest.mockResolvedValue(true);
  m.findInviteByCode.mockResolvedValue({ clerkUserId: "user_inviter" });
  m.getUser.mockResolvedValue({
    id: "user_inviter",
    publicMetadata: { beta: { tier: "pro", grantedAt: "2026-12-01", expiresAt: null } },
  });
  m.getOrCreateInvite.mockResolvedValue({ code: "abcDEF123_-x" });
  m.countInviteUses.mockResolvedValue(0);
  m.recordInviteUse.mockResolvedValue(true);
  m.send.mockResolvedValue({ ok: true, status: 200 });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...old };
  vi.restoreAllMocks();
});

describe("beta program config", () => {
  it("keeps both paths off unless each flag is exactly 'true'", () => {
    const c = parseBetaProgramConfig({});
    expect(c.requestsEnabled).toBe(false);
    expect(c.invitesEnabled).toBe(false);
    expect(parseBetaProgramConfig({ NWF_BETA_REQUESTS: "yes" }).requestsEnabled).toBe(false);
    expect(parseBetaProgramConfig({ NWF_BETA_INVITES: "true" }).invitesEnabled).toBe(true);
  });

  it("needs both addresses before any notification is configured", () => {
    expect(notificationConfigured(parseBetaProgramConfig({}))).toBe(false);
    expect(
      notificationConfigured(
        parseBetaProgramConfig({
          BETA_REQUEST_NOTIFY_TO: "a@b.c",
          BETA_REQUEST_NOTIFY_FROM: "n@d.e",
        }),
      ),
    ).toBe(true);
  });

  it("adds calendar months without rolling into the next one", () => {
    expect(addMonthsDay(new Date("2026-12-08T12:00:00Z"), 2)).toBe("2027-02-08");
    expect(addMonthsDay(new Date("2027-01-31T12:00:00Z"), 1)).toBe("2027-02-28");
  });

  it("builds an invite grant the existing gate honours for two months, then expires", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const grant = buildInviteGrant(now);
    expect(grant).toMatchObject({ tier: "pro", grantedBy: "invite", expiresAt: "2027-02-08" });
    expect(hasActiveBetaGrant({ beta: grant }, new Date("2027-01-15T00:00:00Z"))).toBe(true);
    expect(hasActiveBetaGrant({ beta: grant }, new Date("2027-02-09T00:00:00Z"))).toBe(false);
    expect(invitesExhausted(INVITES_PER_MEMBER)).toBe(true);
    expect(invitesExhausted(INVITES_PER_MEMBER - 1)).toBe(false);
  });
});

describe("requestBeta", () => {
  it("records the request and sends no email by default", async () => {
    expect(await requestBeta()).toMatchObject({ ok: true, message: expect.stringContaining("Request sent") });
    expect(m.insertRequest).toHaveBeenCalledWith("user_new", "friend@example.com");
    expect(m.update).not.toHaveBeenCalled();
    expect(m.send).not.toHaveBeenCalled();
  });

  it("refuses while the flag is off, before any write", async () => {
    delete process.env.NWF_BETA_REQUESTS;
    expect(await requestBeta()).toMatchObject({ ok: false, error: expect.stringContaining("aren't open") });
    expect(m.insertRequest).not.toHaveBeenCalled();
  });

  it("is idempotent for members and duplicate requesters", async () => {
    m.user.mockResolvedValue({
      ...visitor(),
      publicMetadata: { beta: { tier: "pro", grantedAt: "2026-12-01", expiresAt: null } },
    });
    expect(await requestBeta()).toMatchObject({ ok: true });
    m.user.mockResolvedValue(visitor());
    m.findRequest.mockResolvedValue(pendingRow);
    expect(await requestBeta()).toMatchObject({ ok: true, message: expect.stringContaining("already") });
    expect(m.insertRequest).not.toHaveBeenCalled();
  });

  it("requires a verified primary email", async () => {
    m.user.mockResolvedValue({
      primaryEmailAddressId: "email_1",
      publicMetadata: {},
      emailAddresses: [{ id: "email_1", emailAddress: "x@y.z", verification: { status: "unverified" } }],
    });
    expect(await requestBeta()).toMatchObject({ ok: false, error: expect.stringContaining("erify") });
    expect(m.insertRequest).not.toHaveBeenCalled();
  });

  it("treats an approved request with no grant as revoked, and a rejected one as final", async () => {
    m.findRequest.mockResolvedValue({ ...pendingRow, status: "approved" });
    expect(await requestBeta()).toMatchObject({ ok: false, error: expect.stringContaining("revoked") });
    m.findRequest.mockResolvedValue({ ...pendingRow, status: "rejected" });
    expect(await requestBeta()).toMatchObject({ ok: false, error: expect.stringContaining("declined") });
    expect(m.insertRequest).not.toHaveBeenCalled();
  });

  it("refuses at the pending cap and fails closed when the count is unreadable", async () => {
    m.countPending.mockResolvedValue(500);
    expect(await requestBeta()).toMatchObject({ ok: false, error: expect.stringContaining("full") });
    m.countPending.mockRejectedValue(new BetaProgramUnavailable());
    expect(await requestBeta()).toMatchObject({ ok: false, error: expect.stringContaining("unavailable") });
    expect(m.insertRequest).not.toHaveBeenCalled();
  });

  it("emails the admin only when fully configured, and never fails a request over it", async () => {
    process.env.BETA_REQUEST_NOTIFY_TO = "adam@example.com";
    process.env.BETA_REQUEST_NOTIFY_FROM = "nwf@example.com";
    process.env.BREVO_API_KEY = "brevo-test-key";
    m.send.mockRejectedValue(new Error("provider down"));
    expect(await requestBeta()).toMatchObject({ ok: true });
    expect(m.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: ["adam@example.com"], subject: expect.stringContaining("beta") }),
      { timeoutMs: 10_000 },
    );
  });

  it("does not send without a Brevo key or on a duplicate request", async () => {
    process.env.BETA_REQUEST_NOTIFY_TO = "adam@example.com";
    process.env.BETA_REQUEST_NOTIFY_FROM = "nwf@example.com";
    expect(await requestBeta()).toMatchObject({ ok: true });
    process.env.BREVO_API_KEY = "brevo-test-key";
    m.insertRequest.mockResolvedValue(false);
    expect(await requestBeta()).toMatchObject({ ok: true, message: expect.stringContaining("already") });
    expect(m.send).not.toHaveBeenCalled();
  });

  it("denies signed-out calls", async () => {
    m.auth.mockResolvedValue({ userId: null });
    expect(await requestBeta()).toMatchObject({ ok: false });
  });
});

describe("acceptBetaInvite", () => {
  const code = "abcDEF123_-x";

  it("grants two months, records the use, and sends no email by default", async () => {
    expect(await acceptBetaInvite(code)).toMatchObject({ ok: true, message: expect.stringContaining("You're in") });
    expect(m.update).toHaveBeenCalledWith("user_new", {
      publicMetadata: { beta: expect.objectContaining({ tier: "pro", grantedBy: "invite", expiresAt: expect.any(String) }) },
    });
    expect(m.recordInviteUse).toHaveBeenCalledWith("user_inviter", "user_new");
    expect(m.send).not.toHaveBeenCalled();
  });

  it("rejects unknown, malformed and own codes", async () => {
    expect(await acceptBetaInvite("!!!")).toMatchObject({ ok: false, error: expect.stringContaining("isn't valid") });
    m.findInviteByCode.mockResolvedValue(null);
    expect(await acceptBetaInvite(code)).toMatchObject({ ok: false, error: expect.stringContaining("isn't valid") });
    m.findInviteByCode.mockResolvedValue({ clerkUserId: "user_new" });
    expect(await acceptBetaInvite(code)).toMatchObject({ ok: false, error: expect.stringContaining("own invite") });
    expect(m.update).not.toHaveBeenCalled();
  });

  it("dies with the inviter's membership", async () => {
    m.getUser.mockResolvedValue({ id: "user_inviter", publicMetadata: {} });
    expect(await acceptBetaInvite(code)).toMatchObject({ ok: false, error: expect.stringContaining("no longer active") });
    expect(m.update).not.toHaveBeenCalled();
  });

  it("stops at ten uses and rolls the grant back when the use cannot be recorded", async () => {
    m.countInviteUses.mockResolvedValue(INVITES_PER_MEMBER);
    expect(await acceptBetaInvite(code)).toMatchObject({ ok: false, error: expect.stringContaining("no invites left") });
    expect(m.update).not.toHaveBeenCalled();

    m.countInviteUses.mockResolvedValue(9);
    m.recordInviteUse.mockResolvedValue(false);
    expect(await acceptBetaInvite(code)).toMatchObject({ ok: false });
    expect(m.update).toHaveBeenLastCalledWith("user_new", { publicMetadata: { beta: null } });
  });

  it("refuses while the invite flag is off", async () => {
    delete process.env.NWF_BETA_INVITES;
    expect(await acceptBetaInvite(code)).toMatchObject({ ok: false, error: expect.stringContaining("aren't open") });
    expect(m.update).not.toHaveBeenCalled();
  });
});

describe("getMyInviteLink", () => {
  it("is members-only and reports remaining invites", async () => {
    m.countInviteUses.mockResolvedValue(3);
    expect(await getMyInviteLink()).toMatchObject({ ok: false, error: expect.stringContaining("members") });
    m.user.mockResolvedValue({
      ...visitor(),
      publicMetadata: { beta: { tier: "pro", grantedAt: "2026-12-01", expiresAt: null } },
    });
    expect(await getMyInviteLink()).toMatchObject({
      ok: true,
      url: "/beta?invite=abcDEF123_-x",
      remaining: INVITES_PER_MEMBER - 3,
    });
  });
});

describe("approveBetaRequest / rejectBetaRequest", () => {
  beforeEach(() => {
    process.env.NULOGDASH_ADMIN_EMAILS = "owner@example.com";
    process.env.NULOGDASH_REQUIRE_MFA = "true";
    m.auth.mockResolvedValue({ userId: "user_owner" });
    m.user.mockResolvedValue(admin());
    m.findRequest.mockResolvedValue(pendingRow);
  });

  it("approves with the panel's no-expiry grant and marks the row decided", async () => {
    expect(await approveBetaRequest({ userId: "user_new" })).toMatchObject({ ok: true });
    expect(m.update).toHaveBeenCalledWith("user_new", {
      publicMetadata: { beta: expect.objectContaining({ tier: "pro", grantedBy: "admin", expiresAt: null }) },
    });
    expect(m.decideRequest).toHaveBeenCalledWith("user_new", "user_owner", "approved");
  });

  it("rejects without touching the account", async () => {
    expect(await rejectBetaRequest({ userId: "user_new" })).toMatchObject({ ok: true });
    expect(m.update).not.toHaveBeenCalled();
    expect(m.decideRequest).toHaveBeenCalledWith("user_new", "user_owner", "rejected");
  });

  it("requires the configured admin gate and MFA", async () => {
    m.user.mockResolvedValue({ ...admin(), twoFactorEnabled: false });
    await expect(approveBetaRequest({ userId: "user_new" })).rejects.toThrow("configured MFA");
    m.auth.mockResolvedValue({ userId: null });
    await expect(rejectBetaRequest({ userId: "user_new" })).rejects.toThrow("Not authenticated");
    expect(m.update).not.toHaveBeenCalled();
  });

  it("refuses to decide a request that is no longer pending", async () => {
    m.findRequest.mockResolvedValue({ ...pendingRow, status: "approved" });
    expect(await approveBetaRequest({ userId: "user_new" })).toMatchObject({ ok: false, error: expect.stringContaining("no longer pending") });
    expect(m.update).not.toHaveBeenCalled();
    m.decideRequest.mockResolvedValue(false);
    expect(await rejectBetaRequest({ userId: "user_new" })).toMatchObject({ ok: false, error: expect.stringContaining("no longer pending") });
  });
});

describe("getBetaProgramState", () => {
  it("reports flags, membership and a valid invite code; drops malformed codes", async () => {
    expect(await getBetaProgramState("abcDEF123_-x")).toMatchObject({
      requestsEnabled: true,
      invitesEnabled: true,
      member: false,
      inviteCode: "abcDEF123_-x",
    });
    expect((await getBetaProgramState("bad code!!")).inviteCode).toBeNull();
    m.auth.mockResolvedValue({ userId: null });
    expect(await getBetaProgramState("abcDEF123_-x")).toMatchObject({ member: false, request: null });
  });
});
