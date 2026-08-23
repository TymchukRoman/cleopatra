# cleo-exec — runs code over untrusted data.
#
# The inverse trade from cleo-fetch: this container may hold task data, so its
# egress is default-deny (the cleo-allowlist network). A container with both broad
# egress and access to task data must not exist (Concerns §5).
FROM node:22-alpine

RUN apk add --no-cache python3 py3-pip \
 && addgroup -g 10001 cleo \
 && adduser -u 10001 -G cleo -s /bin/sh -D cleo

# Create /scratch owned by the runtime user BEFORE the volume is mounted.
# Docker seeds a fresh named volume from the image's directory — including its
# ownership — so without this the volume arrives owned by root and the container,
# which runs as 10001, cannot write to it. The spec calls it "one explicit
# writable volume"; this is what actually makes it writable.
RUN mkdir -p /scratch && chown 10001:10001 /scratch

WORKDIR /scratch
USER 10001:10001
ENTRYPOINT ["/bin/sh", "-c"]
