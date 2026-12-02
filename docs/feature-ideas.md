# Feature Ideas — Dragons Agent
_Generated 2026-11-02 · her öneri ek ücretli servis gerektirmeyen uygulama kapsamındadır_

## Project snapshot
- **What it is:** Yerel çalışma alanında çalışan, araç yetkilendirmesini runtime'da tutan terminal ve Electron kodlama ajanı.
- **Stack:** TypeScript/Node, React 19, Electron, mevcut sandboxed IPC ve yerel session/config depoları.
- **Current features:** Session/proje organizasyonu, profil/model seçimi, inline tool activity, dosya/context işlemleri, salt okunur Git Review, Library ve Settings sunumu. Bunları yeniden eklemeyi önermiyoruz.
- **Key gaps / opportunities:** Güvenilir günlük macOS kullanımının uçtan uca kabulü; kalıcı Desktop tercihleri; bot tanımının gerçek çalışma politikası; Review ekranından kontrollü Git işlemleri. Bu değerlendirme kaynak incelemesidir, yeni canlı kabul testi değildir. ROADMAP'teki eski toplu test hataları bugün tekrar üretilmiş sayılmaz.

## Shortlist (prioritized)
| # | Feature | Value | Effort | Free path (headline) |
|---|---------|-------|--------|----------------------|
| 1 | Açılış ve hata durumlarını tamamlamak | Çok yüksek | M | Mevcut Electron/Node launcher ve host |
| 2 | Gerçek ve kalıcı Desktop ayarları | Yüksek | M | Mevcut config + doğrulanmış host IPC |
| 3 | Bot başına gerçek runtime yapılandırması | Yüksek | L | Mevcut bot-service/runtime/agent sınırları |
| 4 | Onaylı Git çalışma akışı | Yüksek | L | Yerel Git CLI + ayrı yetkilendirilmiş mutation yolu |

## 1. Açılış ve hata durumlarını tamamlamak
**Pitch:** Kullanıcı uygulamayı açtığında pencereyi, doğru workspace'i ve çalışabilir bağlantıyı görsün; hata olduğunda nedeni anlasın.
**Why it matters:** Son başlatmada launcher sürecini doğrulayabildik, fakat GUI erişim aracı hatası nedeniyle pencere görünürlüğünü doğrulayamadık. Bu, uygulamanın açılmadığının kanıtı değildir; günlük kullanım kabulünde ayrı bir boşluktur.
**How it fits:** `scripts/launch-desktop.mjs`, `src/cli.ts`, `desktop/main.mjs` ve `src/desktop/host.ts`. `dragons` girişinin beklenen Desktop davranışı ile CLI/non-TTY sözleşmesi birlikte netleştirilmeli.
**Free implementation:**
- [Electron](https://www.electronjs.org/docs/latest/why-electron): MIT, yerel pencere ve uygulama yaşam döngüsü; servis kotası yok.
- [Node.js](https://raw.githubusercontent.com/nodejs/node/main/LICENSE): ücretsiz kullanım; lisans/bildirim yükümlülükleri korunur.
- **Integration approach:** Başlatma başarısını süreç oluşturulmasından ayır; pencere hazır/host hazır durumlarını açıklaştır. Hatalarda sınırlı ve secrets içermeyen tanılama sun. Var olan tek-instance/cleanup davranışlarını önce inceleyip koru.
**Effort & phasing:** M — önce aç/kapat/yeniden aç kabulü, sonra izinli workspace içinde gerçek dosya preview, context, diff, onay/ret ve iptal akışları.
**Risks / caveats:** Kişisel profil veya cihaz izni kendiliğinden genişlemez. İmzalama/notarizasyon ve public dağıtım ayrı kapıdır; bu ücretsiz yerel geliştirme kapsamı Apple dağıtım üyeliğinin ücretsiz olduğu iddiası değildir.

## 2. Gerçek ve kalıcı Desktop ayarları
**Pitch:** Kullanıcı görünüm ve desteklenen model tercihlerini her açılışta tekrar yapmak zorunda kalmasın.
**Why it matters:** `desktop/src/Settings.tsx` mevcut pencere tercihlerini değiştiriyor; birçok kategori açıkça unavailable ve profil varsayılanı kaydetmiyor. Öncelik yeni kategori eklemek değil, seçilmiş birkaç ayarı tamamlamak.
**How it fits:** `desktop/src/Settings.tsx`, `desktop/src/presentation.ts`, `src/config.ts` ve `src/desktop/host.ts`.
**Free implementation:**
- Mevcut [Node.js](https://raw.githubusercontent.com/nodejs/node/main/LICENSE) dosya/config altyapısı ve [Electron](https://www.electronjs.org/docs/latest/why-electron) IPC. Yeni bulut, paket veya hesap gerekmez.
- **Integration approach:** Görünüm tercihleri ile runtime ayarlarını ayrı tut. Kaydet/iptal, doğrulama ve yeniden açılışta geri yükleme; profil varsayılanı ile session override önceliğini açık göster.
**Effort & phasing:** M — önce panel genişlikleri ve görünüm; sonra desteklenen model/reasoning varsayılanları.
**Risks / caveats:** Renderer doğrudan config/credential yazmaz. Mevcut profil kapsamı, atomik kayıt ve stale-write kontrolleri korunur. Model sağlayıcısı ücretleri bu özelliğin maliyetsiz altyapı kapsamına dahil değildir.

## 3. Bot başına gerçek runtime yapılandırması
**Pitch:** Coding ve Research botları yalnız isimleriyle değil, uygulanan talimat ve araç politikalarıyla farklılaşsın.
**Why it matters:** `DesktopBot` model/provider/instructions/skills içeriyor; bot başına system prompt, thinking override ve kalıcı araç/izin politikası açık kapsam. Mevcut instructions davranışı gerçek system prompt olarak sunulmamalı.
**How it fits:** `src/desktop/bot-service.ts`, `src/runtime.ts`, `src/agent.ts` ve mevcut bot editörü. Yeni yürütme motoru kurulmaz.
**Free implementation:**
- Mevcut TypeScript/Node runtime ve [Node.js](https://raw.githubusercontent.com/nodejs/node/main/LICENSE) depolama altyapısı; yeni ücretli servis gerekmez.
- **Integration approach:** Sürüm kontrollü bot şeması, eski kayıt uyumluluğu, session oluşturulurken doğrulanmış yapılandırma snapshot'ı, kullanıcıya etkin ayarların gösterilmesi. Araç politikası `runAgent()` yetkilendirmesini gevşetmeden uygulanır.
**Effort & phasing:** L — önce instructions/system prompt ayrımı ve reasoning; sonra kalıcı araç kısıtlamaları ve resume/izolasyon regresyonları.
**Risks / caveats:** Sağlayıcı yetenekleri farklıdır; desteklenmeyen ayar açıkça reddedilmeli. Bot ayarları başka session'a sızmamalı. Model çağrıları sağlayıcının mevcut ücretlendirmesine tabidir.

## 4. Onaylı Git çalışma akışı
**Pitch:** Kullanıcı değişikliği inceleyip seçtiği dosyaları stage/commit edebilsin; geri alma ayrı ve açık bir işlem olsun.
**Why it matters:** `desktop/src/InspectorPanels.tsx` Review görünümü salt okunur, Commit/Discard pasif. Görünür kontrolün gerçek davranışını tamamlamak yeni dekoratif ekran eklemekten daha değerlidir.
**How it fits:** Mevcut `src/desktop/git-review.ts` ve `src/read-only-git.ts` okuma sınırları korunur. Yazma işlemleri için ayrıca tasarlanmış host/runtime yetkilendirme yolu gerekir; salt okunur yardımcı mutasyon amacıyla genişletilmez.
**Free implementation:**
- [Git CLI](https://git-scm.com/about/free-and-open-source): ücretsiz, GPLv2; yerel Git kullanımı için hosting aboneliği gerekmez. Git'i paketlemek/değiştirerek dağıtmak lisans değerlendirmesi gerektirir.
- Mevcut [Node.js](https://raw.githubusercontent.com/nodejs/node/main/LICENSE) süreç çalıştırma altyapısı.
- **Integration approach:** Önce dosya bazlı stage/unstage ve değişiklikleri gösteren commit onayı; sonra ayrı geri alma tasarımı. İncelenen sürüm değişmişse tekrar inceleme iste. Git hooks ve dış helper çalıştırma riskini EXECUTE yetkisiyle ele al.
**Effort & phasing:** L — ilk sürüm dosya bazlı seçim; hunk seçimi, push ve kapsamlı geri alma sonradan.
**Risks / caveats:** Önceden var olan kullanıcı değişiklikleri ajanın değişiklikleriyle karıştırılmamalı. Kör reset/clean veya sessiz discard yok. Bu rapor commit/push uygulama ya da yürütme yetkisi vermez.

## Önerilen karar
Önce macOS günlük kullanım kabulü ve kalıcı ayarlar; ardından bot-runtime. Git yazma akışını ayrı bir kapsam olarak ele al. Şimdilik yeni dashboard, yeni frontend stack veya daha fazla görünüm kategorisi ekleme. Bu belge öneridir; ROADMAP kabul durumlarını değiştirmez ve hiçbir özelliğin uygulandığını iddia etmez.
