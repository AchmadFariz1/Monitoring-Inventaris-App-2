@echo off
setlocal
echo [EITSS] Menjalankan Cloudflare Quick Tunnel ke http://localhost:3000 ...
echo [EITSS] Salin URL https://*.trycloudflare.com yang muncul lalu masukkan ke:
echo         GitHub Pages -^> Settings -^> Backend URL (Live HTTPS)
echo         atau buka ?api=https://^<URL-TUNNEL^>.trycloudflare.com
echo.
cloudflared tunnel --url http://localhost:3000
pause
