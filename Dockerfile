FROM node:22-alpine

# The app build reads card assets from the repository root.
WORKDIR /opt/ceki
COPY . .

WORKDIR /opt/ceki/app
ARG VITE_SUPABASE_URL=
ARG VITE_SUPABASE_PUBLISHABLE_KEY=
RUN npm ci && npm run build && npm prune --omit=dev --ignore-scripts

ENV NODE_ENV=production
ENV PORT=80
ENV CEKI_DATA_DIR=/data

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 80) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "--experimental-sqlite", "/opt/ceki/app/server/dist/index.js"]
