# BmhDrives Agent as a Home Assistant app. The agent files are copies of bmhdrives/agent
# (node tools/sync-collector.mjs keeps them the same).
FROM node:22-alpine
RUN apk add --no-cache smartmontools zfs util-linux e2fsprogs-extra tini && command -v badblocks
WORKDIR /agent
COPY agent/package.json agent/agent.js agent/collector.js ./
ENV NODE_ENV=production \
    BMHDRIVES_NO_SELF_UPDATE=1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "agent.js"]
