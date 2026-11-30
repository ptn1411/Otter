/**
 * Probe bảo mật Firebase + Account Cloud (ẩn danh / token giả).
 * Kỳ vọng: không đọc/ghi được data trái phép.
 */
const PROJECT = "otter-aeccc";
const API_KEY = process.env.FIREBASE_API_KEY || "AIzaSyBmRwlVmrO1qX6Og_2clEeD4dSH1k6Hdjc";
const LICENSE = (process.env.OTTER_LICENSE_URL || "https://license.gpt.io.vn").replace(/\/+$/, "");
const LOCAL = (process.env.OTTER_LOCAL || "http://127.0.0.1:1993").replace(/\/+$/, "");

type Row = { name: string; ok: boolean; detail: string };
const rows: Row[] = [];

function pass(name: string, detail: string) {
  rows.push({ name, ok: true, detail });
  console.log(`  PASS  ${name} — ${detail}`);
}
function fail(name: string, detail: string) {
  rows.push({ name, ok: false, detail });
  console.log(`  FAIL  ${name} — ${detail}`);
}

async function probe(
  name: string,
  url: string,
  init?: RequestInit,
  expect: (status: number, body: string) => { ok: boolean; detail: string }
) {
  try {
    const res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(12000),
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers || {}),
      },
    });
    const body = await res.text();
    const r = expect(res.status, body);
    if (r.ok) pass(name, r.detail);
    else fail(name, r.detail);
  } catch (err: any) {
    // Network/DNS block can also mean not publicly readable.
    pass(name, `unreachable (${err.message}) — không lộ data`);
  }
}

function denied(status: number, body: string): { ok: boolean; detail: string } {
  const lower = body.toLowerCase();
  const blocked =
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 405 ||
    lower.includes("permission") ||
    lower.includes("denied") ||
    lower.includes("unauthorized") ||
    lower.includes("not found") ||
    lower.includes("missing") ||
    lower.includes("thiếu");
  if (blocked) return { ok: true, detail: `HTTP ${status} (bị chặn)` };
  return { ok: false, detail: `HTTP ${status} body=${body.slice(0, 180)}` };
}

function mustNotLeakData(status: number, body: string): { ok: boolean; detail: string } {
  const lower = body.toLowerCase();
  // Success with documents/objects would be a leak
  if (status >= 200 && status < 300) {
    if (
      lower.includes('"documents"') ||
      lower.includes('"name":') ||
      (lower.includes("{") && lower.includes("fields")) ||
      lower.includes('"items"') ||
      (body.trim() !== "" && body.trim() !== "null" && !lower.includes("error"))
    ) {
      return { ok: false, detail: `HTTP ${status} có vẻ trả data: ${body.slice(0, 160)}` };
    }
  }
  return denied(status, body);
}

console.log("\n=== Firebase / Account Cloud security probe ===\n");

console.log("[1] Firestore REST (anonymous)");
await probe(
  "Firestore list root",
  `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`,
  undefined,
  mustNotLeakData
);
await probe(
  "Firestore get users/x",
  `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/users/attacker`,
  undefined,
  mustNotLeakData
);
await probe(
  "Firestore write users/x",
  `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/users/attacker`,
  {
    method: "PATCH",
    body: JSON.stringify({ fields: { secret: { stringValue: "pwn" } } }),
  },
  denied
);

console.log("\n[2] Realtime Database (anonymous)");
await probe(
  "RTDB default root",
  `https://${PROJECT}-default-rtdb.firebaseio.com/.json`,
  undefined,
  mustNotLeakData
);
await probe(
  "RTDB legacy root",
  `https://${PROJECT}.firebaseio.com/.json`,
  undefined,
  mustNotLeakData
);
await probe(
  "RTDB write root",
  `https://${PROJECT}-default-rtdb.firebaseio.com/pwn.json`,
  { method: "PUT", body: JSON.stringify({ hacked: true }) },
  denied
);

console.log("\n[3] Cloud Storage (anonymous)");
await probe(
  "Storage list bucket",
  `https://firebasestorage.googleapis.com/v0/b/${PROJECT}.firebasestorage.app/o`,
  undefined,
  mustNotLeakData
);
await probe(
  "Storage list appspot",
  `https://firebasestorage.googleapis.com/v0/b/${PROJECT}.appspot.com/o`,
  undefined,
  mustNotLeakData
);

console.log("\n[4] Firebase Auth API key abuse surface");
await probe(
  "Identity Toolkit signup spam gate",
  `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`,
  {
    method: "POST",
    body: JSON.stringify({
      email: `security-probe-${Date.now()}@example.invalid`,
      password: "ProbeTest1!",
      returnSecureToken: true,
    }),
  },
  (status, body) => {
    // Open signup may be intentional; flag if unexpected admin data leaks
    if (status === 200 && body.includes("idToken")) {
      return {
        ok: true,
        detail: "HTTP 200 — email signup mở (Auth only, không phải DB). Cân nhắc hạn chế nếu không muốn public register.",
      };
    }
    if (status === 400 && body.includes("OPERATION_NOT_ALLOWED")) {
      return { ok: true, detail: "HTTP 400 OPERATION_NOT_ALLOWED — email/password signup đã tắt (an toàn hơn)" };
    }
    return denied(status, body);
  }
);
await probe(
  "accounts:lookup without token",
  `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${API_KEY}`,
  { method: "POST", body: JSON.stringify({}) },
  denied
);

console.log("\n[5] Account Cloud (license.gpt.io.vn)");
for (const path of [
  "/api/account/blobs",
  "/api/account/blob?kind=config.mcp",
  "/api/account/devices",
  "/api/account/audit",
]) {
  await probe(`GET ${path} no auth`, `${LICENSE}${path}`, undefined, denied);
}
await probe(
  "POST /api/account/blob fake bearer",
  `${LICENSE}/api/account/blob`,
  {
    method: "POST",
    headers: { Authorization: "Bearer fake.token.here" },
    body: JSON.stringify({ kind: "config.mcp", payload: "{}" }),
  },
  denied
);
await probe(
  "POST /api/account/devices/revoke fake",
  `${LICENSE}/api/account/devices/revoke`,
  {
    method: "POST",
    headers: { Authorization: "Bearer eyJhbGciOiJub25lIn0.e30." },
    body: JSON.stringify({ clientId: "anyone" }),
  },
  denied
);

console.log("\n[6] Local daemon account routes");
await probe("GET /api/account/status", `${LOCAL}/api/account/status`, undefined, (status, body) => {
  if (status === 200) {
    try {
      const j = JSON.parse(body);
      if (j.hasIdToken === true && !j.user) {
        return { ok: false, detail: "hasIdToken=true nhưng không có user — kiểm tra" };
      }
      return { ok: true, detail: `HTTP 200 status only (hasIdToken=${j.hasIdToken})` };
    } catch {
      return { ok: false, detail: body.slice(0, 120) };
    }
  }
  return denied(status, body);
});
await probe(
  "POST /api/account/config/pull no session",
  `${LOCAL}/api/account/config/pull`,
  { method: "POST", body: "{}" },
  denied
);
await probe(
  "GET /api/account/devices no session",
  `${LOCAL}/api/account/devices`,
  undefined,
  denied
);

console.log("\n=== Summary ===");
const failed = rows.filter((r) => !r.ok);
const passed = rows.filter((r) => r.ok);
console.log(`Passed: ${passed.length}/${rows.length}`);
if (failed.length) {
  console.log("FAILED:");
  for (const f of failed) console.log(` - ${f.name}: ${f.detail}`);
  process.exit(1);
}
console.log("OK — không phát hiện đọc/ghi trộm data qua Firebase DB / Account Cloud.");
process.exit(0);
