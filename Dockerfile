FROM emscripten/emsdk:4.0.7 AS caption-wasm
RUN apt-get update && apt-get install -y --no-install-recommends python3-pip ninja-build \
    && python3 -m pip install --target /opt/caption-cmake cmake==3.31.6
ENV PYTHONPATH=/opt/caption-cmake
ENV PATH=/opt/caption-cmake/bin:${PATH}
RUN git init /caption-source \
    && git -C /caption-source remote add origin https://github.com/nanamitm/libaribcaption.git \
    && git -C /caption-source fetch --depth=1 origin 6e44f44b11f6f8b1ab00077255e38bb230d9c23b \
    && git -C /caption-source checkout --detach FETCH_HEAD
RUN emcmake cmake -S /caption-source -B /caption-source/build-wasm -G Ninja -DCMAKE_BUILD_TYPE=Release \
    && cmake --build /caption-source/build-wasm --target aribcaption_wasm -j 2

FROM node:24-trixie AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY example/package.json ./example/package.json
COPY fonts/package.json ./fonts/package.json
RUN npm ci

FROM node:24-trixie AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
COPY --from=caption-wasm /caption-source/build-wasm/wasm /caption-source/build-wasm/wasm
COPY --from=caption-wasm /caption-source/LICENSE /caption-source/LICENSE
COPY --from=caption-wasm /caption-source/build-wasm/_deps/freetype-src/docs/FTL.TXT /caption-source/build-wasm/_deps/freetype-src/docs/FTL.TXT
ENV NODE_ENV=production
RUN npm run caption:prepare -- --from /caption-source/build-wasm/wasm \
    && npm run build && npm -w example run build

FROM node:24-trixie AS runner
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean && \
    apt-get update && \
    apt-get install -y ffmpeg
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/fonts ./fonts
COPY --from=builder /app/example/dist ./example/dist
COPY --from=builder /app/example/build ./example/build
COPY --from=builder /app/example/public ./example/public
COPY --from=builder /app/example/package.json ./example/
COPY --from=builder /app/package.json ./
COPY --from=deps /app/node_modules ./node_modules

EXPOSE 23234

ENV HOST=0.0.0.0

WORKDIR /app/example
CMD ["node", "build/server/index.js"]
