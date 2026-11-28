# Isolated container for running apibench without touching host sessions
# or requiring any cloud database keys.
#
# Build:
#   docker build -t apibench .
# Run (pass your model provider key only at runtime, never baked into the image):
#   docker run --rm -e GEMINI_API_KEY="$GEMINI_API_KEY" \
#     -v "$(pwd)/site/public/data:/app/site/public/data" \
#     apibench node bench/run.mjs --all --model google/gemini-4-neon

FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates git && rm -rf /var/lib/apt/lists/*

# Install OpenCode CLI inside the container so sessions stay completely isolated
RUN curl -fsSL https://opencode.ai/install | bash
ENV PATH="/root/.opencode/bin:${PATH}"

WORKDIR /app
COPY .npmrc package.json package-lock.json* ./
RUN npm install --no-audit --no-fund

COPY bench ./bench
COPY site/public/data ./site/public/data

ENTRYPOINT []
CMD ["node", "bench/run.mjs", "--all"]
