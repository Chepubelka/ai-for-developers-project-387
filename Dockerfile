FROM node:24.22.0-bookworm-slim AS web-build
WORKDIR /src
RUN npm install --global pnpm@12.30.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY contract/package.json ./contract/
COPY web/package.json ./web/
RUN pnpm --filter @call-booking/web install --frozen-lockfile
COPY web/ ./web/
RUN pnpm --filter @call-booking/web build

FROM golang:1.25.4-alpine AS api-build
WORKDIR /src
COPY backend/ ./
RUN CGO_ENABLED=0 go build -trimpath -tags timetzdata -o /booking ./cmd/api

FROM scratch
COPY --from=api-build /booking /booking
COPY --from=web-build /src/web/dist /web
ENV PORT=8080 WEB_DIST_DIR=/web
EXPOSE 8080
USER 65532:65532
ENTRYPOINT ["/booking"]
