# musth: the page (web/) as plain files, served by a small Go server on
# distroless. Build from the repository root:
#
#   docker build -f docker/Dockerfile .
#
# The page is served as any static host would serve it: its token
# placeholder stays, so it finds no local server and uses WebUSB. web/classic/
# (the old page, which needs the local server) is left out (.dockerignore).

# Every RUN is in a stage on the build machine's platform: the server is
# cross-compiled, and the runtime stage only copies, so building linux/arm64
# needs no emulation.

# The server, standard library only, built on the build machine's platform and
# cross-compiled for the target one.
FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine3.25@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS server
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY docker/server/go.mod ./
COPY docker/server/*.go ./
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/musth-web .

# The page with fixed modes (directories 755, files 644, owner root): the
# server's user reads it and cannot change it, whatever modes the files had in
# the build context. The server refuses to start on a file it cannot read.
FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine3.25@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS page
COPY web/ /web/
RUN find /web -type d -exec chmod 755 {} + && find /web -type f -exec chmod 644 {} +

# Runtime: the static binary and the page, no shell, no package manager.
# Pinned by digest (the multi-arch index of the tag).
FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5

LABEL org.opencontainers.image.title="musth" \
      org.opencontainers.image.description="Theme builder for muOS 2606.0: the page, served as plain files by a small Go server" \
      org.opencontainers.image.source="https://github.com/adzpm/musth" \
      org.opencontainers.image.licenses="MIT"

COPY --from=server /out/musth-web /usr/local/bin/musth-web
COPY --from=page /web/ /app/web/

# 8080 serves the page; 8081 only /healthz, outside the page's connection cap,
# for the probes and the HEALTHCHECK.
ENV LISTEN=:8080 \
    HEALTH_LISTEN=:8081 \
    WEB_DIR=/app/web
# The image's nonroot user; nothing is written at run time.
USER 65532:65532
EXPOSE 8080 8081

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 CMD ["musth-web", "healthcheck"]
ENTRYPOINT ["musth-web"]
