# cleo-browser — a headless browser that is never authenticated (D-24).
#
# Browser automation is the highest-risk tool in the box, and the risk is entirely
# in the session: logged-in cookies plus attacker-authored page content in one
# process. So this profile logs into NOTHING — not the owner's accounts, and not
# accounts created for her. A hostile page that fully owns this container comes
# away with a throwaway profile and a scratch volume.
#
# The profile directory is deliberately inside the container's ephemeral layer, so
# it cannot survive the run even by accident.
FROM mcr.microsoft.com/playwright:v1.62.1-noble

RUN groupadd -g 10001 cleo && useradd -u 10001 -g cleo -m -s /bin/sh cleo

WORKDIR /app
COPY browser-agent/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY browser-agent/ ./

# No persistent profile volume. Nothing to steal, nothing to carry over.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
USER 10001:10001
ENTRYPOINT ["node", "/app/index.js"]
