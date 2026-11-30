/** Bridge đăng nhập Dashboard localhost ↔ otter.gpt.io.vn */

/** Chỉ cho phép callback về daemon local (tránh open redirect). */
export function isSafeLocalDashboardReturnTo(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (host !== "127.0.0.1" && host !== "localhost") return false;
    return /\/dashboard\/?$/i.test(u.pathname) || /\/dashboard\//i.test(u.pathname);
  } catch {
    return false;
  }
}

/** Đọc return_to từ hash dạng #/login?return_to=... */
export function readReturnToFromHash(hash = window.location.hash): string | null {
  const qIndex = hash.indexOf("?");
  if (qIndex < 0) return null;
  const params = new URLSearchParams(hash.slice(qIndex + 1));
  const raw = params.get("return_to") || params.get("callback") || params.get("redirect_uri");
  if (!raw) return null;
  return isSafeLocalDashboardReturnTo(raw) ? raw : null;
}

/** Ghép URL callback về Dashboard local kèm Firebase ID token trong hash. */
export function buildLocalAuthCallbackUrl(returnTo: string, idToken: string): string {
  const u = new URL(returnTo);
  // Giữ path dashboard, bỏ hash/query cũ; token chỉ nằm trong hash (không lên access log Nginx).
  const base = `${u.origin}${u.pathname.replace(/\/?$/, "/")}`;
  return `${base}#auth-callback?id_token=${encodeURIComponent(idToken)}`;
}
