# PostgreSQL 16 (Alpine) com a extensão pgvector (spec agent-knowledge-base, design D9).
#
# Parte da MESMA base `postgres:16-alpine` de antes e só acrescenta a extensão: trocar para a imagem
# oficial do pgvector (Debian/glibc) sobre o mesmo volume mudaria a ordenação de textos (musl x
# glibc) e poderia corromper índices. Dev, CI (Testcontainers) e produção usam esta imagem.
ARG POSTGRES_IMAGE=postgres:16-alpine

FROM ${POSTGRES_IMAGE} AS build
ARG PGVECTOR_VERSION=v0.8.0
RUN apk add --no-cache --virtual .build-deps build-base git \
 && git clone --branch "${PGVECTOR_VERSION}" --depth 1 https://github.com/pgvector/pgvector.git /tmp/pgvector \
 && cd /tmp/pgvector \
 # Sem LLVM/JIT: dispensa o clang e o bitcode (a extensão funciona igual, sem JIT).
 && make OPTFLAGS="" with_llvm=no \
 && make install with_llvm=no \
 && apk del .build-deps \
 && rm -rf /tmp/pgvector

FROM ${POSTGRES_IMAGE}
COPY --from=build /usr/local/lib/postgresql/vector.so /usr/local/lib/postgresql/vector.so
COPY --from=build /usr/local/share/postgresql/extension/vector* /usr/local/share/postgresql/extension/
