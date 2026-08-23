# cleo-exec — runs code over untrusted data.
#
# The inverse trade from cleo-fetch: this container may hold task data, so its
# egress is default-deny (the cleo-allowlist network). A container with both broad
# egress and access to task data must not exist (Concerns §5).
FROM node:22-alpine

RUN apk add --no-cache python3 py3-pip \
 && addgroup -g 10001 cleo \
 && adduser -u 10001 -G cleo -s /bin/sh -D cleo

WORKDIR /scratch
USER 10001:10001
ENTRYPOINT ["/bin/sh", "-c"]
