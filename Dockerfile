FROM debian:trixie-slim AS build
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates clang curl git lld \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY package.blood package.lock ./
COPY scripts/install-blood.sh scripts/
RUN bash scripts/install-blood.sh /opt/blood
ENV PATH="/opt/blood:$PATH"

COPY src src
RUN blood --frozen build -o /server

# The executable needs glibc and CA certificates, which this image has, and nothing else.
FROM gcr.io/distroless/base-debian13
COPY --from=build /server /server
ENV PORT=80
# A request can't give up a DNS lookup. A silent server is asked twice, by default for 5 seconds each time.
ENV RES_OPTIONS=timeout:1
EXPOSE 80
CMD ["/server"]
