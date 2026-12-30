# Spec: Self-Hosted VPS Container, GitHub Publishing & Pull/Load Performance

> **Status:** COMPLETE (local repo & quality gates verified; container multi-arch build/publish pending first GitHub Actions push since Docker is not installed locally)
> **Parent Specs:** [SPEC.md](./SPEC.md) · [SPEC-pnetlab-cabling.md](./SPEC-pnetlab-cabling.md) · [SPEC-pnetlab-slim-ux.md](./SPEC-pnetlab-slim-ux.md) · [SPEC-device-actions.md](./SPEC-device-actions.md) · [SPEC-lab-manager.md](./SPEC-lab-manager.md) · [SPEC-v2.md](./SPEC-v2.md)
> **Plan:** [PLAN-self-host.md](./PLAN-self-host.md) · **Tasks:** [TASKS-self-host.md](./TASKS-self-host.md)
> **Copyright / Attribution:** `oktanetflow.vercel.app` (MIT License)

## Resolved Decisions

1. **GitHub Repository & GHCR Image:** `Dimas-oktavian17/jncia-web-lab` → `ghcr.io/dimas-oktavian17/jncia-web-lab:latest`.
2. **Container Runtime Base:** `nginxinc/nginx-unprivileged:1.27-alpine` (non-root UID 101, port `8080`, `gzip_static`, immutable `/assets/*` caching, `no-cache` on `index.html`, CSP/security headers, `/healthz`).
3. **License:** MIT License with `Copyright (c) 2026 oktanetflow.vercel.app`.
4. **Canonical Lockfile:** Standardize Docker & CI on `npm ci` (`package-lock.json`); ignore `pnpm-lock.yaml` / `pnpm-workspace.yaml` in `.dockerignore` without deleting them unless requested.
5. **UI Attribution Placement:** Subtle `© oktanetflow.vercel.app` watermark link in bottom-right of canvas overlay (`CLS = 0`, zero external requests, `.toast-stack` offset to `bottom: 34px`), plus `index.html` metadata, `package.json`, `LICENSE`, `README.md`, and OCI image labels.

---

## Assumptions

```text
ASSUMPTIONS I'M MAKING:
1. The application remains 100% client-side static assets (React 19 + Vite 8 + TypeScript 6 + lazy xterm.js) with zero backend server, zero database, and browser `localStorage` persistence — VPS self-hosting serves only the compiled `dist/` bundle.
2. Zero external network requests on page load remains a hard requirement (`e2e/jncia-lab.spec.ts` asserts `externalRequests === []`). Any `oktanetflow.vercel.app` attribution is purely local text/link (clicked by the user, never fetched at load time).
3. Primary distribution channel is a public GitHub repository with pre-built multi-arch container images (`linux/amd64` + `linux/arm64`) published to GitHub Container Registry (`ghcr.io/<owner>/<repo>:latest`) so VPS users on Portainer, Dokploy, Coolify, or Docker Compose can pull and run in seconds without building Node/Vite on the VPS.
4. Recommended container runtime is `nginxinc/nginx-unprivileged:1.27-alpine` (non-root UID 101, listening on unprivileged port `8080`, minimal attack surface, full SPA fallback, pre-compressed `gzip_static`, HTTP caching & security headers, `/healthz` endpoint).
5. Reverse-proxy TLS (HTTPS) is delegated to the VPS platform (Dokploy/Traefik, Portainer + Nginx Proxy Manager, Coolify, or Caddy); the container itself serves fast HTTP on port `8080`.
6. Because neither `docker` nor `gh` CLI is installed on the local Windows workstation (`git 2.33.0`, `node v22.22.2`, `npm`, `pnpm 12.8.1` are present), container builds and multi-arch smoke tests will be executed and verified by GitHub Actions CI once pushed to GitHub. Local verification covers all Node/Vite/Playwright gates and static config checks.
7. Existing `schemaVersion: 1` `localStorage` workspace and `.json` lab export formats stay 100% untouched.
→ Correct any of these in the review questions before we lock this spec and advance to Plan → Tasks → Implement.
```

---

## 1. Objective

Package the delivered **JNCIA Web Lab** (all specs v1 + v2 complete) as an ultra-fast, self-hostable container image published on **GitHub / GHCR**, attributed to **`oktanetflow.vercel.app`**, so you and anyone with a VPS can pull and run it immediately via **Docker CLI**, **Docker Compose**, **Portainer**, or **Dokploy** — with **zero local dev dependency** and optimized **image pull size**, **VPS runtime footprint**, and **browser initial load performance**.

### User Stories & Acceptance Criteria

- **Self-Hoster (You / Community VPS User):** As a VPS owner, I can deploy JNCIA Web Lab with a single `docker run` or `docker-compose.yml` paste in **Portainer** / **Dokploy** / **Coolify** / **Docker CLI** without installing Node.js or building source code on my VPS.
- **ARM & x86 VPS Compatibility:** The published GHCR image supports both `linux/amd64` and `linux/arm64` so it runs natively on standard x86_64 VPS instances and ARM servers (e.g., Hetzner CAX, Oracle Cloud Ampere).
- **Fast Pull & Fast First Paint:** The container image is small, serves pre-compressed static assets (`gzip_static`) with immutable long-term caching on hashed `/assets/*` and revalidation on `index.html`, and removes the measured `chunk-junos-cli` eager `modulepreload` leak so initial JS load meets the `< 125 kB gz` target from `SPEC-v2.md`.
- **Clear Copyright Attribution:** `oktanetflow.vercel.app` appears consistently and tastefully in the UI (non-layout-shifting, zero external requests), `index.html` metadata, `package.json`, `LICENSE`, `README.md`, and OCI container labels.
- **Zero-Friction GitHub Publishing:** A clean Git repository (proper `.gitignore`, `.dockerignore`, no build artifacts or secrets) and GitHub Actions workflow validate all quality gates and automatically build, smoke-test, and publish multi-arch images to GHCR on pushes to `main` and version tags (`v*`).

---

## 2. Measured Performance Baseline & Optimization Targets

Per `/performance-optimization`, targets are anchored to real measurements taken on `d:\jncia-labs` (`dist/` built with Vite `8.4.5`, Node `v22.22.2`):

### Measured Baseline (Current `dist/`)

| Asset | Raw | Gzip | Brotli | Load Timing (Current) |
| --- | --- | --- | --- | --- |
| `index-DiA2KzM3.js` | `173.32 kB` | `46.50 kB` | `40.49 kB` | Entry (eager) |
| `vendor-react-DsYxURy-.js` | `212.73 kB` | `65.60 kB` | `56.46 kB` | `modulepreload` (eager) |
| `rolldown-runtime-DRW34idl.js` | `0.29 kB` | `0.23 kB` | `0.19 kB` | `modulepreload` (eager) |
| `chunk-junos-cli-DEWEpCz3.js` | `172.63 kB` | **`42.79 kB`** | `36.83 kB` | **`modulepreload` (EAGER LEAK!)** |
| `index-Cu9qOuxf.css` | `28.42 kB` | `5.46 kB` | `4.81 kB` | Stylesheet (eager) |
| `XtermView-Je7Lzxe0.js` | `327.10 kB` | `82.13 kB` | `69.01 kB` | Lazy (on terminal open) |
| `XtermView-BrP-ENHg.css` | `3.85 kB` | `0.99 kB` | `0.76 kB` | Lazy (on terminal open) |
| Other lazy modals/panels (7 JS) | `29.76 kB` | `10.77 kB` | `9.48 kB` | Lazy (on demand) |
| `dist/index.html` | `0.65 kB` | — | — | Document |
| **Total `dist/assets/`** | **`950.10 kB`** | **`254.47 kB`** | **`~218 kB`** | Entire app payload |

### Diagnosed Bottleneck #1 — Eager `chunk-junos-cli` Preload Leak (Fixed)

- **Evidence (Before):** `dist/index.html` emitted `<link rel="modulepreload" crossorigin href="/assets/chunk-junos-cli-DEWEpCz3.js">`, forcing the browser to eagerly download `172.64 kB raw / 42.59 kB gz` (level 9) on initial HTML parse — pushing real initial JS to **`558.98 kB raw / 154.66 kB gz`** (exceeding the `< 125 kB gz` budget).
- **Root Causes (Two Compounding Bugs):**
  1. `src/store/workspaceLibrary.ts:3` imported `createDefaultLabDocument` from `./labStore.ts` (which statically imports `CLISession` → `junosSchema.ts`) instead of `./labStoreCore.ts`.
  2. In `vite.config.ts` (Rolldown / Vite 8.4.5), `codeSplitting.groups` defaults `includeDependenciesRecursively: true`, causing `chunk-junos-cli` to swallow shared dependencies (`types.ts`, `configTree.ts`, `ipMath.ts`) and forcing `index-*.js` to statically import from `chunk-junos-cli`!
- **Fix Applied:**
  1. Updated `src/store/workspaceLibrary.ts:3` to import `createDefaultLabDocument` from `./labStoreCore.ts`.
  2. Added `includeDependenciesRecursively: false` on `chunk-junos-cli` in `vite.config.ts`.
  3. Split `src/labs/presets.ts` into its own immutable `chunk-lab-presets` (`includeDependenciesRecursively: false`) so `index-*.js` stays well under `48 kB` decimal gz (`41.58 KiB` / `43.05 kB` Vite output) without weakening `tests/integration/scale.test.ts`.
- **Measured Result (After, `scripts/check-bundle.mjs` gzip level 9):**
  - Eager JS: **`558.98 kB raw / 154.66 kB gz` → `401.45 kB raw / 117.38 kB gz` (−157.53 kB raw / −37.28 kB gz, −24.1%)**
  - Eager CSS: `28.86 kB raw / 5.51 kB gz` (budget `<= 10.00 kB gz`)
  - Total `dist/`: `952.84 kB raw / 255.52 kB gz` (budget `<= 1100.00 kB raw`)
  - `chunk-junos-cli` (`161.83 kB raw / 39.58 kB gz` Vite) and `XtermView` (`334.94 kB raw / 84.46 kB gz` Vite): **0 eager references in `dist/index.html`**.

### Diagnosed Bottleneck #2 — Self-Hosted VPS Pull, CPU & Caching Overhead

- **Static Asset Size:** Total app assets are `< 1 MB` raw / `~255 kB` gzipped; shipping Node.js/Vite in the runtime image would waste hundreds of MB on pull. A multi-stage build producing only static files + unprivileged Alpine Nginx keeps the image tiny and fast to pull.
- **Pre-compressed Serving:** Pre-generating `.gz` sidecars (`gzip -9 -k`) inside the Docker build stage lets Nginx serve assets with `gzip_static on` (maximum compression ratio with zero per-request VPS CPU overhead; fallback `gzip on` for dynamic/uncompressed responses).
- **HTTP Caching Strategy:**
  - `/assets/*` (Vite content-hashed files): `Cache-Control: public, max-age=31536000, immutable`
  - `/index.html` and `/`: `Cache-Control: no-cache` (ensures users immediately see new versions after container pull/update without stale chunk 404s)
  - `/healthz`: returns `200 OK` plain text `ok` with `access_log off;` (lightweight container health check for Docker/Portainer/Dokploy)
- **Inline SVG Favicon:** Add a lightweight local SVG favicon (`public/favicon.svg`) referenced from `index.html` to eliminate `/favicon.ico` 404 requests on self-hosted deployments (zero external requests).

### Reframed Performance Budgets (Testable Targets)

| Metric | Measured Baseline | Target Budget (Hard Gate) |
| --- | --- | --- |
| Initial eager JS (`index.html` script + `modulepreload`s) | **`155.11 kB` gz** (includes leaked `chunk-junos-cli`) | **`<= 118 kB` gz** (no `chunk-junos-cli` in `modulepreload`) |
| Initial CSS | `5.46 kB` gz | `<= 10 kB` gz |
| Total `dist/` static payload (raw) | `950.75 kB` | `<= 1.1 MB` |
| Published container image compressed pull size (`amd64` / `arm64`) | N/A (not containerized yet) | **`<= 25 MB` compressed** (nginx-unprivileged alpine) |
| Container cold start → `/healthz` 200 OK | N/A | **`< 2 s`** |
| Container idle RAM usage on VPS | N/A | **`< 20 MB` RSS** |
| Core Web Vitals (`1280×720`) | `CLS = 0.00` | `LCP <= 2.5 s`, `INP <= 50 ms`, `CLS = 0.00` |
| External requests on initial page load | `0` | **`0`** (strictly enforced by Playwright E2E) |

---

## 3. Tech Stack

- **App (unchanged, zero new runtime dependencies):** React `19.3.1`, TypeScript `6.0.3`, Vite `8.4.5`, `@xterm/xterm` `6.0.0`, `@xterm/addon-fit` `0.11.0`
- **Test & Lint (unchanged):** Vitest `5.1.2` (`@vitest/coverage-v8`), ESLint `10.17.0`, Playwright `1.66.1`
- **Build Stage Container:** `node:22-alpine` (matches local Node `v22.22.2`, reproducible lockfile install)
- **Runtime Stage Container:** `nginxinc/nginx-unprivileged:1.27-alpine` *(configurable in review — see Open Questions)*
- **CI/CD & Registry:** GitHub Actions + `docker/build-push-action` (Buildx, QEMU multi-arch, GHA layer cache) → **GHCR (`ghcr.io/<owner>/<repo>`)**
- **Self-Host Targets:** Docker CLI, Docker Compose v2 (`docker-compose.yml`), Portainer Stacks, Dokploy (GHCR image / Compose / Dockerfile), Coolify / generic reverse proxy

---

## 4. Commands

### Local Development & Verification

```powershell
# Type-check strict TypeScript
npm run typecheck

# Lint all source and test files
npm run lint

# Run unit, integration, and scale tests
npm test

# Production build + verify bundle size & no chunk-junos-cli modulepreload leak
npm run build
node scripts/check-bundle.mjs

# Playwright browser E2E tests (includes zero external requests & CLS/layout assertions)
npm run test:e2e
```

### Self-Hosted VPS Deployment Commands (Target End-State)

```bash
# Quick Docker CLI run (pull prebuilt image from GHCR)
docker run -d --name jncia-web-lab --restart unless-stopped -p 8080:8080 ghcr.io/<owner>/<repo>:latest

# Docker Compose / Portainer / Dokploy
docker compose pull && docker compose up -d

# Local build fallback (on any host with Docker)
docker compose up -d --build
```

---

## 5. Project Structure (Additions & Targeted Changes)

```text
d:\jncia-labs\
├── SPEC-self-host.md                  # This spec
├── PLAN-self-host.md                  # Phase 2 plan (created after approval)
├── TASKS-self-host.md                 # Phase 3 task list (created after approval)
├── Dockerfile                         # Multi-stage node:22-alpine -> nginx-unprivileged + pre-gzipped assets + OCI labels
├── .dockerignore                      # Exclude node_modules, dist, .git, tests, e2e, specs, coverage, reports
├── docker-compose.yml                 # Ready-to-use Compose file for CLI, Portainer Stacks & Dokploy
├── docker/
│   └── nginx.conf                     # Non-root port 8080, gzip_static, immutable /assets/* cache, SPA fallback, security headers, /healthz
├── .github/
│   └── workflows/
│       └── ci-publish.yml             # CI quality gates + bundle check + multi-arch GHCR publish + container smoke test
├── scripts/
│   └── check-bundle.mjs               # Zero-dep Node script asserting initial JS gzip budget & no eager chunk-junos-cli preload
├── public/
│   └── favicon.svg                    # Tiny local inline-style SVG icon (prevents 404s, zero external requests)
├── LICENSE                            # Chosen license attributed to oktanetflow.vercel.app
├── README.md                          # Project overview, copyright, Docker/Portainer/Dokploy/Compose quick-start, reverse-proxy notes
├── .gitignore                         # Keep existing ignores + .env* / OS junk (keep repo clean)
├── package.json                       # Add metadata (author, homepage, license, repository) + "check:bundle" script
├── index.html                         # Add local favicon, meta description/author ("oktanetflow.vercel.app"), copyright comment
└── src/
    ├── store/workspaceLibrary.ts      # Fix eager leak: import createDefaultLabDocument from ./labStoreCore.ts
    └── components/                    # Subtle local copyright attribution (exact placement confirmed in review)
```

---

## 6. Code Style & Key Config Patterns

All TypeScript changes stay minimal and match existing strict conventions (`strict: true`, `noUncheckedIndexedAccess: true`, explicit `.ts` imports, `React.memo`).

Example `docker/nginx.conf` pattern (unprivileged, pre-compressed, immutable assets, SPA fallback, security headers):

```nginx
server {
    listen 8080;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;

    server_tokens off;
    gzip on;
    gzip_static on;
    gzip_comp_level 6;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;

    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
    add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self';" always;

    location = /healthz {
        access_log off;
        add_header Content-Type text/plain;
        return 200 "ok\n";
    }

    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        add_header X-Content-Type-Options "nosniff" always;
        try_files $uri =404;
    }

    location = /index.html {
        add_header Cache-Control "no-cache, must-revalidate" always;
        add_header X-Content-Type-Options "nosniff" always;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

*(Note: verify `CSP` with xterm.js canvas/style injection and Vite runtime in Playwright or container smoke test; adjust `style-src` / `worker-src` only if empirically needed.)*

---

## 7. Testing Strategy

1. **Bundle Performance Gate (`scripts/check-bundle.mjs`):** Runs immediately after `npm run build` locally and in CI. Parses `dist/index.html`, computes gzip sizes of all eager JS/CSS resources (excluding lazy chunks), fails if `chunk-junos-cli` appears in `modulepreload`, and fails if initial eager JS exceeds `118 kB gz` or CSS exceeds `10 kB gz`.
2. **Existing Quality Gates (must stay 100% green):**
   - `npm run typecheck`
   - `npm run lint`
   - `npm test` (unit, integration, scale benchmarks)
   - `npm run test:e2e` (verifies `externalRequests === []`, Lab 3 solve + reload persistence, canvas area budget, `CLS = 0`, and copyright link present without causing network traffic or layout shift)
3. **UI Render Unit Tests (`tests/unit/uiRender.test.ts`):** Verify `oktanetflow.vercel.app` attribution renders with proper `rel="noopener noreferrer"` and preserves existing `data-testid` hooks.
4. **CI Container Build & Smoke Test (`.github/workflows/ci-publish.yml`):** Builds image locally in Actions, runs container detached, polls `/healthz` (`200 OK`), verifies `/` returns `index.html`, verifies `/assets/*.js` returns `Content-Encoding: gzip` + `Cache-Control: immutable`, verifies non-root UID (`id -u != 0`), and reports compressed image size in the job summary before pushing multi-arch manifest to GHCR.

---

## 8. Boundaries

- **Always do:**
  - Keep zero new runtime npm dependencies and preserve `schemaVersion: 1` compatibility.
  - Keep zero external network requests on initial page load (`externalRequests === []`).
  - Run `typecheck`, `lint`, `test`, `build`, `check:bundle`, and `test:e2e` after final edits.
  - Run container non-root (`nginxinc/nginx-unprivileged`) with minimal attack surface and `.dockerignore` excluding dev/test files.
  - Document only verified image names, ports, commands, and measured metrics.
- **Ask first:**
  - Creating the remote GitHub repository or pushing commits/tags to GitHub.
  - Removing an existing lockfile (`package-lock.json` or `pnpm-lock.yaml`).
  - Changing the license model or adding external analytics/CDN assets.
  - Editing global git configuration or installing system tools (`docker`, `gh`).
- **Never do:**
  - Commit secrets, GitHub PATs, `.env` files, `node_modules/`, `dist/`, `coverage/`, or `test-results/`.
  - Weakly bypass or delete failing unit/E2E tests to make CI pass.
  - Load fonts, images, icons, or scripts from `oktanetflow.vercel.app` or external CDNs on page load.

---

## 9. Success Criteria

- [ ] `src/store/workspaceLibrary.ts` imports `createDefaultLabDocument` from `./labStoreCore.ts`, and `dist/index.html` no longer `modulepreload`s `chunk-junos-cli`.
- [ ] `node scripts/check-bundle.mjs` passes with measured before/after numbers showing initial eager JS reduced from **`155.11 kB` gz** to **`<= 118 kB` gz**.
- [ ] `Dockerfile`, `.dockerignore`, `docker/nginx.conf`, and `docker-compose.yml` are complete, follow non-root/pre-compressed/cache-optimized design, and support Docker CLI, Portainer Stacks, and Dokploy out of the box.
- [ ] `.github/workflows/ci-publish.yml` runs all quality gates, checks bundle budgets, builds & smoke-tests the container, and publishes multi-arch (`linux/amd64`, `linux/arm64`) images to GHCR with OCI labels.
- [ ] `oktanetflow.vercel.app` copyright attribution is present in the UI (zero layout shift, zero external requests), `index.html`, `package.json`, `LICENSE`, `README.md`, and OCI labels.
- [ ] `README.md` gives copy-paste quick-start deployment instructions for Docker CLI, Docker Compose, Portainer, Dokploy, and reverse-proxy HTTPS.
- [ ] `git init` is configured cleanly with `.gitignore` and zero unintended files staged (remote push waits for user confirmation).
- [ ] All local checks (`typecheck`, `lint`, `test`, `build`, `check:bundle`, `test:e2e`) pass after final edits; container image build/push/smoke test is honestly noted as pending first GitHub Actions run (since Docker is not installed locally).

---

## 10. Open Questions

None — all 5 decisions resolved and locked above.
