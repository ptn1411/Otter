/**
 * REST Account Cloud cho Dashboard local.
 */
import { errorResponse, jsonResponse } from "./common";
import {
  ackUpdateSeen,
  clearDeviceRevokedFlag,
  flushAuditToCloud,
  getDeviceRevokedFlag,
  getLocalFirebaseIdToken,
  getUpdatesSeen,
  listCloudAudit,
  listCloudDevices,
  pullConfigFromCloud,
  pullEncryptedBackup,
  pushConfigToCloud,
  pushEncryptedBackup,
  recordLocalAudit,
  revokeCloudDevice,
  setLocalFirebaseIdToken,
  type CloudKind,
} from "../account-cloud";
import { getTelemetryUser } from "../telemetry";

export async function handleAccountRoutes(req: Request, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/account/")) return null;

  // Dashboard gửi Firebase ID token để daemon proxy lên license server
  if (url.pathname === "/api/account/session" && req.method === "POST") {
    try {
      const body: any = await req.json();
      if (body.clear) {
        setLocalFirebaseIdToken(null);
        clearDeviceRevokedFlag();
        return jsonResponse({ ok: true, cleared: true });
      }
      const idToken = String(body.idToken || body.id_token || "").trim();
      if (!idToken) return errorResponse("Thiếu idToken", 400);
      setLocalFirebaseIdToken(idToken);
      clearDeviceRevokedFlag();
      recordLocalAudit("account.session.set", { hasToken: true });
      return jsonResponse({ ok: true });
    } catch (err: any) {
      return errorResponse(err.message, 500);
    }
  }

  if (url.pathname === "/api/account/status" && req.method === "GET") {
    const user = getTelemetryUser();
    return jsonResponse({
      ok: true,
      user,
      hasIdToken: Boolean(getLocalFirebaseIdToken()),
      revoked: getDeviceRevokedFlag(),
    });
  }

  if (url.pathname === "/api/account/config/push" && req.method === "POST") {
    try {
      const result = await pushConfigToCloud();
      return jsonResponse({ ok: true, ...result });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  if (url.pathname === "/api/account/config/pull" && req.method === "POST") {
    try {
      const result = await pullConfigFromCloud();
      return jsonResponse({ ok: true, ...result });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  if (url.pathname === "/api/account/backup/push" && req.method === "POST") {
    try {
      const body: any = await req.json();
      const kind = String(body.kind || "") as CloudKind;
      const passphrase = String(body.passphrase || "");
      if (!passphrase || passphrase.length < 6) return errorResponse("Passphrase tối thiểu 6 ký tự", 400);
      await pushEncryptedBackup(kind, passphrase);
      return jsonResponse({ ok: true, kind });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  if (url.pathname === "/api/account/backup/pull" && req.method === "POST") {
    try {
      const body: any = await req.json();
      const kind = String(body.kind || "") as CloudKind;
      const passphrase = String(body.passphrase || "");
      if (!passphrase) return errorResponse("Thiếu passphrase", 400);
      const result = await pullEncryptedBackup(kind, passphrase);
      return jsonResponse({ ok: true, kind, ...result });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  if (url.pathname === "/api/account/devices" && req.method === "GET") {
    try {
      const data = await listCloudDevices();
      return jsonResponse(data);
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  if (url.pathname === "/api/account/devices/revoke" && req.method === "POST") {
    try {
      const body: any = await req.json();
      const data = await revokeCloudDevice(body.clientId || body.client_id, body.reason);
      recordLocalAudit("device.revoke", { clientId: body.clientId });
      return jsonResponse(data);
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  if (url.pathname === "/api/account/audit" && req.method === "GET") {
    try {
      await flushAuditToCloud().catch(() => 0);
      const data = await listCloudAudit(Number(url.searchParams.get("limit") || 50));
      return jsonResponse(data);
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  if (url.pathname === "/api/account/audit/local" && req.method === "POST") {
    try {
      const body: any = await req.json();
      const id = recordLocalAudit(String(body.action || "custom"), body.detail);
      return jsonResponse({ ok: true, id });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  if (url.pathname === "/api/account/updates/seen" && req.method === "GET") {
    try {
      const seen = await getUpdatesSeen();
      return jsonResponse({ ok: true, seen });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  if (url.pathname === "/api/account/updates/ack" && req.method === "POST") {
    try {
      const body: any = await req.json();
      await ackUpdateSeen(String(body.component || "daemon"), String(body.version || ""));
      return jsonResponse({ ok: true });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  return errorResponse("Not Found", 404);
}
