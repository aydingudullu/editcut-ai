# ClipCut

ClipCut ve LingoSync'i tek stüdyoda birleştiren, yapay zekâ destekli video kurgu uygulaması: kelime bazlı transkript, kinetik altyazı, dikey kadrajlama, yüz takibi, dublaj ve MCP otomasyonu.

Uygulama üç şekilde çalışır:

- **Geliştirme:** Express sunucusu Vite'ı ara katman olarak çalıştırır (`bun run dev`).
- **Sunucu (Docker / VPS):** derlenmiş istemci `dist/` ve tek dosya `server.js`.
- **Masaüstü (Tauri 2):** aynı sunucu yerel bir Node yan süreci olarak çalışır, pencere onu açar.

## Gereksinimler

- [Bun](https://bun.sh) 1.x (bağımlılıklar `bun.lock` ile sabit)
- Node.js 22.13 veya üstü (sunucu ve masaüstü yan süreci için; kullanıcı veritabanı `node:sqlite` kullanır)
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
| `AUTH_SETUP_TOKEN` | İnternete açık sunucuda önerilir: ilk (yönetici) hesabı yalnızca bu anahtarı bilen açabilir |
| `TRUST_PROXY` | Ters vekil arkasında `true`; HTTPS ve gerçek istemci IP'si doğru görünür |
| `DATA_DIR` / `AUTH_DB_PATH` | Kullanıcı veritabanının yeri (varsayılan `./data/editcut-auth.db`) |
| `CSP_MODE` | İçerik güvenlik politikası: `report` (varsayılan, yalnızca konsol uyarısı), `enforce` veya `off` |

## Güvenlik notları

- Sunucu varsayılan olarak yalnızca bu makineden erişilebilir (`127.0.0.1`).
- `/api` uçları başka sitelerden gelen tarayıcı isteklerini reddeder; DNS rebinding'e karşı Host başlığı denetlenir.
- Ollama ve VoxCPM2 adresleri DNS çözümlendikten sonra denetlenir, yönlendirmeler izlenmez.
- Derlenmiş uygulama bir içerik güvenlik politikası (CSP) gönderir; şimdilik yalnızca rapor modunda. Masaüstü penceresi de aynı sunucuyu açtığı için politika orada da geçerlidir (`tauri.conf.json` içindeki `csp` ayarı yalnızca Tauri'nin kendi sunduğu dosyalara uygulanır). Konsolda CSP uyarısı kalmadığında `CSP_MODE=enforce` yapın.
- Sunucuyu internete açacaksanız önüne TLS'li bir ters vekil (Caddy, Nginx, Traefik) koyun, `TRUST_PROXY=true`, `AUTH_SETUP_TOKEN` ve `MCP_AUTH_TOKEN` belirleyin.

## Giriş ve hesaplar

- Stüdyo açılınca giriş / kayıt ekranı gelir. `/api` uçlarının hepsi (`/api/health` ve `/api/auth/*` dışında) oturum ister; zaman çizelgesi, MCP iş kuyruğu ve MCP geçmişi de buna dahil.
- **İlk kayıt olan hesap yönetici olur, sonra kayıt kapanır.** Yönetici, sağ üstteki hesap menüsünden kaydı yeniden açabilir ya da tek kullanımlık, 7 gün geçerli davet kodu üretebilir. Herkese açık kayıt için `AUTH_REGISTRATION=open`.
- İnternete açık sunucuda `AUTH_SETUP_TOKEN` belirleyin; yoksa sunucuyu sizden önce bulan biri ilk hesabı açıp yönetici olabilir.
- Hesaplar `node:sqlite` ile tek bir dosyada tutulur (varsayılan `./data/editcut-auth.db`; masaüstünde uygulamanın ayar klasörü, Docker'da `/app/data` birimi). Bu dosyayı yedekleyin.
- Şifreler scrypt ile özetlenir (N=2^16, r=8, p=2, rastgele tuz). Oturum çerezi HttpOnly ve SameSite=Lax'tır; istek HTTPS ile geldiğinde Secure işaretlenir. Oturumlar 30 gün geçerlidir; şifre değişince diğer cihazlardaki oturumlar kapanır.
- Hatalı girişler sınırlanır: aynı adresten 15 dakikada 10, aynı kullanıcı adına 20 deneme.
- Dış yapay zekâ ajanları MCP uçlarını (`POST /api/mcp`, `/api/mcp/prompt`, `/api/mcp/timeline/command`, `/api/mcp/timeline/batch`) eskisi gibi `MCP_AUTH_TOKEN` ile kullanır. `MCP_AUTH_TOKEN` tanımlı değilken bu uçlar yalnızca sunucu `127.0.0.1`'e bağlıysa açıktır; o zaman aynı bilgisayardaki her program onları çağırabilir.
- Yönetici şifresini unutursanız: sunucuyu durdurup veritabanı dosyasını silin; hesaplar sıfırlanır ve ilk kayıt yeniden yönetici olur.
- Yalnızca kendi bilgisayarınızda girişi kapatmak için `AUTH_DISABLED=true`. Sunucu ağa açıkken bu ayar yok sayılır.

## Masaüstü uygulamasının adı

Uygulama artık **ClipCut** adıyla kurulur (eski adı "Editroom PC"). Uygulama kimliği (`com.editroom.harfiyen.pc`) bilerek değişmedi: hesap veritabanı, `.env` ve kayıtlı projeler bu kimliğe bağlı klasörlerde durur, böylece güncellemede kaybolmaz.

- **Windows (.msi):** yükseltme kodu eski sürümle aynı tutuldu; ClipCut kurulumu eski "Editroom PC"nin yerine geçer.
- **Windows (setup.exe / NSIS):** ClipCut yeni bir klasöre kurulur ve eski "Editroom PC" listede kalır. Ayarlar > Uygulamalar'dan "Editroom PC"yi kaldırın; kaldırırken "uygulama verilerini sil" seçeneğini işaretlemeyin.
- **macOS:** "ClipCut.app" yanına gelir; eski "Editroom PC.app"i Çöp'e atabilirsiniz.
- **Linux (.deb / .rpm):** paket adı `clip-cut` olur; eski `editroom-pc` paketini kaldırın.

## Docker ile çalıştırma

```bash
cp .env.example .env
# .env içinde GEMINI_API_KEY, MCP_AUTH_TOKEN ve AUTH_SETUP_TOKEN'ı doldurun (openssl rand -hex 32)
docker compose up -d --build
```

`docker-compose.yml` portu yalnızca `127.0.0.1:3000` üzerinde açar. Dışarıya açmadan önce bir ters vekil ekleyin. Sağlık kontrolü: `GET /api/health`. Hesaplar `editcut-data` biriminde durur; yeniden derlemede silinmez.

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
