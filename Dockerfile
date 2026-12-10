FROM node:22-alpine AS build

WORKDIR /workspace/app

# Copy the repository because the build script reads card assets from its root.
COPY . /workspace/

RUN npm ci && npm run build

FROM node:22-alpine AS runtime

ENV NODE_ENV=production
ENV PORT=3001
WORKDIR /workspace/app

# Install only runtime dependencies while keeping npm workspaces available.
COPY app/package.json app/package-lock.json ./
COPY app/client/package.json ./client/package.json
COPY app/server/package.json ./server/package.json
COPY app/shared/package.json ./shared/package.json
RUN npm ci --omit=dev --ignore-scripts

COPY --from=build /workspace/app/server/dist ./server/dist
COPY --from=build /workspace/app/shared/dist ./shared/dist
COPY --from=build /workspace/app/client/dist ./client/dist

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
