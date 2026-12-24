FROM oven/bun:1.5.0 AS build
WORKDIR /app

COPY package.json bun.lock ./
COPY packages/api-client/package.json packages/api-client/
RUN bun install --frozen-lockfile --ignore-scripts

COPY tsconfig.json build.ts ./
COPY src src
RUN bun run build

# The executable needs glibc and CA certificates, which this image has, and nothing else.
FROM gcr.io/distroless/base-debian13
COPY --from=build /app/dist/server /server
ENV NODE_ENV=production PORT=80
EXPOSE 80
CMD ["/server"]
