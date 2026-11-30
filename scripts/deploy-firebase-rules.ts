/**
 * Deploy deny-all Firebase Security Rules (Firestore + Storage + RTDB).
 *
 * Otter chỉ dùng Auth; dữ liệu account nằm trên license-server.
 * Rules khóa client đọc/ghi mọi path trên Firestore/Storage/RTDB.
 *
 * Cần quyền Firebase Rules Admin trên project otter-aeccc
 * (service account mặc định Admin SDK thường thiếu quyền release).
 *
 * Usage:
 *   set GOOGLE_APPLICATION_CREDENTIALS=path\to\sa.json
 *   bun scripts/deploy-firebase-rules.ts
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { GoogleAuth } from "google-auth-library";

const PROJECT = "otter-aeccc";
const ROOT = path.resolve(import.meta.dir, "..");

type Target = {
  file: string;
  sourceName: string;
  releaseId: string;
};

const TARGETS: Target[] = [
  { file: "firestore.rules", sourceName: "firestore.rules", releaseId: "cloud.firestore" },
  { file: "storage.rules", sourceName: "storage.rules", releaseId: "firebase.storage" },
  { file: "database.rules.json", sourceName: "database.rules.json", releaseId: "firebase.database" },
];

async function main() {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    const fallback = path.join(ROOT, "otter-aeccc-firebase-adminsdk-fbsvc-81d80ed7e0.json");
    if (fs.existsSync(fallback)) {
      process.env.GOOGLE_APPLICATION_CREDENTIALS = fallback;
    } else {
      throw new Error("Thiếu GOOGLE_APPLICATION_CREDENTIALS (service account JSON).");
    }
  }

  const auth = new GoogleAuth({
    scopes: [
      "https://www.googleapis.com/auth/firebase",
      "https://www.googleapis.com/auth/cloud-platform",
    ],
  });
  const client = await auth.getClient();
  const tokenRes = await client.getAccessToken();
  const token = tokenRes.token;
  if (!token) throw new Error("Không lấy được access token từ service account.");

  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  for (const t of TARGETS) {
    const content = fs.readFileSync(path.join(ROOT, t.file), "utf8");
    console.log(`\n[*] Ruleset ${t.releaseId} từ ${t.file}...`);

    const createRes = await fetch(
      `https://firebaserules.googleapis.com/v1/projects/${PROJECT}/rulesets`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          source: { files: [{ name: t.sourceName, content }] },
        }),
      }
    );
    const created: any = await createRes.json().catch(() => ({}));
    if (!createRes.ok) {
      console.error(`[!] Tạo ruleset thất bại (${createRes.status}):`, created?.error?.message || created);
      continue;
    }
    const rulesetName = created.name as string;
    console.log(`[+] Ruleset: ${rulesetName}`);

    const releaseName = `projects/${PROJECT}/releases/${t.releaseId}`;
    const patchRes = await fetch(
      `https://firebaserules.googleapis.com/v1/${releaseName}?updateMask=rulesetName`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ name: releaseName, rulesetName }),
      }
    );
    if (patchRes.ok) {
      console.log(`[+] Release cập nhật: ${t.releaseId}`);
      continue;
    }

    const postRes = await fetch(
      `https://firebaserules.googleapis.com/v1/projects/${PROJECT}/releases`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ name: releaseName, rulesetName }),
      }
    );
    const body: any = await postRes.json().catch(() => ({}));
    if (postRes.ok) {
      console.log(`[+] Release tạo mới: ${t.releaseId}`);
    } else {
      console.error(
        `[!] Release ${t.releaseId} thất bại (${postRes.status}):`,
        body?.error?.message || body
      );
      console.error(
        "    Cấp cho service account role: roles/firebaserules.admin (hoặc Firebase Admin),\n" +
          "    rồi bật Firestore/Storage/RTDB trên Console nếu chưa tạo."
      );
    }
  }

  const listRes = await fetch(
    `https://firebaserules.googleapis.com/v1/projects/${PROJECT}/releases`,
    { headers }
  );
  const listBody = await listRes.text();
  console.log(`\n[*] Releases hiện tại (${listRes.status}):`);
  console.log(listBody.slice(0, 1500) || "(trống)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
