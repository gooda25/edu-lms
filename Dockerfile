FROM node:22-bookworm-slim
# openssl لازم لمحرك Prisma. مفيش حزم apt تانية من غير بناء ومحاولة محلية (دروس LESSONS)
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
RUN npm ci --workspace @lms/api --workspace @lms/shared --workspace @lms/core --include-workspace-root
COPY packages/shared packages/shared
COPY packages/core packages/core
COPY apps/api apps/api
RUN npx prisma generate --schema apps/api/prisma/schema.prisma
ENV NODE_ENV=production PORT=4000
EXPOSE 4000
WORKDIR /app/apps/api
# المهاجرات بتتطبّق قبل التشغيل
CMD ["sh", "-c", "npx prisma migrate deploy && node --import tsx src/server.ts"]
