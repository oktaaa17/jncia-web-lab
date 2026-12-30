# Tasks: Self-Hosted VPS Container, GitHub Publishing & Performance

> **Status:** COMPLETE (Phase 4 implemented; container image build/smoke test runs in GitHub Actions upon push)
> **Source of truth:** [SPEC-self-host.md](./SPEC-self-host.md) · [PLAN-self-host.md](./PLAN-self-host.md)
> **Rule:** Every task touches `<= 5` files, is dependency-ordered, and has explicit acceptance & verification steps.

- [x] **SH-01**: Fix eager `chunk-junos-cli` `modulepreload` leak & add bundle budget gate *(also added `includeDependenciesRecursively: false` and `chunk-lab-presets` in `vite.config.ts` — eager JS dropped from `154.66 kB` gz to `117.38 kB` gz!)*
  - Acceptance: `src/store/workspaceLibrary.ts` imports `createDefaultLabDocument` from `./labStoreCore.ts`; `scripts/check-bundle.mjs` parses `dist/index.html`, rejects `chunk-junos-cli` in `modulepreload`, enforces eager JS `<= 118 kB gz` and CSS `<= 10 kB gz`, and prints exact asset sizes. `package.json` includes `"check:bundle"` and metadata (`author`, `homepage`, `license`, `repository`).
  - Verify: `npm run build && npm run check:bundle`
  - Files: `src/store/workspaceLibrary.ts`, `scripts/check-bundle.mjs`, `package.json`

- [x] **SH-02**: Add local SVG favicon, HTML metadata, and zero-CLS `oktanetflow.vercel.app` watermark
  - Acceptance: `public/favicon.svg` served locally (no `/favicon.ico` 404s); `index.html` includes favicon, meta description, author `oktanetflow.vercel.app`, and copyright header comment; `src/App.tsx` renders subtle `<a className="brand-watermark" href="https://oktanetflow.vercel.app" target="_blank" rel="noopener noreferrer">© oktanetflow.vercel.app</a>` inside canvas overlay; `src/styles/app.css` styles watermark (`z-index: 10`, bottom-right) and offsets `.toast-stack` to `bottom: 34px`; unit test verifies attribution link & safe `rel` attribute.
  - Verify: `npm run typecheck && npm test`
  - Files: `public/favicon.svg`, `index.html`, `src/App.tsx`, `src/styles/app.css`, `tests/unit/uiRender.test.ts`

- [x] **SH-03**: Add multi-stage unprivileged Dockerfile, optimized Nginx config, `.dockerignore`, and Compose stack
  - Acceptance: `Dockerfile` builds via `node:22-alpine` (`npm ci`, `npm run build`, `npm run check:bundle`, pre-compresses `.gz` sidecars with `gzip -9 -k`), serves static assets from `nginxinc/nginx-unprivileged:1.27-alpine` on port `8080` as non-root with OCI labels crediting `oktanetflow.vercel.app` and `HEALTHCHECK` against `/healthz`. `docker/security-headers.conf` avoids Nginx `add_header` drop bugs across `/assets/`, `/index.html`, and `/` locations. `docker-compose.yml` supports CLI, Portainer Stacks, and Dokploy out of the box with `read_only` filesystem + minimal `tmpfs` mounts and restart policy.
  - Verify: Inspect `Dockerfile`, `docker/nginx.conf`, `docker/security-headers.conf`, `docker-compose.yml`, `.dockerignore` (live Docker build runs in GitHub Actions since Docker is absent locally).
  - Files: `.dockerignore`, `docker/security-headers.conf`, `docker/nginx.conf`, `Dockerfile`, `docker-compose.yml`

- [x] **SH-04**: Add MIT `LICENSE`, GitHub Actions CI/CD GHCR publish workflow, `.gitignore` polish, and `README.md`
  - Acceptance: `LICENSE` carries MIT text with `Copyright (c) 2026 oktanetflow.vercel.app`. `.github/workflows/ci-publish.yml` runs `typecheck`, `lint`, `test`, `build`, `check:bundle`, Playwright `test:e2e`, container smoke test (`/healthz`, `gzip`, `immutable`, non-root UID check, compressed image size summary), and publishes multi-arch (`linux/amd64`, `linux/arm64`) images to `ghcr.io/dimas-oktavian17/jncia-web-lab` on `main`/`v*`. `.gitignore` excludes `.env*` and OS junk. `README.md` documents features, copyright, and quick-start guides for Docker CLI, Docker Compose, Portainer, Dokploy, and reverse-proxy HTTPS.
  - Verify: Parse workflow YAML (Node/Python check if available) + review all links/commands.
  - Files: `LICENSE`, `.gitignore`, `.github/workflows/ci-publish.yml`, `README.md`

- [x] **SH-05**: Run all local quality gates, record measured before/after metrics, and initialize clean Git repository
  - Acceptance: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run check:bundle`, and `npm run test:e2e` all pass (including `externalRequests === []` and `CLS === 0`). `git init` performed cleanly with `main` branch and no ignored/build/secret files tracked. `SPEC-self-host.md`, `PLAN-self-host.md`, and `TASKS-self-host.md` updated with measured results & status (without pushing to GitHub until user confirms).
  - Verify: `npm run typecheck; npm run lint; npm test; npm run build; npm run check:bundle; npm run test:e2e; git status`
  - Files: `SPEC-self-host.md`, `PLAN-self-host.md`, `TASKS-self-host.md` (status updates)
