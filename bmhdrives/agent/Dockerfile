# BmhDrives agent for Docker, Unraid and TrueNAS SCALE apps.
#   docker build -t bmhdrives-agent bmhdrives/agent
#   docker run -d --name bmhdrives-agent --restart unless-stopped --privileged \
#     -v /dev:/dev:ro -v /run/udev:/run/udev:ro -v /etc/hostname:/etc/host-hostname:ro \
#     -v bmhdrives-agent:/state \
#     -e BMHDRIVES_URL=http://SERVER:8097 -e BMHDRIVES_ENROLL=bde_… bmhdrives-agent
# /state keeps the agent's key and identity, so a recreated container stays the same host.
FROM node:22-alpine
RUN apk add --no-cache smartmontools zfs util-linux tini
WORKDIR /agent
COPY package.json agent.js collector.js ./
ENV NODE_ENV=production \
    BMHDRIVES_STATE=/state \
    BMHDRIVES_NO_SELF_UPDATE=1
VOLUME /state
LABEL org.opencontainers.image.title="BmhDrives Agent" \
      org.opencontainers.image.description="Reports this machine's drive health to BmhDrives" \
      org.opencontainers.image.licenses="MIT"
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "agent.js"]
