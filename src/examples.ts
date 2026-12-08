import type { MessageKey } from "./i18n/types";

/**
 * Built-in, sanitized example configurations. The first one is loaded on a
 * fresh visit; it is a correct, realistic configuration so the first trace a
 * user sees is trustworthy.
 */

export interface ExampleConfig {
  id: string;
  name: MessageKey;
  description: MessageKey;
  config: string;
}

const classic = `# configuration file /etc/nginx/nginx.conf:
worker_processes auto;

events {
  worker_connections 1024;
}

http {
  map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
  }

  upstream app_pool {
    server 10.0.0.11:8080;
    server 10.0.0.12:8080 weight=2;
  }

  upstream api_pool {
    server unix:/run/api.sock;
    server 10.0.1.10:8080 backup;
  }

  # Redirect every plain HTTP request to HTTPS.
  server {
    listen 80 default_server;
    server_name _;
    return 301 https://$host$request_uri;
  }

  server {
    listen 443 ssl;
    server_name example.com www.example.com;

    ssl_certificate /etc/ssl/certs/example.com.crt;
    ssl_certificate_key /etc/ssl/private/example.com.key;
    ssl_protocols TLSv1.2 TLSv1.3;

    location /api/ {
      proxy_pass http://api_pool/;
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $remote_addr;
    }

    location /assets/ {
      root /var/www;
      expires 30d;
    }

    location /ws {
      proxy_pass http://app_pool;
      proxy_http_version 1.1;
      proxy_set_header Upgrade $http_upgrade;
      proxy_set_header Connection $connection_upgrade;
    }

    location / {
      root /var/www/html;
      try_files $uri $uri/ /index.html;
    }
  }
}

stream {
  upstream tcp_pool {
    server 127.0.0.1:9000;
  }

  server {
    listen 9001;
    proxy_pass tcp_pool;
  }
}
`;

const spa = `# configuration file /etc/nginx/sites-available/blog.conf:
http {
  server {
    listen 80;
    server_name blog.example.com;

    root /srv/blog/public;
    index index.php index.html;

    location / {
      try_files $uri $uri/ /index.php?$query_string;
    }

    location ~ \\.php$ {
      try_files $uri =404;
      fastcgi_pass unix:/run/php-fpm/www.sock;
      fastcgi_index index.php;
      fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
    }

    location = /favicon.ico {
      access_log off;
      expires 30d;
      return 204;
    }
  }

  server {
    listen 80;
    server_name old.example.com;
    return 301 https://blog.example.com$request_uri;
  }
}
`;

const microservices = `# configuration file /etc/nginx/nginx.conf:
http {
  map $host $backend {
    default   web;
    api.example.com    api;
    admin.example.com  admin;
  }

  server {
    listen 80 default_server;
    server_name _;
    return 404;
  }

  server {
    listen 80;
    server_name example.com api.example.com admin.example.com;

    location / {
      proxy_pass http://$backend;
      proxy_set_header Host $host;
      proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
  }

  server {
    listen 8080;
    server_name metrics.internal;

    location /metrics {
      proxy_pass http://prometheus:9090;
    }
  }
}
`;

const broken = `# configuration file /etc/nginx/nginx.conf:
http {
  upstream payments {
    server 10.0.0.5:8080;
  }

  upstream payments {
    server 10.0.0.6:8080;
  }

  server {
    listen 80;
    server_name shop.example.com;

    location /api/ {
      proxy_pass http://payments/v1/;
    }

    location /admin {
      alias /srv/admin/;
      index index.html;
    }

    location /checkout {
      proxy_pass http://billing;
    }
  }

  server {
    listen 443 ssl;
    server_name secure.shop.example.com;

    location / {
      root /srv/shop;
    }
  }

  server {
    listen 80;
    server_name shop.example.com;

    location /duplicate {
      return 200;
    }
  }
}
`;

export const examples: ExampleConfig[] = [
  { id: "classic", name: "example.classic", description: "example.classic.description", config: classic },
  { id: "spa", name: "example.spa", description: "example.spa.description", config: spa },
  {
    id: "microservices",
    name: "example.microservices",
    description: "example.microservices.description",
    config: microservices
  },
  { id: "broken", name: "example.broken", description: "example.broken.description", config: broken }
];

export const sampleConfig = examples[0].config;
