# cleo-fetch — reads the open web, holds nothing.
#
# This image has broad egress by necessity: fetching arbitrary pages is the job.
# The compensating control is that it carries NO credentials, so a hostile page
# that fully owns this container comes away with a throwaway filesystem and a
# scratch volume (Concerns §5).
FROM node:22-alpine

# Non-root, matching buildContainerSpec's User. --cap-drop=ALL and a read-only
# rootfs are applied at run time, not baked here.
RUN addgroup -g 10001 cleo && adduser -u 10001 -G cleo -s /bin/sh -D cleo

WORKDIR /app
COPY fetch-agent/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY fetch-agent/ ./

USER 10001:10001
ENTRYPOINT ["node", "/app/index.js"]
