# Launch Checklist & Rollback Plan — JNCIA Web Lab (v1.0.0)

> **Target Host:** `root@172.20.30.180` (pull-based via GHCR, auto-port starting at `8080`)
> **Image:** `ghcr.io/dimas-oktavian17/jncia-web-lab:latest` (`linux/amd64`, `linux/arm64`)
> **Copyright:** `oktanetflow.vercel.app` (MIT License)

---

## Pre-Launch Checklist

### Code Quality & Tests
- [x] Strict TypeScript check passes (`npm run typecheck` → exit `0`)
- [x] ESLint check passes (`npm run lint` → exit `0`)
- [x] Unit, integration & scale tests pass (`npm test` → `23/23` files, `118/118` tests)
- [x] Production Vite build succeeds (`vite build` → `680ms`, zero `> 500 kB` chunk warnings)
- [x] Playwright Chromium E2E tests pass (`npm run test:e2e -- --workers=1` → `7/7`, `CLS = 0`, `externalRequests = []`)
- [x] Specs & launch docs committed cleanly (`SPEC-self-host.md`, `PLAN-self-host.md`, `TASKS-self-host.md`, `README.md`, `LAUNCH-CHECKLIST.md`)

### Performance
- [x] Eager `chunk-junos-cli` `modulepreload` leak fixed (`workspaceLibrary.ts` → `./labStoreCore.ts` + `includeDependenciesRecursively: false` in `vite.config.ts`)
- [x] `presets.ts` split into immutable `chunk-lab-presets` (`30.43 kB` raw / `6.93 kB` gz)
- [x] Eager JS reduced from **`558.98 kB` raw / `154.66 kB` gz** → **`401.45 kB` raw / `117.38 kB` gz** (−24.1%)
- [x] `npm run check:bundle` gate passes (`<= 118 kB` gz eager JS, `<= 10 kB` gz CSS, zero lazy chunk leaks)
- [x] Pre-compressed build-time `.gz` sidecars + `gzip_static on` + `1y immutable` `/assets/*` caching in `docker/nginx.conf`
- [ ] Verify compressed pull size (`<= 25 MB`) & `/healthz` latency on first GitHub Actions run

### Security
- [x] Non-root runtime container (`nginxinc/nginx-unprivileged:1.27-alpine`, UID `101`, port `8080`)
- [x] Hardened Compose defaults: `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, minimal `tmpfs`
- [x] Security headers via `/etc/nginx/snippets/security-headers.conf` (`CSP` self-only, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `COOP`)
- [x] Zero secrets, PATs, or `.env` files committed; `.gitignore` and `.dockerignore` verified
- [x] Zero external requests on initial page load (`externalRequests === []`)
- [ ] `npm audit --omit=dev --audit-level=high` — **blocked locally** by TLS certificate verification error (`unable to verify the first certificate` against `registry.npmjs.org`); re-run on a clean network or GitHub Actions runner

### Infrastructure & Publishing
- [x] Multi-stage `Dockerfile` + `docker-compose.yml` + `.github/workflows/ci-publish.yml` ready
- [x] Pull-based auto-port deploy script ready ([scripts/deploy-vps.sh](./scripts/deploy-vps.sh)) — automatically picks the first free port in `8080–8180` if `8080` is already allocated, reuses existing container port on updates, verifies headers, and auto-rolls back on failure
- [x] `.gitattributes` forces LF line endings on `.sh`, `.conf`, `.yml`, `Dockerfile`
- [ ] Push repository to `https://github.com/Dimas-oktavian17/jncia-web-lab` *(requires user confirmation & GitHub repo creation)*
- [ ] Confirm GitHub Actions `CI & Publish Container` passes and set GHCR package visibility to **Public**
- [ ] Deploy onto `ssh root@172.20.30.180` *(blocked locally: `Permission denied (publickey)` — needs authorized SSH key or running `scripts/deploy-vps.sh` after connecting)*

---

## Rollback Plan

### Trigger Conditions
- `/healthz` fails to return `200 ok` after deploy
- Missing/broken assets, CSP errors, or console `pageerror`s
- Port conflict or unexpected container restart loop

### Automatic Rollback
`scripts/deploy-vps.sh` tags the running container's previous image ID as `ghcr.io/dimas-oktavian17/jncia-web-lab:rollback` **before** pulling the new image. If post-deploy verification fails, it automatically restores `IMAGE_TAG=rollback` and runs `docker compose up -d --remove-orphans`.

### Manual Rollback (< 1 minute)
```bash
cd /opt/jncia-web-lab
sed -i 's/^IMAGE_TAG=.*/IMAGE_TAG=rollback/' .env
docker compose up -d
curl -fsS http://127.0.0.1:$(grep '^PORT=' .env | cut -d= -f2)/healthz
```

Or pin an older published SHA/version tag:
```bash
IMAGE_TAG=sha-<previous-commit> bash /opt/jncia-web-lab/deploy-vps.sh
```

---

## Post-Launch Verification & Monitoring

1. Health check: `curl -fsS http://172.20.30.180:<PORT>/healthz` → `ok`
2. Container status & memory: `docker ps --filter name=jncia-web-lab && docker stats --no-stream jncia-web-lab` (expect `< 20 MB` idle RSS)
3. Headers & compression: `curl -sSI -H 'Accept-Encoding: gzip' http://172.20.30.180:<PORT>/` and an `/assets/index-*.js` URL (expect `no-cache` on `/`, `immutable` + `Content-Encoding: gzip` on `/assets/*`)
4. Browser smoke test: Open `http://172.20.30.180:<PORT>`, load Lab 3, open R1 CLI (`xterm.js`), verify `© oktanetflow.vercel.app` chip and zero console/network errors
5. Logs: `docker logs --tail 50 jncia-web-lab` (confirm clean startup, zero 404/500 errors)
