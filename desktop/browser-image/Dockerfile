# Linux arm64 image ID from the local Docker Desktop daemon. Build with --pull=false.
FROM --platform=linux/arm64 node@sha256:363e1587494626837fa7f9a23bdb453d13b0ff3c67c705c2805cfc69c2d2fad7

ARG CHROMIUM_VERSION=155.0.8059.39-1~deb12u1
ARG CHROMIUM_DEB_SHA256=924331300fec8182d81fa4a6db3178395b982c0b1c080c5f51a92f78c54b8edf
RUN set -eu; \
    apt-get update; \
    cd /tmp; \
    apt-get download "chromium=${CHROMIUM_VERSION}"; \
    printf '%s  %s\n' "$CHROMIUM_DEB_SHA256" "chromium_${CHROMIUM_VERSION}_arm64.deb" | sha256sum -c -; \
    apt-get install -y --no-install-recommends "./chromium_${CHROMIUM_VERSION}_arm64.deb"; \
    rm -f "chromium_${CHROMIUM_VERSION}_arm64.deb"; \
    rm -rf /var/lib/apt/lists/*

COPY --chmod=0555 desktop/browser-image/start-browser.sh /usr/local/bin/start-browser
COPY --chmod=0555 desktop/browser-container-bridge.mjs /opt/dragons/browser-container-bridge.mjs
USER 65534:65534
ENV HOME=/tmp
ENTRYPOINT ["/usr/local/bin/start-browser"]
