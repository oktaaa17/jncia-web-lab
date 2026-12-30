# syntax=docker/dockerfile:1.7
# Copyright (c) 2026 oktanetflow.vercel.app — MIT License

FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
COPY scripts ./scripts

RUN npm run build && npm run check:bundle

# Pre-compress static assets once at build time so runtime Nginx uses gzip_static (zero VPS CPU)
RUN find /app/dist -type f \
      \( -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.svg' -o -name '*.json' \) \
      -size +256c \
      -exec sh -c 'for f do gzip -9 -c "$f" > "$f.gz"; done' _ {} +

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

ARG IMAGE_VERSION=1.0.0
ARG IMAGE_CREATED=unknown
ARG IMAGE_REVISION=unknown

LABEL org.opencontainers.image.title="JNCIA Web Lab" \
      org.opencontainers.image.description="Lightweight self-hostable browser-based Junos OS (JNCIA / JN0-106) network lab simulator. Copyright (c) 2026 oktanetflow.vercel.app" \
      org.opencontainers.image.url="https://oktanetflow.vercel.app" \
      org.opencontainers.image.source="https://github.com/Dimas-oktavian17/jncia-web-lab" \
      org.opencontainers.image.documentation="https://github.com/Dimas-oktavian17/jncia-web-lab#readme" \
      org.opencontainers.image.authors="oktanetflow.vercel.app" \
      org.opencontainers.image.vendor="oktanetflow.vercel.app" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${IMAGE_VERSION}" \
      org.opencontainers.image.created="${IMAGE_CREATED}" \
      org.opencontainers.image.revision="${IMAGE_REVISION}"

COPY docker/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html
COPY LICENSE /usr/share/licenses/jncia-web-lab/LICENSE

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1
