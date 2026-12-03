FROM nginx:1.27-alpine

COPY nginx.conf          /etc/nginx/conf.d/default.conf
COPY docker-entrypoint.sh /docker-entrypoint.d/10-flyover-config.sh
COPY index.html          /usr/share/nginx/html/
COPY flyover.js          /usr/share/nginx/html/
COPY plane_sprites.png   /usr/share/nginx/html/

RUN chmod +x /docker-entrypoint.d/10-flyover-config.sh

EXPOSE 80
