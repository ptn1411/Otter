# Domain cố định cho Otter với TunnelVN

TunnelVN **bắt buộc tài khoản** (không mở tunnel ẩn danh). Cloudflare Quick Tunnel vẫn dùng được không cần TK nhưng URL đổi mỗi lần.

## Kết quả mong muốn

`https://ten-cua-ban.tunnel.vn` → Otter Daemon `127.0.0.1:1993`  
MCP endpoint: `https://ten-cua-ban.tunnel.vn/mcp`

## Các bước (máy chạy Otter)

1. **Đăng ký / đăng nhập** tại https://tunnel.vn/login  
2. **Cài CLI**
   - Windows (PowerShell): `irm https://get.tunnel.vn/win | iex`
   - Linux/macOS: `curl -fsSL https://get.tunnel.vn/sh | sh`
3. **Đăng nhập CLI** trên máy đó: `tunnelvn login`  
4. Mở **Otter Dashboard → Tổng quan → TunnelVN**
   - Điền subdomain (ví dụ `otter-nha`)
   - Bấm **Bật TunnelVN**
5. Sao chép URL MCP vào ChatGPT / Claude / Cursor.

Hướng dẫn đầy đủ TunnelVN: https://tunnel.vn/huong-dan

## Tự bật khi khởi động Otter

Trong **Cấu hình & Env** hoặc biến môi trường:

```text
OTTER_TUNNEL_PROVIDER=tunnelvn
OTTER_TUNNELVN_SUBDOMAIN=otter-nha
```

(Tuỳ chọn) `OTTER_TUNNELVN_TOKEN=tvn_live_...` nếu chạy headless không dùng `tunnelvn login`.

## So sánh nhanh

| | Cloudflare Quick Tunnel | TunnelVN |
|---|---|---|
| Tài khoản | Không cần | **Bắt buộc** |
| Domain | `*.trycloudflare.com` (đổi mỗi lần) | `*.tunnel.vn` (cố định) |
| Phù hợp | Thử nhanh | ChatGPT / bot dùng lâu dài |
