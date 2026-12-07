type AuthUserLookup = Readonly<{
  data: Readonly<{ user: Readonly<{ id: string }> | null }>;
  error: Readonly<{ name: string }> | null;
}>;

export const ACCESS_CONTEXT_TRACE_HEADER = "x-lpf-access-context-id";

export function describeAccessAuthLookup(result: AuthUserLookup) {
  if (result.error?.name === "AuthSessionMissingError") return "session_missing";
  if (result.error) return "validation_error";
  return result.data.user?.id ? "verified" : "identity_missing";
}

export function accessUserIdFromAuthLookup(
  result: AuthUserLookup,
  throwOnReadError = false,
): string | null {
  if (result.error?.name === "AuthSessionMissingError") return null;
  if (result.error && throwOnReadError) throw new Error("access_auth_read_failed");
  return result.data.user?.id || null;
}
