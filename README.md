# EditCut AI

ClipCut ve LingoSync'i tek stüdyoda birleştiren, yapay zekâ destekli video kurgu uygulaması: kelime bazlı transkript, kinetik altyazı, dikey kadrajlama, yüz takibi, dublaj ve MCP otomasyonu.

Uygulama üç şekilde çalışır:

- **Geliştirme:** Express sunucusu Vite'ı ara katman olarak çalıştırır (`bun run dev`).
- **Sunucu (Docker / VPS):** derlenmiş istemci `dist/` ve tek dosya `server.js`.
- **Masaüstü (Tauri 2):** aynı sunucu yerel bir Node yan süreci olarak çalışır, pencere onu açar.

## Gereksinimler

- [Bun](https://bun.sh) 1.x (bağımlılıklar `bun.lock` ile sabit)
- Node.js 20 veya üstü (sunucu ve masaüstü yan süreci için)
- Masaüstü derlemesi için ek olarak Rust araç zinciri ve [Tauri 2 ön koşulları](https://v2.tauri.app/start/prerequisites/)

## Hızlı başlangıç

```bash
bun install --frozen-lockfile
cp .env.example .env    # en az GEMINI_API_KEY'i doldurun
bun run dev             # http://127.0.0.1:3000
```

## Komutlar

| Komut | Ne yapar |
| --- | --- |
| `bun run dev` | Geliştirme sunucusu (Vite ara katmanıyla) |
| `bun run build` | İstemciyi `dist/`, sunucuyu `server.js` olarak derler |
| `bun run start` | Derlenmiş sunucuyu çalıştırır |
| `bun run lint` | TypeScript tip denetimi |
| `bun run test` | Vitest birim testleri |
| `bun run tauri:dev` / `tauri:build` | Masaüstü uygulamasını çalıştırır / paketler |

## Ortam değişkenleri

Tam liste ve açıklamalar `.env.example` içinde. Önemli olanlar:

| Değişken | Not |
| --- | --- |
| `GEMINI_API_KEY` | Varsayılan yapay zekâ sağlayıcısı. Anahtarlar yalnızca sunucuda kalır. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY` … | İsteğe bağlı diğer sağlayıcılar |
| `HOST` | Varsayılan `127.0.0.1`. Docker/VPS için `0.0.0.0` olmalı. |
| `MCP_AUTH_TOKEN` | Sunucu ağa açıkken zorunlu; yoksa MCP komut uçları 503 döner. |
| `ALLOWED_HOSTS`, `ALLOWED_ORIGINS` | Yerel ağ adı veya başka bir alan adından erişim gerekiyorsa |
| `CSP_MODE` | İçerik güvenlik politikası: `report` (varsayılan, yalnızca konsol uyarısı), `enforce` veya `off` |

## Güvenlik notları

- Sunucu varsayılan olarak yalnızca bu makineden erişilebilir (`127.0.0.1`).
- `/api` uçları başka sitelerden gelen tarayıcı isteklerini reddeder; DNS rebinding'e karşı Host başlığı denetlenir.
- Ollama ve VoxCPM2 adresleri DNS çözümlendikten sonra denetlenir, yönlendirmeler izlenmez.
- Derlenmiş uygulama bir içerik güvenlik politikası (CSP) gönderir; şimdilik yalnızca rapor modunda. Masaüstü penceresi de aynı sunucuyu açtığı için politika orada da geçerlidir (`tauri.conf.json` içindeki `csp` ayarı yalnızca Tauri'nin kendi sunduğu dosyalara uygulanır). Konsolda CSP uyarısı kalmadığında `CSP_MODE=enforce` yapın.
- Uygulamada henüz kullanıcı girişi yok. Sunucuyu internete açacaksanız önüne TLS'li bir ters vekil (Caddy, Nginx, Traefik) koyun ve `MCP_AUTH_TOKEN` belirleyin.

## Docker ile çalıştırma

```bash
cp .env.example .env
# .env içinde GEMINI_API_KEY ve MCP_AUTH_TOKEN'ı doldurun (openssl rand -hex 32)
docker compose up -d --build
```

`docker-compose.yml` portu yalnızca `127.0.0.1:3000` üzerinde açar. Dışarıya açmadan önce bir ters vekil ekleyin. Sağlık kontrolü: `GET /api/health`.

## Fontlar

Altyazı ve tema fontları (Plus Jakarta Sans, Montserrat, Outfit, Bricolage Grotesque, Literata, JetBrains Mono) `public/fonts/` altında pakete dahildir; internet bağlantısı olmadan da aynı görünür. Hepsi SIL Open Font License ile dağıtılır, lisans metinleri her fontun klasöründedir. Dışa aktarımdan önce fontların yüklenmesi beklenir.

## Proje yapısı

```
server.ts               Express sunucusu ve API uçları
server/                 Güvenlik ara katmanları ve sunucu yardımcıları
src/App.tsx             Ana stüdyo arayüzü
src/engine/             Kurgu, altyazı, yüz takibi, dışa aktarım motorları
src/components/         Paneller ve arayüz bileşenleri
src-tauri/              Masaüstü kabuğu (Rust)
scripts/                Sunucu ve yan süreç derleme betikleri
```
