import {
  accountAuthenticated,
  accountFetch,
  accountSignedOut,
} from "./account-session";
type Channel = "EMAIL" | "PHONE";
type Mode = "account" | "guest";

export interface ActorState {
  user_id: string;
  display_name?: string | null;
  organizer_capable: boolean;
  assignments: {
    id: string;
    event_id: string;
    role: string;
    gate_id: string | null;
  }[];
  csrf_token: string;
}

export class ProofError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
  ) {
    super(code);
  }
}

async function api(
  path: string,
  method: "GET" | "POST",
  body?: object,
  csrf?: string,
  sameOrigin = false,
  signal?: AbortSignal,
) {
  const origin = import.meta.env.VITE_API_ORIGIN;
  if (!sameOrigin && !origin) throw new ProofError("NETWORK", 0);
  let response: Response;
  try {
    response = await (
      path === "/me" || path === "/account/organizer" ? accountFetch : fetch
    )(
      new URL(
        `/api/v1/auth${path}`,
        sameOrigin ? window.location.origin : origin,
      ),
      {
        method,
        credentials: "include",
        cache: "no-store",
        signal,
        headers: {
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
  } catch {
    throw new ProofError("NETWORK", 0);
  }
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as {
      code?: string;
    };
    throw new ProofError(error.code ?? "UNKNOWN", response.status);
  }
  return response.json() as Promise<unknown>;
}

export async function challenge(mode: Mode, type: Channel, contact: string) {
  await api(`/${mode}/challenge`, "POST", { type, contact }, undefined, true);
}

export async function verify(
  mode: Mode,
  type: Channel,
  contact: string,
  code: string,
) {
  await api(`/${mode}/verify`, "POST", { type, contact, code });
  if (mode === "account") accountAuthenticated();
}

export async function currentActor(): Promise<ActorState> {
  return api("/me", "GET") as Promise<ActorState>;
}

export async function currentGuest(): Promise<{
  status: string;
  csrf_token: string;
}> {
  return api("/guest/self", "GET") as Promise<{
    status: string;
    csrf_token: string;
  }>;
}

export async function enableOrganizerAccess(
  csrf: string,
  signal?: AbortSignal,
): Promise<{ organizer_capable: boolean; correlation_id: string }> {
  return api("/account/organizer", "POST", {}, csrf, false, signal) as Promise<{
    organizer_capable: boolean;
    correlation_id: string;
  }>;
}

export async function logout(csrf: string) {
  await api("/logout", "POST", undefined, csrf);
  accountSignedOut();
}
