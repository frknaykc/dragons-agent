# Web Dashboard — Faz 8.5 / 8.6 sınırlı iş planı

## Context

Stack: Node.js 22+, pnpm 11, TypeScript/ESM (NodeNext), Node `http` + `fetch`/SSE, Electron Desktop ve bağımsız tarayıcıda çalışan gömülü HTML/CSS/vanilla JS. React, tarayıcı router'ı veya veritabanı katmanı yok; oturum deposu ve provider'lar mevcut güvenilir runtime host'unda kalır. Testler `node:test` ile derlenmiş `dist/` modüllerini ve sahte DOM/gerçek loopback HTTP'yi kullanır.

Surface map:
- `scripts/serve-remote.mjs` ve `package.json` içindeki `pnpm remote`: tek güvenilir host, varsayılan loopback URL ve host ortamından bearer token; aynı hostun en çok sekiz bağımsız bağlantı yuvası var.
- `src/remote/server.ts`: `127.0.0.1` ile sınırlı `/dashboard`, `/dashboard/app.js`, `/connect`, `/events`, `/command`, `/connection`, `/sessions`; exact Host/Origin, bearer, principal-owned session, sıra ve kapasite denetimleri. İlk iki dashboard varlığı sabit, halka açık giriş kabuğu; runtime verisi değil.
- `src/remote/dashboard.ts`: tek bağlantı/oturum/koşu durumlu, in-memory token kullanan gömülü arayüz; provider metaverisi, sahip olunan ID listesi, mesaj, SSE, iptal ve yalnız incelenebilir üç özel kapsamda Allow once kartı; diğerlerinde Deny.
- `src/desktop/bridge.ts` ve `src/runtime.ts`: uzak komutları doğrulayan mevcut köprü; `mcp_status` için URL/anahtar/hata ayrıntısı içermeyen ID/durum/transport/araç sayısı metaverisi zaten üretiliyor. `background` DTO'su rapor/hata metni de taşıyabildiği için doğrudan Web'e eklenmemeli.
- `src/shared-runtime.ts`, `src/remote/client.ts`, `src/remote/runtime.ts`: aynı hostta bağlantı ve aktif koşu sahibi yalıtımı, sahibine özgü onay/iptal, gözlemciye onay ID'si vermeme; yeniden bağlanma otomatik komut tekrarı yapmaz.
- `tests/integration/remote-dashboard.test.ts` sahte DOM + gerçek HTTP testlerini, `tests/runtime/remote-server.test.ts` principal/Host/Origin/SSE/oturum sahipliğini kapsar; `README.md:120` ve `ROADMAP.md:282-291` eksik görsel yönetim ve gerçek tarayıcı kabulünü açıkça işaretler.

Scope: Faz 8.5'te mevcut doğrulanmış bağlantının kimlik bilgisi içermeyen **MCP durum metaverisini** görselleştirmek, dashboard'un durum/etkinlik görünümünü gizlilik ve bağlantı yaşam döngüsü bakımından daraltmak ve bunları deterministic sahte DOM + gerçek loopback HTTP regresyonlarıyla doğrulamak. Mevcut sahipli oturum keşfi ve provider listesi korunur; genel yerel session/profil, skill/memory/cron içeriği, provider login ve araç argümanları eklenmez. Faz 8.6 açısından bu sunucu tek host URL'sine bağlıdır: sekiz bağlantı **birden çok instance değildir**; farklı instance'lar için güvenilir kayıt/kimlik/izin delegasyonu bulunmaz, sabit `connect-src 'self'`, origin ve host sınırları diğer uçlara tarayıcı geçişine izin vermez. Dolayısıyla çoklu-instance kayıt/başlatma/uzaktan kontrol bu iş planında **ertelenir**; 8.6 tamamlandı olarak işaretlenmez. Public bind/CORS genişletmesi, kimlik bilgilerinin URL/storage'ye yazılması, transcript/araç argümanı taşınması, OS eylemi, kişisel tarayıcı kurulumu/testi, ücretli provider veya mikrofon çağrısı yok. Var olan kirli çalışma ağacına dokunmadan yalnız aşağıdaki dar kapsam uygulanmalı; mimari roller bu dosyanın kendi bölümlerini doldurur.

## Work items

- **W1** — MCP durumunun var olan kimlik doğrulamalı uzak komut sözleşmesini açıkça sınırlandır ve test et `[api][backend]` `[ ]`
  Rationale: `src/desktop/bridge.ts:335-337` güvenli `mcp_status` DTO'sunu üretir, ancak `src/remote/dashboard.ts` bunu çağırmaz ve `docs/advanced-usage.md:357` uzak komut listesinde adı yoktur; `src/remote/server.ts:262-278` doğrulamayı köprüye devreder. Yeni unauthenticated endpoint açmadan `/command` için `mcp_status` READ sözleşmesini, 100 öğelik ID/state/transport/toolCount sınırını, bearer + connection + Origin/Host ve sekans retlerini netleştir; gerekliyse uzaktan erişilebilir komutları dokümante edilen güvenli küme ile tutarlı kıl, mevcut CLI/Desktop uzaktan akışı kırma. Gerçek HTTP regresyonu yabancı principal/bağlantı ve origin reddini, ekstra parametre/alan reddini ve hassas alanların DTO'da yokluğunu kanıtlamalı.

- **W2** — Bağlantı kapsamlı, salt okunur MCP görünümünü ekle `[frontend][ui]` `[ ]`
  Rationale: Dashboard'da `src/remote/dashboard.ts:7-10,193-205` yalnız provider ve oturum bölümleri var; Desktop'ın salt okunur MCP görünümü Web'e bağlı değil (`ROADMAP.md:275-285`). W1 sözleşmesinden yalnız doğrulanmış ve sınırlandırılmış ID/durum/transport/araç sayısını `textContent` ile göster, kullanıcı isteğiyle yenile; URL, kimlik doğrulama ayrıntısı, hata, tool listesi ve key alanları gösterme. Geç gelen önceki bağlantı yanıtlarını yut, disconnect'te veriyi sil; boş/yükleniyor/hata durumları ve klavye/ekran okuyucu etiketleri sun. Sahte DOM ve gerçek loopback testlerinde HTML benzeri metnin inertliği, üst sınır ve disconnect yarışını doğrula.

- **W3** — Mevcut oturum/koşu durumunun görünür gizlilik ve toparlanma yolunu düzelt `[frontend][ui]` `[ ]`
  Rationale: `src/remote/dashboard.ts:234-254` status'u ham `JSON.stringify` ile yazar ve gönderilen taslak içeriğini etkinliğe tekrar basar; `action()` tüm API hatalarında bağlantıyı sıfırlar (`74-80`), bu da reddedilen güvenli salt-okunur yenileme ile sonucu belirsiz mutasyon kaybını kullanıcı için ayırt etmez. Durum ekranını yalnız önceden belirlenmiş mevcut güvenli DTO alanlarına ve bağlı oturuma indir; oturum yolu/diagnostic veya yeni transcript dökümü ekleme, gönderilen metni etkinlik günlüğünde ikinci kez tutma. Salt-okunur hata ile sonucu belirsiz `send`/`approve`/`cancel` yanıtını açıkça ayırırken otomatik replay yapma; akış kopması, aktif başka bağlantının koşusunu gözlemleme, eski yanıt ve oturum değişiminde mevcut fail-closed güvenliğini koru. Yalnız deterministic sahte DOM/loopback testleriyle erişilebilir durum duyurusu, stale yanıt, no-retry ve temizleme davranışını doğrula; gerçek kişisel tarayıcı kabulünü yapılmış sayma.

## API contracts

## Backend

## Frontend

## UI/UX

## Review
