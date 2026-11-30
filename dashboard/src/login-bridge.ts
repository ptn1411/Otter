/** Bridge: Dashboard localhost mở login trên web công khai rồi nhận callback. */

export const OTTER_WEB_LOGIN_ORIGIN =
  (import.meta.env.VITE_OTTER_WEB_ORIGIN as string | undefined) || "https://otter.gpt.io.vn";

export const LICENSE_API =
  (import.meta.env.VITE_LICENSE_API as string | undefined) || "https://license.gpt.io.vn";

export function dashboardReturnToUrl(): string {
  const path = window.location.pathname.endsWith("/")
    ? window.location.pathname
    : `${window.location.pathname}/`;
  return `${window.location.origin}${path}`;
}

export function buildWebLoginUrl(returnTo = dashboardReturnToUrl()): string {
  const q = new URLSearchParams({ return_to: returnTo });
  return `${OTTER_WEB_LOGIN_ORIGIN}/#/login?${q.toString()}`;
}

/** Parse #auth-callback?id_token=... từ hash Dashboard. */
export function readAuthCallbackIdToken(hash = window.location.hash): string | null {
  if (!hash.startsWith("#auth-callback")) return null;
  const qIndex = hash.indexOf("?");
  if (qIndex < 0) return null;
  const params = new URLSearchParams(hash.slice(qIndex + 1));
  const token = params.get("id_token") || params.get("idToken");
  return token && token.length > 20 ? token : null;
}

export function clearAuthCallbackHash(): void {
  const path = window.location.pathname + window.location.search;
  window.history.replaceState(null, "", path);
}

export async function exchangeIdTokenForCustomToken(idToken: string): Promise<string> {
  const res = await fetch(`${LICENSE_API}/api/auth/dashboard-custom-token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    customToken?: string;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.customToken) {
    throw new Error(data.error || `Không đổi được token đăng nhập (HTTP ${res.status})`);
  }
  return data.customToken;
}
