FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Same-origin /api via nginx proxy — leave VITE_API_BASE empty
ENV VITE_API_BASE=
ARG VITE_LABSEAT_SITE_NAME_ZH
ARG VITE_LABSEAT_SITE_NAME_EN
ARG VITE_LABSEAT_PHOTO_URL
ARG VITE_LABSEAT_PHOTO_CREDIT
ARG VITE_LABSEAT_GUIDE_4F_URL
ARG VITE_LABSEAT_GUIDE_5F_URL
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
