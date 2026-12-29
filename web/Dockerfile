# syntax=docker/dockerfile:1

FROM node:24 AS build-stage

WORKDIR /work

COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm install --legacy-peer-deps

COPY . .

ARG VITE_BASEMAP_PMTILES_URL=/maps/japan-light-20251201-v1.pmtiles
ENV VITE_BASEMAP_PMTILES_URL=$VITE_BASEMAP_PMTILES_URL

RUN npm run build


FROM nginx:1.30.0

COPY --from=build-stage /work/build/client /work/build/client
COPY nginx.template.conf /etc/nginx/nginx.template.conf
COPY reflect-envs.sh /docker-entrypoint.d/reflect-envs.sh
RUN chmod +x /docker-entrypoint.d/reflect-envs.sh

EXPOSE 80
