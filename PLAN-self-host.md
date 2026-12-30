# Implementation Plan: Self-Hosted VPS Container, GitHub Publishing & Performance

> **Status:** COMPLETE (Phase 2: Plan executed; container build/publish executes on first GitHub Actions push)
> **Source of truth:** [SPEC-self-host.md](./SPEC-self-host.md)
> **Task breakdown:** [TASKS-self-host.md](./TASKS-self-host.md)

## Architecture & Component Dependencies

```text
  [src/store/workspaceLibrary.ts]
        │  (fix import -> ./labStoreCore.ts, eliminates eager 42.79 kB gz CLI preload)
        ▼
  [vite build -> dist/] ──► [scripts/check-bundle.mjs] (hard gate: <= 118 kB gz eager JS)
        │
        ├── public/favicon.svg + index.html (author/description/copyright, zero 404s)
        ├── src/App.tsx + src/styles/app.css (subtle © oktanetflow.vercel.app chip, CLS = 0)
        │
        ▼
  [Dockerfile (multi-stage)]
        ├── Stage 1: node:22-alpine (npm ci -> npm run build -> check-bundle -> gzip -9 -k)
        └── Stage 2: nginxinc/nginx-unprivileged:1.27-alpine (static dist + docker/nginx.conf + OCI labels)
                │
                ├── docker-compose.yml (Portainer Stacks / Dokploy / Coolify / Docker CLI)
                └── .github/workflows/ci-publish.yml
                        ├── Quality gates (typecheck, lint, test, build, check:bundle, test:e2e)
                        ├── Container build & smoke test (/healthz, gzip, immutable cache, UID != 0)
                        └── Multi-arch push (linux/amd64, linux/arm64) -> ghcr.io/dimas-oktavian17/jncia-web-lab
```

## Implementation Order

1. **Performance fix first (`SH-01`):** Fix `workspaceLibrary.ts` import leak and add `scripts/check-bundle.mjs` so we measure the exact before/after eager JS gzip improvement right away.
2. **Branding, metadata & favicon (`SH-02`):** Add `public/favicon.svg`, update `index.html`, `package.json`, `src/App.tsx`, `src/styles/app.css`, and add unit render assertion in `tests/unit/uiRender.test.ts`.
3. **Container & self-host configs (`SH-03`):** Create `.dockerignore`, `docker/nginx.conf`, `Dockerfile`, and `docker-compose.yml` tuned for pull size, pre-compressed `gzip_static`, immutable caching, non-root execution, and Portainer/Dokploy ergonomics.
4. **GitHub CI/CD, licensing & docs (`SH-04`):** Create `.github/workflows/ci-publish.yml`, `LICENSE` (MIT), update `.gitignore`, and write comprehensive `README.md` with copy-paste VPS guides.
5. **Verification & clean Git init (`SH-05`):** Run every local quality gate (`typecheck`, `lint`, `test`, `build`, `check:bundle`, `test:e2e`), validate YAML/JSON/workflow syntax, run `git init` cleanly, inspect `git status`, and report exact measured metrics (zero remote push until user confirms).

## Parallelizable vs. Sequential

- `SH-01` (`workspaceLibrary.ts` + `check-bundle.mjs`) and `SH-03` (`Dockerfile`, `nginx.conf`, `docker-compose.yml`, `.dockerignore`) touch disjoint files and can be authored cleanly together; `SH-02` and `SH-04` also touch mostly disjoint files except `package.json` (`check:bundle` script + metadata — update once).
- `SH-05` (full build, bundle gate, tests, E2E, `git init`) runs strictly **after** `SH-01`–`SH-04` complete.

## Risks & Mitigations

| Risk | Likelihood | Mitigation |
| --- | --- | --- |
| Strict `Content-Security-Policy` blocks xterm.js runtime styles or Vite module behavior | Medium | Allow `style-src 'self' 'unsafe-inline'` (required by xterm.js DOM/style injection); keep `script-src 'self'`, `connect-src 'self'`, `img-src 'self' data: blob:`, `font-src 'self' data:`; verify header & runtime in CI smoke test and document exact header line. |
| Docker is not installed locally so `Dockerfile` / `nginx.conf` cannot be executed locally | High (known) | Carefully double-check Nginx directives (`nginxinc/nginx-unprivileged` listens on 8080, PID in `/tmp/nginx.pid`, writable temp dirs, `gzip_static on`, `add_header` inheritance rules — repeat security headers in locations that define `add_header`!) and add full smoke tests in GitHub Actions before publishing. |
| Nginx `add_header` inheritance drops server-level security headers inside `location` blocks that set `Cache-Control` | High (classic Nginx bug) | Put `add_header` security headers inside a snippet or explicitly repeat them in `/assets/` and `/index.html` locations (or use `nginx` `include` snippet inside `docker/nginx.conf` copied into `/etc/nginx/conf.d/` — wait: avoid colliding with `conf.d/*.conf` by placing snippet at `/etc/nginx/snippets/security-headers.conf`!). |
| `© oktanetflow.vercel.app` chip overlaps `.toast-stack` or terminal dock | Low | Offset `.toast-stack` from `bottom: 12px` to `bottom: 34px`; anchor watermark inside `TopologyCanvas` `overlay` at `bottom: 8px; right: 12px;` with `z-index: 10`, `pointer-events: auto` on link only, verified by Playwright E2E + `CLS = 0`. |
| `pnpm-lock.yaml` confuses contributors or Docker builds | Low | Document `npm` / `package-lock.json` as canonical in `README.md`, ignore `pnpm-lock.yaml` & `pnpm-workspace.yaml` in `.dockerignore`, and leave them untouched locally per "Ask first" boundary. |

## Verification Checkpoints

- **Checkpoint A (after `SH-01`):** `npm run build` produces `dist/index.html` without `chunk-junos-cli` in `modulepreload`, and `node scripts/check-bundle.mjs` exits `0` with measured before/after numbers.
- **Checkpoint B (after `SH-02`–`SH-04`):** `npm run typecheck`, `npm run lint`, and `npm test` pass cleanly; YAML/JSON syntax validated.
- **Checkpoint C (final `SH-05`):** `npm run build`, `npm run check:bundle`, `npm run test:e2e` (including `externalRequests === []` and `CLS === 0`), and `git status` all clean and verified.
