import { randomBytes } from "node:crypto";
import type { Identity, IdentitySession, PendingLogin } from "./identity.js";
import { AuthenticationError } from "./identity.js";
interface Session {
  identity: IdentitySession;
  expires: number;
  flight?: Promise<IdentitySession>;
}
export class Sessions {
  private sessions = new Map<string, Session>();
  private pending = new Map<string, PendingLogin>();
  constructor(private lifetimeMs: number) {}
  private prune() {
    const now = Date.now();
    for (const [id, s] of this.sessions) if (s.expires <= now) this.sessions.delete(id);
    for (const [id, s] of this.pending) if (s.expires <= now) this.pending.delete(id);
  }
  begin(pending: PendingLogin): string {
    this.prune();
    if (this.pending.size >= 1000) throw new Error("Too many pending logins");
    const id = randomBytes(32).toString("base64url");
    this.pending.set(id, pending);
    return id;
  }
  consume(id: string | undefined): PendingLogin | null {
    this.prune();
    if (!id) return null;
    const pending = this.pending.get(id);
    this.pending.delete(id);
    return pending ?? null;
  }
  create(identity: IdentitySession): string {
    this.prune();
    if (this.sessions.size >= 10_000) throw new Error("Too many sessions");
    const id = randomBytes(32).toString("base64url");
    this.sessions.set(id, { identity, expires: Date.now() + this.lifetimeMs });
    return id;
  }
  peek(id: string | undefined): IdentitySession | null {
    this.prune();
    return id ? (this.sessions.get(id)?.identity ?? null) : null;
  }
  delete(id: string | undefined) {
    if (id) this.sessions.delete(id);
  }
  async get(id: string | undefined, identity: Identity, force = false): Promise<IdentitySession> {
    this.prune();
    const s = id ? this.sessions.get(id) : undefined;
    if (!s) throw new AuthenticationError("Sign in required");
    if (s.identity.accessExpires > Date.now() + 30_000 && !force) return s.identity;
    if (!s.flight) {
      s.flight = identity
        .refresh(s.identity)
        .then((value) => {
          s.identity = value;
          return value;
        })
        .catch((error: unknown) => {
          if (error instanceof AuthenticationError) this.delete(id);
          throw error;
        })
        .finally(() => {
          delete s.flight;
        });
    }
    return s.flight;
  }
}
