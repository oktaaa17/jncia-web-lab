# JNCIA Web Lab

[![CI & Publish Container](https://github.com/Dimas-oktavian17/jncia-web-lab/actions/workflows/ci-publish.yml/badge.svg)](https://github.com/Dimas-oktavian17/jncia-web-lab/actions/workflows/ci-publish.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-0284c7.svg)](./LICENSE)

A lightweight, **100% browser-based, self-hostable Junos OS (JNCIA / JN0-106) network lab simulator** with an `xterm.js` CLI, real-case L2/L3 protocol engines, automated lab grading, and zero backend dependencies.

> **Copyright © 2026 [oktanetflow.vercel.app](https://oktanetflow.vercel.app)** · Licensed under [MIT](./LICENSE)

---

## Highlights

- **Real Junos OS CLI & Config Engine:** `set` / `delete` / `edit` / `deactivate` / `activate` / `protect` / `copy` / `insert` / `wildcard range` / `load set|merge|override|replace|patch terminal`, `groups` + `apply-groups`, `commit check|confirmed|comment|and-quit`, `rollback [0..50|rescue]`, output pipes (`| match`, `except`, `find`, `trim`, `count`, `last`, `display set|xml|json|inheritance|omit`, `compare`), `Tab` / `?` completion, and caret (`^`) syntax diagnostics.
- **Live Protocol Simulation:** Multi-area **OSPFv2**, **eBGP/iBGP** FSM & best-path selection, **VLAN / IRB / Router-on-a-Stick**, **RSTP** loop blocking & failover, **LACP (`aeX`)**, **LLDP**, **VRFs / `virtual-router`**, **policy-options**, **firewall filters**, **uRPF**, and **Protect-RE** — all running deterministically in pure TypeScript inside the browser.
- **PNETLab-Style Workspace:** Slim icon rail, drag-to-connect cabling, Quick Ping hop tracer, nested folders & lab file manager, inline lab rename, JSON import/export, and 10 built-in graded JN0-106 lab scenarios.
- **Zero VPS Heavy Lifting:** Static compiled assets served by unprivileged Alpine Nginx (`nginxinc/nginx-unprivileged:1.27-alpine`) with pre-compressed `gzip_static` `.gz` sidecars, immutable asset caching, strict CSP/security headers, non-root execution, and `/healthz` check.
- **Multi-Arch Ready:** Pre-built `linux/amd64` and `linux/arm64` images published to GHCR (runs on standard x86_64 VPSs as well as ARM instances like Hetzner CAX / Oracle Ampere).
- **Privacy & Offline First:** Zero external requests on load, zero tracking, zero database — all user labs persist locally in the browser's `localStorage` and can be exported/imported as `.json`.

---

## Quick Self-Host Deployment

Pre-built image:

```text
ghcr.io/dimas-oktavian17/jncia-web-lab:latest
```

> **Note:** On a fresh GitHub repository, set the GHCR package visibility to **Public** under *GitHub → Package → Package settings → Change visibility* so anyone can pull without authenticating.

### 1. Docker CLI (fastest)

```bash
docker run -d \
  --name jncia-web-lab \
  --restart unless-stopped \
  -p 8080:8080 \
  ghcr.io/dimas-oktavian17/jncia-web-lab:latest
```

Open `http://<your-vps-ip>:8080`. Health check: `http://<your-vps-ip>:8080/healthz` → `ok`.

### 2. Docker Compose

```bash
curl -fsSLO https://raw.githubusercontent.com/Dimas-oktavian17/jncia-web-lab/main/docker-compose.yml
docker compose up -d
```

Change the host port via `PORT=3000 docker compose up -d`.

Auto-port pull-based deploy with built-in health/header verification and automatic rollback:

```bash
curl -fsSL https://raw.githubusercontent.com/Dimas-oktavian17/jncia-web-lab/main/scripts/deploy-vps.sh | bash
```

If port `8080` is already allocated on the VPS, `deploy-vps.sh` automatically selects the next free port (`8081`–`8180`), saves it in `/opt/jncia-web-lab/.env`, verifies `/healthz` + `gzip` + `immutable` + `CSP`, and rolls back on failure. See [LAUNCH-CHECKLIST.md](./LAUNCH-CHECKLIST.md) for the full pre-launch checklist and rollback procedure.

Update to the latest image anytime:

```bash
docker compose pull && docker compose up -d
```

### 3. Portainer (Stacks)

1. Open **Portainer → Stacks → Add stack**.
2. Choose **Web editor** (paste [`docker-compose.yml`](./docker-compose.yml)) **or** **Repository** (`https://github.com/Dimas-oktavian17/jncia-web-lab`, compose path `docker-compose.yml`).
3. Optional env var: `PORT=8080` (or map through Nginx Proxy Manager / Traefik).
4. Click **Deploy the stack**.

### 4. Dokploy

- **Option A — Docker Image (recommended, zero VPS build CPU):**
  1. Create a new **Application** in your Dokploy project.
  2. Provider: **Docker** → Image: `ghcr.io/dimas-oktavian17/jncia-web-lab:latest`.
  3. **Domains** → add your domain (e.g., `lab.yourdomain.com`), set **Container Port** to **`8080`**, enable **HTTPS** (Let's Encrypt).
  4. Click **Deploy**.
- **Option B — Docker Compose:**
  1. Create a **Compose** service pointing to `https://github.com/Dimas-oktavian17/jncia-web-lab` (Compose path: `./docker-compose.yml`).
  2. Route your domain to service `jncia-web-lab` on port **`8080`**, then click **Deploy**.
- **Option C — Build from GitHub:**
  1. Provider: **GitHub**, Build type: **Dockerfile** (`./Dockerfile`), Container Port: **`8080`**.

### 5. Reverse Proxy / HTTPS Notes

The container intentionally serves plain HTTP on port **`8080`** so it plugs cleanly behind **Traefik** (Dokploy/Coolify), **Nginx Proxy Manager** (Portainer), or **Caddy**:

```caddyfile
lab.yourdomain.com {
    reverse_proxy 127.0.0.1:8080
}
```

---

## Performance & Security Defaults

| Property | Configuration |
| --- | --- |
| Runtime image | `nginxinc/nginx-unprivileged:1.27-alpine` (multi-stage, static files only) |
| Architectures | `linux/amd64`, `linux/arm64` |
| Process user | Non-root (`nginx`, UID `101`), `read_only: true`, `cap_drop: [ALL]` |
| Compression | Build-time `gzip -9` sidecars served via `gzip_static on` |
| Caching | `/assets/*` → `1y immutable`; `/index.html` → `no-cache, must-revalidate` |
| Security headers | `CSP` (self-only), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, `COOP` |
| Health check | `GET /healthz` → `200 ok` (`access_log off`) |
| Memory footprint | `64M` limit (`16M` reservation) in `docker-compose.yml` |
| External requests | `0` on initial page load (enforced by Playwright E2E) |

---

## Local Development

Canonical package manager: **`npm`** (`package-lock.json`, Node.js `>= 22`).

```bash
npm ci
npm run dev          # Local Vite dev server
npm run typecheck    # Strict TypeScript check
npm run lint         # ESLint check
npm test             # Unit, integration & scale tests
npm run build        # Production build to dist/
npm run check:bundle # Verify initial eager JS/CSS budgets & lazy split integrity
npm run test:e2e     # Playwright Chromium E2E tests
```

---

## License & Copyright

Copyright © 2026 **[oktanetflow.vercel.app](https://oktanetflow.vercel.app)**

Released under the [MIT License](./LICENSE).
