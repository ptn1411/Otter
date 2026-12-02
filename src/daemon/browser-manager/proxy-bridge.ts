import * as http from "node:http";
import * as net from "node:net";
import * as tls from "node:tls";
import type { BrowserProxyConfig, BrowserProxyType, ProxyCheckResult, PublicBrowserProxyConfig } from "./types";

export const DEFAULT_PROXY_CONFIG: BrowserProxyConfig = {
  type: "none",
  host: "",
  port: 0,
  username: "",
  password: "",
  allowInsecureTls: false,
};

/**
 * Parses common proxy formats:
 * - none / direct
 * - host:port
 * - host:port:user:pass
 * - http://host:port
 * - http://user:pass@host:port
 * - https://user:pass@host:port
 * - socks5://user:pass@host:port
 * - socks5://host:port:user:pass
 */
export function parseProxyString(raw: string): BrowserProxyConfig {
  const trimmed = (raw || "").trim();
  if (!trimmed || trimmed.toLowerCase() === "none" || trimmed.toLowerCase() === "direct") {
    return { ...DEFAULT_PROXY_CONFIG };
  }

  let type: BrowserProxyType = "http";
  let body = trimmed;
  const schemeMatch = body.match(/^(https?|socks5):\/\//i);
  if (schemeMatch) {
    type = schemeMatch[1]!.toLowerCase() as BrowserProxyType;
    body = body.slice(schemeMatch[0].length);
  }
  body = body.replace(/\/+$/, "");

  if (body.includes("@")) {
    const atIdx = body.lastIndexOf("@");
    const authPart = body.slice(0, atIdx);
    const hostPart = body.slice(atIdx + 1);
    const colonHostIdx = hostPart.lastIndexOf(":");
    const host = colonHostIdx >= 0 ? hostPart.slice(0, colonHostIdx).trim() : hostPart.trim();
    const portStr = colonHostIdx >= 0 ? hostPart.slice(colonHostIdx + 1) : "";
    const colonIdx = authPart.indexOf(":");
    const username = colonIdx >= 0 ? authPart.slice(0, colonIdx) : authPart;
    const password = colonIdx >= 0 ? authPart.slice(colonIdx + 1) : "";
    const port = Number(portStr);
    if (host && Number.isInteger(port) && port > 0 && port <= 65535) {
      return {
        type,
        host,
        port,
        username: safeDecodeUri(username),
        password: safeDecodeUri(password),
        allowInsecureTls: false,
      };
    }
  }

  const parts = body.split(":");
  if (parts.length >= 2) {
    const host = (parts[0] ?? "").trim();
    const port = Number(parts[1]);
    if (host && Number.isInteger(port) && port > 0 && port <= 65535) {
      return {
        type,
        host,
        port,
        username: parts[2] ?? "",
        password: parts.slice(3).join(":") ?? "",
        allowInsecureTls: false,
      };
    }
  }

  throw new Error(`Định dạng proxy không hợp lệ: "${raw}"`);
}

function safeDecodeUri(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

export function formatProxySummary(proxy?: Partial<BrowserProxyConfig> | null): string {
  if (!proxy || !proxy.type || proxy.type === "none" || !proxy.host || !proxy.port) {
    return "Direct (Không dùng Proxy)";
  }
  const auth = proxy.username ? `${proxy.username}:***@` : "";
  return `${proxy.type.toUpperCase()}://${auth}${proxy.host}:${proxy.port}`;
}

export function toPublicProxy(proxy?: Partial<BrowserProxyConfig> | null): PublicBrowserProxyConfig {
  const normalized: BrowserProxyConfig = {
    type: proxy?.type && ["none", "http", "https", "socks5"].includes(proxy.type) ? proxy.type : "none",
    host: String(proxy?.host ?? "").trim(),
    port: Number(proxy?.port ?? 0) || 0,
    username: String(proxy?.username ?? ""),
    password: String(proxy?.password ?? ""),
    allowInsecureTls: Boolean(proxy?.allowInsecureTls),
  };
  return {
    type: normalized.type,
    host: normalized.host,
    port: normalized.port,
    username: normalized.username,
    hasPassword: Boolean(normalized.password),
    allowInsecureTls: normalized.allowInsecureTls,
    summary: formatProxySummary(normalized),
  };
}

class BufferedSocketReader {
  private buffer = Buffer.alloc(0);
  private socket: net.Socket;

  constructor(socket: net.Socket) {
    this.socket = socket;
  }

  readExact(count: number): Promise<Buffer> {
    if (this.buffer.length >= count) {
      const exact = this.buffer.subarray(0, count);
      this.buffer = this.buffer.subarray(count);
      return Promise.resolve(exact);
    }

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        this.socket.removeListener("data", onData);
        this.socket.removeListener("error", onError);
        this.socket.removeListener("close", onClose);
      };

      const onData = (chunk: Buffer) => {
        this.buffer = this.buffer.length > 0 ? Buffer.concat([this.buffer, chunk]) : chunk;
        if (this.buffer.length >= count) {
          cleanup();
          const exact = this.buffer.subarray(0, count);
          this.buffer = this.buffer.subarray(count);
          resolve(exact);
        }
      };

      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };

      const onClose = () => {
        cleanup();
        reject(new Error("Upstream socket closed unexpectedly"));
      };

      this.socket.on("data", onData);
      this.socket.once("error", onError);
      this.socket.once("close", onClose);
    });
  }

  flushLeftover(): void {
    if (this.buffer.length > 0) {
      const rest = this.buffer;
      this.buffer = Buffer.alloc(0);
      this.socket.unshift(rest);
    }
  }
}

/**
 * Establishes a SOCKS5 (RFC 1928 + RFC 1929) tunnel through the upstream proxy.
 */
async function connectViaSocks5(
  proxy: BrowserProxyConfig,
  targetHost: string,
  targetPort: number,
  timeoutMs = 15000,
): Promise<net.Socket> {
  const socket = net.connect({ host: proxy.host, port: proxy.port });
  socket.setTimeout(timeoutMs);

  await new Promise<void>((resolve, reject) => {
    const onErr = (err: Error) => reject(err);
    socket.once("connect", () => {
      socket.removeListener("error", onErr);
      resolve();
    });
    socket.once("error", onErr);
    socket.once("timeout", () => reject(new Error("SOCKS5 connection timeout")));
  });

  const reader = new BufferedSocketReader(socket);

  const hasAuth = Boolean(proxy.username);
  const greeting = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
  socket.write(greeting);

  const greetingResp = await reader.readExact(2);
  if (greetingResp[0] !== 0x05) {
    socket.destroy();
    throw new Error("Upstream is not a valid SOCKS5 server");
  }

  const method = greetingResp[1];
  if (method === 0xff) {
    socket.destroy();
    throw new Error("SOCKS5 server rejected authentication methods");
  }

  if (method === 0x02) {
    const userBuf = Buffer.from(proxy.username ?? "", "utf8");
    const passBuf = Buffer.from(proxy.password ?? "", "utf8");
    if (userBuf.length > 255 || passBuf.length > 255) {
      socket.destroy();
      throw new Error("SOCKS5 username/password exceeds 255 bytes");
    }
    const authPacket = Buffer.concat([
      Buffer.from([0x01, userBuf.length]),
      userBuf,
      Buffer.from([passBuf.length]),
      passBuf,
    ]);
    socket.write(authPacket);
    const authResp = await reader.readExact(2);
    if (authResp[1] !== 0x00) {
      socket.destroy();
      throw new Error("SOCKS5 authentication failed (wrong username/password)");
    }
  }

  const hostBuf = Buffer.from(targetHost, "utf8");
  if (hostBuf.length > 255) {
    socket.destroy();
    throw new Error("Target host exceeds 255 bytes");
  }
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(targetPort, 0);
  const reqPacket = Buffer.concat([
    Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
    hostBuf,
    portBuf,
  ]);
  socket.write(reqPacket);

  const replyHead = await reader.readExact(4);
  if (replyHead[0] !== 0x05 || replyHead[1] !== 0x00) {
    socket.destroy();
    throw new Error(`SOCKS5 CONNECT failed with code 0x${(replyHead[1] ?? 0).toString(16)}`);
  }

  const atyp = replyHead[3];
  if (atyp === 0x01) {
    await reader.readExact(4 + 2);
  } else if (atyp === 0x03) {
    const lenBuf = await reader.readExact(1);
    await reader.readExact((lenBuf[0] ?? 0) + 2);
  } else if (atyp === 0x04) {
    await reader.readExact(16 + 2);
  }

  reader.flushLeftover();
  socket.setTimeout(0);
  return socket;
}

/**
 * Establishes an HTTP/HTTPS CONNECT tunnel through an upstream HTTP/HTTPS proxy.
 */
async function connectViaHttpProxy(
  proxy: BrowserProxyConfig,
  targetHost: string,
  targetPort: number,
  timeoutMs = 15000,
): Promise<net.Socket> {
  const socket: net.Socket =
    proxy.type === "https"
      ? tls.connect({
          host: proxy.host,
          port: proxy.port,
          rejectUnauthorized: proxy.allowInsecureTls ? false : true,
        })
      : net.connect({ host: proxy.host, port: proxy.port });

  socket.setTimeout(timeoutMs);

  await new Promise<void>((resolve, reject) => {
    const ev = proxy.type === "https" ? "secureConnect" : "connect";
    const onErr = (err: Error) => reject(err);
    socket.once(ev, () => {
      socket.removeListener("error", onErr);
      resolve();
    });
    socket.once("error", onErr);
    socket.once("timeout", () => reject(new Error("HTTP proxy connection timeout")));
  });

  const headers = [`CONNECT ${targetHost}:${targetPort} HTTP/1.1`, `Host: ${targetHost}:${targetPort}`];
  if (proxy.username) {
    const token = Buffer.from(`${proxy.username}:${proxy.password ?? ""}`).toString("base64");
    headers.push(`Proxy-Authorization: Basic ${token}`);
  }
  headers.push("Proxy-Connection: Keep-Alive", "", "");
  socket.write(headers.join("\r\n"));

  await new Promise<void>((resolve, reject) => {
    let raw = "";
    const cleanup = () => {
      socket.removeListener("data", onData);
      socket.removeListener("error", onError);
      socket.removeListener("close", onClose);
    };
    const onData = (chunk: Buffer) => {
      raw += chunk.toString("latin1");
      const endIdx = raw.indexOf("\r\n\r\n");
      if (endIdx !== -1) {
        cleanup();
        const statusLine = raw.slice(0, raw.indexOf("\r\n"));
        if (!statusLine.includes(" 200")) {
          socket.destroy();
          reject(new Error(`Upstream proxy rejected CONNECT: ${statusLine}`));
          return;
        }
        const leftover = raw.slice(endIdx + 4);
        if (leftover.length > 0) {
          socket.unshift(Buffer.from(leftover, "latin1"));
        }
        resolve();
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("HTTP proxy closed before CONNECT completed"));
    };
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
  });

  socket.setTimeout(0);
  return socket;
}

/**
 * Local loopback HTTP/CONNECT proxy server dedicated to one browser profile.
 * Eliminates Chromium proxy auth popups and supports authenticated HTTP/HTTPS/SOCKS5 proxies.
 */
export class LocalProxyBridge {
  private upstream: BrowserProxyConfig;
  private server: http.Server | null = null;
  private sockets = new Set<net.Socket>();
  public port = 0;

  constructor(upstream: BrowserProxyConfig) {
    this.upstream = upstream;
  }

  private trackSocket(sock: net.Socket): void {
    this.sockets.add(sock);
    sock.once("close", () => this.sockets.delete(sock));
    sock.on("error", () => {
      try {
        sock.destroy();
      } catch {}
    });
  }

  async start(): Promise<number> {
    this.server = http.createServer((req, res) => {
      this.handleHttpRequest(req, res).catch((err) => {
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "text/plain" });
        }
        res.end(`Proxy Bridge Error: ${err instanceof Error ? err.message : String(err)}`);
      });
    });

    this.server.on("connect", (req, clientSocket: net.Socket, head) => {
      this.trackSocket(clientSocket);
      this.handleConnect(req, clientSocket, head).catch(() => {
        try {
          clientSocket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n");
          clientSocket.destroy();
        } catch {}
      });
    });

    this.server.on("connection", (sock) => {
      this.trackSocket(sock);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(0, "127.0.0.1", () => {
        const addr = this.server!.address();
        if (addr && typeof addr === "object") {
          this.port = addr.port;
        }
        resolve();
      });
    });

    return this.port;
  }

  private async handleConnect(req: http.IncomingMessage, clientSocket: net.Socket, head: Buffer): Promise<void> {
    const rawUrl = req.url ?? "";
    const lastColon = rawUrl.lastIndexOf(":");
    const targetHost = lastColon > 0 ? rawUrl.slice(0, lastColon).replace(/^\[|\]$/g, "") : rawUrl;
    const targetPort = lastColon > 0 ? Number(rawUrl.slice(lastColon + 1)) || 443 : 443;

    const upstreamSocket =
      this.upstream.type === "socks5"
        ? await connectViaSocks5(this.upstream, targetHost, targetPort)
        : await connectViaHttpProxy(this.upstream, targetHost, targetPort);

    this.trackSocket(upstreamSocket);

    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head && head.length > 0) {
      upstreamSocket.write(head);
    }

    upstreamSocket.pipe(clientSocket);
    clientSocket.pipe(upstreamSocket);
    upstreamSocket.on("error", () => {
      try { clientSocket.destroy(); } catch {}
    });
    clientSocket.on("error", () => {
      try { upstreamSocket.destroy(); } catch {}
    });
  }

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const targetUrl = new URL(req.url ?? "http://localhost");
    const targetHost = targetUrl.hostname;
    const targetPort = Number(targetUrl.port) || (targetUrl.protocol === "https:" ? 443 : 80);

    if (this.upstream.type === "socks5") {
      const upstreamSocket = await connectViaSocks5(this.upstream, targetHost, targetPort);
      this.trackSocket(upstreamSocket);

      const pathAndQuery = `${targetUrl.pathname}${targetUrl.search}`;
      const headerLines = [`${req.method} ${pathAndQuery} HTTP/1.1`];
      for (const [k, v] of Object.entries(req.headers)) {
        if (k.toLowerCase() === "proxy-connection") continue;
        if (Array.isArray(v)) {
          for (const item of v) headerLines.push(`${k}: ${item}`);
        } else if (v !== undefined) {
          headerLines.push(`${k}: ${v}`);
        }
      }
      headerLines.push("Connection: close", "", "");
      upstreamSocket.write(headerLines.join("\r\n"));
      req.pipe(upstreamSocket);

      const clientSocket = res.socket;
      if (clientSocket) {
        upstreamSocket.pipe(clientSocket);
        upstreamSocket.on("error", () => {
          try { clientSocket.destroy(); } catch {}
        });
      }
      return;
    }

    // Forward plain HTTP request to upstream HTTP/HTTPS proxy with Basic auth
    const headers: http.OutgoingHttpHeaders = { ...req.headers };
    delete headers["proxy-connection"];
    if (this.upstream.username) {
      const token = Buffer.from(`${this.upstream.username}:${this.upstream.password ?? ""}`).toString("base64");
      headers["proxy-authorization"] = `Basic ${token}`;
    }

    const upstreamReq = http.request(
      {
        host: this.upstream.host,
        port: this.upstream.port,
        method: req.method,
        path: req.url,
        headers,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );

    upstreamReq.on("error", (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain" });
      }
      res.end(`Upstream proxy error: ${err.message}`);
    });
    req.pipe(upstreamReq);
  }

  async stop(): Promise<void> {
    for (const sock of this.sockets) {
      try {
        sock.destroy();
      } catch {}
    }
    this.sockets.clear();
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
}

/**
 * Checks connectivity, latency, IP, country, and timezone through a proxy (or direct).
 */
export async function checkProxyConnectivity(proxy: BrowserProxyConfig): Promise<ProxyCheckResult> {
  const start = Date.now();
  let bridge: LocalProxyBridge | null = null;
  try {
    let requestHost = "ip-api.com";
    let requestPort = 80;
    let requestPath = "/json/?fields=status,message,country,countryCode,city,timezone,query";
    const headers: http.OutgoingHttpHeaders = {
      Host: "ip-api.com",
      "User-Agent": "OtterBrowserManager/1.0",
      Connection: "close",
    };

    if (proxy.type !== "none" && proxy.host && proxy.port) {
      bridge = new LocalProxyBridge(proxy);
      const localPort = await bridge.start();
      requestHost = "127.0.0.1";
      requestPort = localPort;
      requestPath = "http://ip-api.com/json/?fields=status,message,country,countryCode,city,timezone,query";
    }

    const body = await new Promise<string>((resolve, reject) => {
      const req = http.request(
        {
          host: requestHost,
          port: requestPort,
          path: requestPath,
          method: "GET",
          headers,
          timeout: 12000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        },
      );
      req.on("timeout", () => {
        req.destroy(new Error("Hết thời gian kết nối (timeout 12s)"));
      });
      req.on("error", reject);
      req.end();
    });

    const data = JSON.parse(body);
    if (data.status !== "success") {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: data.message || "Không thể lấy thông tin IP từ proxy",
      };
    }

    return {
      ok: true,
      latencyMs: Date.now() - start,
      ip: data.query,
      country: data.country,
      countryCode: data.countryCode,
      city: data.city,
      timezone: data.timezone,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (bridge) {
      await bridge.stop().catch(() => {});
    }
  }
}
