# BmhDrives: one image for the Home Assistant app and for plain Docker.
ARG NODE_IMAGE=node:22-alpine

# The web app is the same files on every machine, so it's built once, natively, on the machine that builds the
# image (BUILDPLATFORM). Built under arm64 emulation, npm ci crashed QEMU (illegal instruction) and the
# release build hung until GitHub stopped it after 6 hours, so the 1.0.13 and 1.0.14 images never published.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
# What's New reads the changelog into the app (web/src/whatsnew.jsx imports ../../CHANGELOG.md).
COPY CHANGELOG.md /CHANGELOG.md
RUN npx vite build

# The server's packages are plain JavaScript (nodemailer), so they install natively too, and no Node.js runs
# under emulation at all. A package with native code would need this stage on the target platform again.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE}
# smartmontools reads the drives; zfs and util-linux describe pools and volumes; tini reaps smartctl.
RUN apk add --no-cache tzdata smartmontools zfs util-linux e2fsprogs-extra tini && command -v badblocks
ENV NODE_ENV=production \
    DATA_DIR=/data \
    WEB_DIR=/app/web/dist \
    AGENT_DIR=/app/agent \
    HTTP_PORT=8097 \
    HTTPS_PORT=8443
WORKDIR /app/server
COPY --from=deps /app/server/node_modules ./node_modules
COPY server/package.json ./
COPY server/src ./src
COPY agent /app/agent
COPY --from=web /web/dist /app/web/dist
RUN sed -i "s/\r$//" /app/agent/install.sh /app/agent/install-macos.sh
EXPOSE 8097 8443
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:${HTTP_PORT}/health >/dev/null || exit 1
# Runs as root: smartctl needs raw access to the drives. In Docker, give it the drives with
# --privileged (or --device for each drive plus --cap-add SYS_RAWIO,SYS_ADMIN).
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--no-warnings=ExperimentalWarning", "src/index.js"]
