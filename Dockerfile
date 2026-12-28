FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# The simulator uses nothing but Node itself, so no node_modules here.
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY --from=build /app/dist ./dist
COPY src/ui/index.html ./src/ui/index.html
COPY assets ./assets
USER node
# Inside a container, 127.0.0.1 can't be reached from outside it.
ENV HOST=0.0.0.0
CMD ["node", "dist/ui/server.js"]
