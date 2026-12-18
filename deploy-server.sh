#!/bin/bash
# Motohava - Tek tıkla sunucu kurulum scripti
# Kullanım: bash deploy-server.sh [PORT]
# Varsayılan port: 8080

set -e

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

PORT="${1:-8080}"
APP_DIR="/var/www/motohava"
REPO_URL="https://github.com/Hilmikirkgoz/motohava.git"

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Motohava Sunucu Kurulumu v1.0${NC}"
echo -e "${GREEN}  Port: $PORT${NC}"
echo -e "${GREEN}========================================${NC}"

if [[ $EUID -ne 0 ]]; then
   echo -e "${RED}Root ile çalıştır: sudo bash deploy-server.sh $PORT${NC}"
   exit 1
fi

if ! [[ "$PORT" =~ ^[0-9]+$ ]] || [ "$PORT" -lt 1024 ] || [ "$PORT" -gt 65535 ]; then
    echo -e "${RED}Geçersiz port: $PORT (1024-65535)${NC}"
    exit 1
fi

if ss -tlnp | grep -q ":$PORT "; then
    echo -e "${YELLOW}Uyarı: Port $PORT kullanımda. Devam ediliyor...${NC}"
fi
echo -e "\n${YELLOW}[1/6] Sistem paketleri...${NC}"
apt update && apt install -y nginx git

echo -e "\n${YELLOW}[2/6] Uygulama dizini...${NC}"
mkdir -p "$APP_DIR"
cd "$APP_DIR"

if [ -d ".git" ]; then
    echo "Repo güncelleniyor..."
    git pull origin main
else
    echo "Repo klonlanıyor..."
    git clone "$REPO_URL" .
fi

rm -rf node_modules 2>/dev/null || true
chown -R www-data:www-data "$APP_DIR"

echo -e "\n${YELLOW}[3/6] Nginx konfigürasyonu (port $PORT)...${NC}"

cat > /etc/nginx/sites-available/motohava << EOF
# Motohava - Port $PORT
server {
    listen $PORT;
    listen [::]:$PORT;
    server_name _;

    root $APP_DIR;
    index index.html;

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css text/xml text/javascript application/javascript application/json application/xml image/svg+xml;

    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|webmanifest|json)$ {
        expires 1y;
        add_header Cache-Control "public, immutable";
        access_log off;
    }

    location /sw.js {
        add_header Cache-Control "no-cache, no-store, must-revalidate";
        expires -1;
        add_header Service-Worker-Allowed "/";
    }

    location /manifest.webmanifest {
        add_header Cache-Control "no-cache";
    }

    location / {
        try_files \$uri \$uri/ /index.html;
    }

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "geolocation=(self)" always;

    access_log /var/log/nginx/motohava_access.log;
    error_log /var/log/nginx/motohava_error.log;
}
EOF

ln -sf /etc/nginx/sites-available/motohava /etc/nginx/sites-enabled/motohava
nginx -t && systemctl reload nginx

echo -e "\n${YELLOW}[4/6] Firewall...${NC}"
if command -v ufw &> /dev/null; then
    ufw allow "$PORT/tcp" comment "Motohava" 2>/dev/null || true
fi
iptables -C INPUT -p tcp --dport "$PORT" -j ACCEPT 2>/dev/null || \
    iptables -I INPUT -p tcp --dport "$PORT" -j ACCEPT

echo -e "\n${YELLOW}[5/6] Güncelleme scripti...${NC}"
cat > /usr/local/bin/motohava-update << 'UPD_EOF'
#!/bin/bash
set -e
APP_DIR="/var/www/motohava"
cd "$APP_DIR"
echo "[\$(date)] Güncelleme..."
git pull origin main
nginx -t && systemctl reload nginx
echo "[\$(date)] Bitti."
UPD_EOF
chmod +x /usr/local/bin/motohava-update

echo -e "\n${GREEN}========================================${NC}"
echo -e "${GREEN}  KURULUM TAMAMLANDI!${NC}"
echo -e "${GREEN}========================================${NC}"

SERVER_IP=\$(hostname -I | awk '{print \$1}')
PUBLIC_IP=\$(curl -s --max-time 3 ifconfig.me 2>/dev/null || echo "IP alınamadı")

echo -e "\n${GREEN}Erişim:${NC}"
echo -e \"  Yerel:  ${YELLOW}http://\$SERVER_IP:$PORT${NC}\"
echo -e \"  Dış:    ${YELLOW}http://\$PUBLIC_IP:$PORT${NC}\"

echo -e "\n${GREEN}Komutlar:${NC}"
echo -e \"  Güncelle:  ${YELLOW}sudo motohava-update${NC}\"
echo -e \"  Loglar:    ${YELLOW}tail -f /var/log/nginx/motohava_access.log${NC}\"
echo -e \"  Test:      ${YELLOW}curl -I http://localhost:$PORT${NC}\"

echo -e "\n${GREEN}PWA/HTTPS:${NC}"
echo -e \"  IP:Port ile PWA 'Ana Ekrana Ekle' ÇALIŞMAZ (HTTPS gerek).\"
echo -e \"  Domain için: ${YELLOW}sudo certbot --nginx -d domain.com${NC}\"
echo -e \"  SSH tunnel:  ${YELLOW}ssh -L 8080:localhost:$PORT user@server${NC}\"

echo -e "\n${YELLOW}Test...${NC}"
sleep 1
if curl -s -o /dev/null -w \"%{http_code}\" \"http://localhost:$PORT\" | grep -q \"200\"; then
    echo -e \"${GREEN}✓ Sunucu hazır (HTTP 200)${NC}\"
else
    echo -e \"${RED}✗ Yanıt yok. Log: journalctl -u nginx${NC}\"
fi