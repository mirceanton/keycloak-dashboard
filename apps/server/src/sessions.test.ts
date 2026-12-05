import { expect, it, vi } from "vitest";
import { Sessions } from "./sessions.js";
import { AuthenticationError, type Identity, type IdentitySession } from "./identity.js";
const session = (): IdentitySession => ({
  subject: "u",
  user: { name: "User", email: null },
  roles: {},
  accessExpires: Date.now() - 1,
  idToken: "id",
  refreshToken: "refresh",
});
it("serializes concurrent refreshes so rotating refresh tokens are used once", async () => {
  const store = new Sessions(60_000);
  const id = store.create(session());
  const refresh = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { ...session(), accessExpires: Date.now() + 60_000 };
  });
  await Promise.all([
    store.get(id, { refresh } as unknown as Identity),
    store.get(id, { refresh } as unknown as Identity),
  ]);
  expect(refresh).toHaveBeenCalledTimes(1);
});
it("expires local sessions and pending logins; consumes login state only once", () => {
  vi.useFakeTimers();
  try {
    const store = new Sessions(1000);
    const id = store.create(session());
    const flow = store.begin({ verifier: "v", state: "s", nonce: "n", expires: Date.now() + 1000 });
    expect(store.consume(flow)?.state).toBe("s");
    expect(store.consume(flow)).toBeNull();
    vi.advanceTimersByTime(1001);
    expect(store.peek(id)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
it("destroys sessions on invalid refresh, retains them on temporary upstream failure", async () => {
  const store = new Sessions(60_000);
  const id = store.create(session());
  await expect(
    store.get(id, {
      refresh: async () => {
        throw new Error("Unavailable");
      },
    } as unknown as Identity),
  ).rejects.toThrow();
  expect(store.peek(id)).not.toBeNull();
  await expect(
    store.get(id, {
      refresh: async () => {
        throw new AuthenticationError("Expired");
      },
    } as unknown as Identity),
  ).rejects.toThrow();
  expect(store.peek(id)).toBeNull();
});
