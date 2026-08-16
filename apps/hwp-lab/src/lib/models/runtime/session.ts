import { randomBytes as nodeRandomBytes } from "node:crypto";
import type { ProviderId, Selection } from "./schemas";

const COOKIE_NAME = "auto_hwp_model_session";
const IDLE_TTL_MS = 60 * 60 * 1_000;
const MAX_SESSIONS = 128;

type StoreOptions = {
  readonly now: () => number;
  readonly randomBytes: () => Uint8Array;
};

type SessionSecrets = {
  openRouterKey: string | undefined;
  selection: Selection | undefined;
  readonly jobs: Map<string, string>;
};

type SessionRecord = {
  readonly id: string;
  lastSeenAt: number;
  readonly secrets: SessionSecrets;
  readonly activeLanes: Set<string>;
};

export type CreatedSession = { readonly id: string; readonly cookie: string };
export type PublicSessionStatus = { readonly connectedProviders: readonly ProviderId[] };
export type JobLease =
  | { readonly ok: true; readonly release: () => void }
  | { readonly ok: false; readonly error: "runtime_busy" | "session_missing" };

export interface SessionStore {
  create(secure: boolean): CreatedSession;
  rotate(id: string, secure: boolean): CreatedSession | undefined;
  get(id: string): PublicSessionStatus | undefined;
  setOpenRouterKey(id: string, key: string): boolean;
  getOpenRouterKey(id: string): string | undefined;
  clearOpenRouterKey(id: string): boolean;
  getSelection(id: string): Selection | undefined;
  setSelection(id: string, selection: Selection): boolean;
  clearSelection(id: string): boolean;
  clearSelectionIfMatching(id: string, selection: Selection): boolean;
  setJobSecret(id: string, name: string, secret: string): boolean;
  takeJobSecret(id: string, name: string): string | undefined;
  publicStatus(id: string): PublicSessionStatus | undefined;
  acquireJob(id: string, provider: ProviderId, lane: "auth" | "edit"): JobLease;
  delete(id: string): void;
  cleanup(): number;
  size(): number;
}

function cookie(id: string, secure: boolean): string {
  return `${COOKIE_NAME}=${id}; HttpOnly; SameSite=Lax; Path=/api${secure ? "; Secure" : ""}`;
}

export function readSessionCookie(header: string | null): string | undefined {
  if (header === null) return undefined;
  for (const part of header.split(";")) {
    const [name, value, extra] = part.trim().split("=");
    if (name === COOKIE_NAME && value !== undefined && extra === undefined && /^[A-Za-z0-9_-]{43}$/.test(value)) return value;
  }
  return undefined;
}

export function createSessionStore(options: StoreOptions): SessionStore {
  const sessions = new Map<string, SessionRecord>();

  function lookup(id: string): SessionRecord | undefined {
    const record = sessions.get(id);
    if (record === undefined) return undefined;
    if (options.now() - record.lastSeenAt >= IDLE_TTL_MS) {
      sessions.delete(id);
      return undefined;
    }
    record.lastSeenAt = options.now();
    return record;
  }

  function evictForInsert(): void {
    for (const [id, record] of sessions) {
      if (options.now() - record.lastSeenAt >= IDLE_TTL_MS) sessions.delete(id);
    }
    if (sessions.size < MAX_SESSIONS) return;
    let oldest: SessionRecord | undefined;
    for (const record of sessions.values()) {
      if (oldest === undefined || record.lastSeenAt < oldest.lastSeenAt) oldest = record;
    }
    if (oldest !== undefined) sessions.delete(oldest.id);
  }

  function create(secure: boolean): CreatedSession {
    evictForInsert();
    let id = Buffer.from(options.randomBytes()).toString("base64url");
    while (sessions.has(id)) id = Buffer.from(options.randomBytes()).toString("base64url");
    if (!/^[A-Za-z0-9_-]{43}$/.test(id)) throw new RangeError("session entropy source must provide exactly 256 bits");
    sessions.set(id, {
      id,
      lastSeenAt: options.now(),
      secrets: { openRouterKey: undefined, selection: undefined, jobs: new Map() },
      activeLanes: new Set(),
    });
    return { id, cookie: cookie(id, secure) };
  }

  return {
    create,
    rotate(id, secure) {
      const previous = lookup(id);
      if (previous === undefined) return undefined;
      sessions.delete(id);
      const created = create(secure);
      const replacement = sessions.get(created.id);
      if (replacement !== undefined) {
        replacement.secrets.openRouterKey = previous.secrets.openRouterKey;
        replacement.secrets.selection = previous.secrets.selection;
        for (const [name, secret] of previous.secrets.jobs) replacement.secrets.jobs.set(name, secret);
      }
      return created;
    },
    get(id) {
      return lookup(id) === undefined ? undefined : { connectedProviders: [] };
    },
    setOpenRouterKey(id, key) {
      const record = lookup(id);
      if (record === undefined) return false;
      record.secrets.openRouterKey = key;
      return true;
    },
    getOpenRouterKey(id) {
      return lookup(id)?.secrets.openRouterKey;
    },
    clearOpenRouterKey(id) {
      const record = lookup(id);
      if (record === undefined) return false;
      record.secrets.openRouterKey = undefined;
      return true;
    },
    getSelection(id) {
      return lookup(id)?.secrets.selection;
    },
    setSelection(id, selection) {
      const record = lookup(id);
      if (record === undefined) return false;
      record.secrets.selection = selection;
      return true;
    },
    clearSelection(id) {
      const record = lookup(id);
      if (record === undefined) return false;
      record.secrets.selection = undefined;
      return true;
    },
    clearSelectionIfMatching(id, selection) {
      const record = lookup(id);
      const current = record?.secrets.selection;
      if (
        record === undefined ||
        current === undefined ||
        current.version !== selection.version ||
        current.provider !== selection.provider ||
        current.modelId !== selection.modelId
      ) return false;
      record.secrets.selection = undefined;
      return true;
    },
    setJobSecret(id, name, secret) {
      const record = lookup(id);
      if (record === undefined) return false;
      record.secrets.jobs.set(name, secret);
      return true;
    },
    takeJobSecret(id, name) {
      const record = lookup(id);
      if (record === undefined) return undefined;
      const secret = record.secrets.jobs.get(name);
      record.secrets.jobs.delete(name);
      return secret;
    },
    publicStatus(id) {
      const record = lookup(id);
      return record === undefined ? undefined : { connectedProviders: record.secrets.openRouterKey === undefined ? [] : ["openrouter"] };
    },
    acquireJob(id, provider, lane) {
      const record = lookup(id);
      if (record === undefined) return { ok: false, error: "session_missing" };
      const key = `${provider}:${lane}`;
      if (record.activeLanes.has(key)) return { ok: false, error: "runtime_busy" };
      record.activeLanes.add(key);
      let active = true;
      return {
        ok: true,
        release: () => {
          if (active) record.activeLanes.delete(key);
          active = false;
        },
      };
    },
    delete(id) {
      sessions.delete(id);
    },
    cleanup() {
      const before = sessions.size;
      for (const id of sessions.keys()) lookup(id);
      return before - sessions.size;
    },
    size: () => sessions.size,
  };
}

declare global {
  var autoHwpModelSessionStore: SessionStore | undefined;
}

export function getGlobalSessionStore(): SessionStore {
  globalThis.autoHwpModelSessionStore ??= createSessionStore({ now: Date.now, randomBytes: () => nodeRandomBytes(32) });
  return globalThis.autoHwpModelSessionStore;
}
