# Dragons Agent · teknoloji, arayüz ve dosya haritası

**1 Aralık 2026 · Standardizasyon öncesindeki kaynak envanteri.** Bu dosyadaki sayımlar ve dosya listeleri ilk inceleme anına aittir. Güncel bileşenler, kaldırılan kaynaklar ve doğrulamalar [son UI denetiminde](dragons-web-dev/2026-12-01-desktop-ui-standardizasyonu.md) yer alır.

Projenin kalbi Node.js üzerinde çalışan TypeScript ajanıdır. Terminal ve Electron masaüstü uygulaması aynı çalışma zamanına bağlanır. Masaüstünün görsel kaynakları ağırlıkla `desktop/src/` içindedir. `src/desktop/` ise React ekranlarının çağırdığı güvenilir servisleri barındırır.

İki ana dizinde **427 dosya** bulunuyor. `desktop/` altında 196, `src/` altında 231 dosya var. Bu sayıya iki Finder üstverisi ve `desktop/ui/` içindeki üç derleme çıktısı dahildir. Aşağıdaki envanterde her dosya kendi satırında bağlantılıdır. Kök dosyaları, testler, belgeler, betikler ve diğer proje kaynakları [destek dosyaları ekinde](proje-haritasi-ek.md) yer alır. İnceleme kaynağı diskteki içeriktir ve Git’e henüz eklenmemiş dosyaları da kapsar. Uygulama çalıştırılmadı. Ölçüler, hareket süreleri ve varsayılanlar kaynak kodundaki değerlerdir.

[Teknoloji yığını](#teknoloji-yığını) · [Global CSS ve fontlar](#global-css-tema-ve-tipografi) · [Hareket, ikonlar ve grafikler](#hareket-ikonlar-ve-grafikler) · [27 CSS dosyası](#react-stil-dosyalarının-tamamı) · [Desktop dosyaları](#desktop-dosyaları) · [Runtime dosyaları](#runtime-dosyaları)

## Teknoloji yığını

| Katman | Kullanılan teknoloji ve projedeki görevi |
|---|---|
| Çalışma zamanı | Node.js sürüm sözleşmesi README'de tanımlıdır (22.x alt sınırı 22.22.2); TypeScript 5.9.3, ESM, NodeNext ve ES2022 hedefi. pnpm 11.17.0 ile yönetiliyor. `src/cli.ts` komut satırını, `src/runtime.ts` programatik oturumları, `src/agent.ts` model ile araçlar arasındaki sıralı yürütmeyi yönetir. |
| Masaüstü | Electron 44.2.0 pencere, ana süreç, sandbox ve IPC sağlar. Arayüz React/React DOM 19.3.1 ile yazılmış, Vite 8.3.5 ve React eklentisiyle yerel dosyalara derleniyor. electron-builder 26.15.3 platform paketlerini hazırlar. |
| Bileşenler | Radix UI diyalog, menü, anahtar, araç ipucu gibi davranışları sağlar. Proje, shadcn/ui kaynaklarından uyarlanmış 19 temel TSX bileşenini kendi deposunda tutar. Altı uygulamaya özgü AI Elements dosyası bunlarla sohbet, onay, plan ve işlem satırlarını oluşturur. |
| Sohbet ve durum | assistant-ui, `useExternalStoreRuntime` ile mevcut konuşma verisini React’e bağlar. Nanostores ve React bağlayıcısı mesajların ekrandaki görünümünü, açık paneli, tercih taslaklarını ve benzeri geçici durumu tutar. Kalıcı oturum ayrı bir runtime sorumluluğudur. |
| Yönlendirme ve komut menüsü | React Router 8 `HashRouter` aynı Electron belgesinde gezinir. Ayarlar açıkken çalışma alanı bağlı kalır. `cmdk` ve Radix Dialog, ⌘/Ctrl+K komut paletinde panel aramayı sağlar. |
| Veri okuma | TanStack React Query 5 girişte bir sağlayıcı kurar. Yeniden deneme kapalı, tazelik süresi 30 saniye, önbellek toplama süresi 60 saniyedir. Desktop kaynaklarında bu istemciyi kullanan bir sorgu çağrısı bulunmadı. Ekranlar hosttan doğrudan veya özel kancalarla veri okuyor. Statistics sayfalama ve eski yanıtların elenmesini kendi yönetiyor. |
| Görsel sunum | Tailwind CSS 4.3.3 ve Vite eklentisi, yerel düz CSS, Lucide React SVG ikonları, Motion for React, Recharts 3, elde yazılmış SVG ve Canvas 2D birlikte kullanılır. |
| Model ve araç entegrasyonu | OpenAI SDK ve sağlayıcıya özgü protokol adaptörleri, MCP istemcisi, işletim sisteminin kimlik deposu için N-API keyring, PDF.js, canvas, XML/ZIP okuyucuları ve terminalde metin genişliği için string-width bulunur. |
| Diğer diller ve hedefler | Electron ana süreç/yardımcılarında JavaScript ESM ve preload için CommonJS, Chrome uzantılarında Manifest V3, macOS yardımcılarında Objective-C ve plist, Windows checkpoint eklentisinde C++, Chromium izolasyonunda Docker, derleme ve kabul araçlarında shell, Python ve PowerShell var. |
| Test altyapısı | Runtime ve CLI için node:test ile assert/strict, frontend bileşenleri için Vitest ve jsdom, Electron etkileşimleri için Playwright kullanılır. Test dosyalarının görevleri ekte listelenir. |

Paket manifestinde Tabler Icons, CodeMirror, xterm.js, dnd-kit, react-arborist, TanStack Virtual, Shiki, Mermaid ve KaTeX da kayıtlı. İncelenen Desktop uygulama kaynaklarında bunların doğrudan içe aktarımı bulunmadı. Örneğin terminal paneli yakalanan EXECUTE çıktısını gösterir. Sohbet kod blokları yerel sözcük renklendiricisini kullanır. [Paket manifesti](../package.json) · [Sabitlenen sürümler](../pnpm-lock.yaml) · [Terminal paneli](../desktop/src/LayoutTerminal.tsx) · [Bileşenlerin kaynak kaydı](../desktop/src/components/ui/PROVENANCE.md)

## Bileşenler nasıl bağlanıyor?

```text
desktop/main.mjs                    Electron penceresi ve güvenilir IPC
    ├── desktop/ui/index.html       Vite çıktısı, React ekranının giriş belgesi
    │   └── desktop/src/main.tsx    Kaynak giriş, React kökü ve HashRouter
    │       └── DesktopEntry        Host yanıtına göre Home veya çalışma alanı
    │           └── App → Workspace → Chat, kenar panelleri, mesaj yazma alanı
    │                     └── desktop/renderer.js  Gönder, iptal, onay ve olaylar
    └── desktop/preload.cjs         Penceredeki request / events çağrıları
        └── src/desktop/bridge.ts → host.ts ve Desktop servisleri
            └── src/runtime.ts → src/agent.ts → onay ve sıralı araç yürütme
```

React bir ekranın iskeletini ve düğmelerini çizebilirken tıklama davranışının sahibi `desktop/renderer.js` olabilir. Örneğin `PromptInput`, `#composer`, `#prompt` ve gönderme düğmesini oluşturur. `Workspace` denetleyiciyi bir kez yükler. Denetleyici gönderme, iptal ve onay için dinleyicileri bağlar. Aynı denetimi değiştiren kişinin hem TSX hem JS tarafına bakması gerekir. [Mesaj yazma bileşeni](../desktop/src/components/ai-elements/composer.tsx) · [Çalışma alanı](../desktop/src/Workspace.tsx) · [DOM denetleyicisi](../desktop/renderer.js)

| Arayüz alanı | Ana bileşen ve görsel sorumluluk |
|---|---|
| İlk açılış | `DesktopEntry.tsx` proje açma, yükleme ve yeniden deneme ekranlarını seçer. `desktop-home.css` bu giriş sayfasını düzenler. |
| Uygulama kabuğu | `App.tsx`, `WindowTitlebar.tsx`, `NavigationRail.tsx`, `Shell.tsx` ve `Workspace.tsx` başlık çubuğu, gezinti şeridi, oturum listesi, orta içerik ve isteğe bağlı sağ paneli bir araya getirir. |
| Sohbet | `Chat.tsx` mesaj ve işlem akışını birleştirir. `ConversationActivity.tsx` metin, kod, araç çıktısı ve değişiklik görünümünü sunar. `ConversationChrome.tsx` boş sohbet durumunu ve yazma alanının çevresindeki eylemleri taşır. |
| Alt düzey parçalar | `components/ui/` içindeki Button, Bubble, InputGroup, MessageScroller, CodeBlock, Trace ve diğer parçalar DOM yapısı, veri öznitelikleri ve Radix davranışlarını taşır. `components/ai-elements/` bunları uygulamaya özgü parçalara dönüştürür. |
| Yönetim ekranları | Settings, Providers, Bots, Tools, Plugins, Skills, Schedules, Library ve Statistics ayrı bileşenlerdir. Ekranların stil dosyaları aşağıdaki CSS tablosunda, her ekranın veri ve davranış sorumluluğu dosya envanterindedir. |

## Global CSS, tema ve tipografi

**Ana çalışma alanının stil girişi `desktop/src/main.tsx` dosyasıdır.** Burada `desktop/src/style.css` ve ardından `shell-surfaces.css` içe aktarılır. Ekran bileşenleri kendi CSS dosyalarını da yükler. Vite, hepsini `desktop/ui/style.css` çıktısında birleştirir. 27 kaynak stil dosyası düz CSS olarak aynı belgeye uygulanır. Bileşenlerde adlandırılmış sınıflar, yerel Tailwind yardımcı sınıfları, Radix’in durum öznitelikleri ve shadcn/ui parçalarının `data-slot` öznitelikleri kullanılır. Etkili görünümde seçicinin özgüllüğü, kaynak sırası, `data-*` durumu ve kök değişkenleri birlikte rol oynar. [React girişi](../desktop/src/main.tsx) · [Vite yapılandırması](../desktop/vite.config.ts)

| Konu | Kaynaktaki karşılığı |
|---|---|
| Tailwind ve genel kurallar | `@import "tailwindcss" source(none)`, `@source "./"` ve `@theme` temel renkleri tanımlar. Aynı dosyada box-sizing, tam pencere yüksekliği, form elemanları, odak çizgisi, başlıklar, monospace bloklar, Grid/Flex yerleşimleri ve pencere boyutuna göre kurallar var. |
| Varsayılan tema | **Dragon / dark**. Zemin `#111111`, yüzey `#1b1b1b`, yükseltilmiş yüzey `#242424`, ana metin `#e8e8e8`, ikincil metin `#a3a3a3`, vurgu `#FF2800`. Açık Dragon paletinin zemini `#f7f7f7`, vurgusu `#b22109`. Tema uygulandığında sınır rengi metin ve zeminden türetilir. |
| Tema seçimi | Dragon, Dragons Blue, Nous, GitHub, Catppuccin, Everforest, Solarized, Classic, Midnight, Ember, Mono, Slate ve Cyberpunk. Her birinin açık/koyu paleti var. Mod açık, koyu veya sistem olabilir. |
| Temanın uygulanması | `src/desktop-appearance.ts` varsayılanları ve kabul edilen değerleri, `desktop/src/appearance.ts` renk paletlerini tanımlar. `AppearanceEffects.tsx` seçimleri `document.documentElement` üzerindeki CSS değişkenleri ve `data-appearance-theme` gibi özniteliklere uygular. `appearance.css` bunları bileşen yüzeylerine dağıtır. |
| Arayüz fontu | Kök boyutu **12 px**, varsayılan sıra `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`. Genel h1 ve h2 boyutları sırasıyla 16 ve 14 px. Ekranlar kendi başlık ölçülerini de tanımlar. |
| Sohbet ve kod | Sohbet gövdesi ile istem alanında %100 sohbet ölçeği **14 px** üretir. Kod, tuş adları ve terminal çıktısında sıra `ui-monospace, SFMono-Regular, Menlo, monospace`. Kod bloklarında yazı yönü soldan sağadır. |
| Font özelleştirmesi | Sohbet ve terminal için yerel font ailesi yazılabilir ve önizlenebilir. Arayüz ve sohbet ölçeği ayrı ayrı %90, 100, 110, 125, 150, 175 adımlarını destekler. `desktop/` ve `src/` içinde gömülü font dosyası veya `@font-face` tanımı bulunmadı. |
| Kılavuz ile uygulama | `desktop/design.md` hedef olarak Geist Sans/Mono, amber etkileşim vurgusu ve köşeli paneller tarif eder. Güncel Dragon paleti kırmızıdır. Kabuk CSS’i ikincil kenar panellerine 13 px ve seçili gezinti düğmesine 9 px yarıçap verir. |
| Bileşen örnekleri | Başlık 44 px, gezinti şeridi 52 px, şerit düğmeleri 36 × 36 px ve ikonları 18 px. İkincil navigasyon varsayılan 240 px. Kullanıcı mesajı sağa yaslı ve 9 px köşeli, asistan satırı saydam. Mesaj yazma alanı 10 px köşeli, Gönder/İptal düğmeleri 34 × 34 px ve dairesel. |
| Klavye ve dar alan | Global `:focus-visible` kuralı 2 px vurgu çizgisi kullanır. Genel kabuk pencere genişliği ve yüksekliğine göre panel düzenini değiştirir. Appearance ve Statistics görünümleri bazı yerleşim kararlarını kendi kapsayıcı genişliğine göre verir. |

Örneğin `settings.css` içinde `--settings-gold: #edbd62` bulunur. Etkin tema varken `appearance.css` bu değeri `--color-signal` ile eşler. Bir düğmenin ekrandaki rengini bulmak için özellik CSS’i ile tema katmanını birlikte okumak gerekir. [Ayarlar stili](../desktop/src/settings.css) · [Tema uyarlamaları](../desktop/src/appearance.css) · [Kabuk yüzeyleri](../desktop/src/shell-surfaces.css)

## Hareket, ikonlar ve grafikler

| Teknik | Ekrandaki davranış |
|---|---|
| Motion for React | Ayarlar rotası açılırken opaklık 120 ms’de sıfırdan bire geçer. Uygulama `MotionConfig reducedMotion="user"` kullanır. |
| Global CSS hareketleri | `working-pulse` (1,6 sn) çalışan ajan göstergesinin, `management-pulse` (1,5 sn) yükleme yer tutucusunun opaklığını değiştirir. `stat-measure-in` (180 ms) ölçülmüş istatistikleri görünür kılar. |
| Etkileşim geçişleri | Düğmelerde arka plan ve kenarlık için son genel kural 160 ms’dir. Ayar anahtarının düğmesi ve açılır bölüm oku 120 ms’lik dönüşüm kullanır. Genel CSS, sistem azaltılmış hareket istediğinde CSS geçişlerini ve animasyonları kapatır. |
| İsteğe bağlı süslemeler | `vibe-rise` (2 sn) tepki kalbini yükseltir. `pet-roam` (22 sn), `pet-work` (0,65 sn) ve `pet-celebrate` (0,7 sn, üç tekrar) SVG maskotun durumunu gösterir. Masaüstü maskotu ve kalp tepkileri varsayılan olarak kapalıdır. |
| Piksel arka planı | Workspace ve Settings içindeki Canvas 2D yüzeyidir. `dragon-flight.ts` silueti hesaplar, `pixel-background.ts` pikselleri ve işaretçi dalgalarını çizer. Animated kipinde yaklaşık 30, Reduced kipinde yaklaşık 15 kare/sn hedeflenir. Static sabit kare çizer. Sistem tercihini otomatik izleyen kip System’dır, varsayılan kip Animated’dır. Ayrı Chat Backdrop seçeneği sohbette silik bir işareti yönetir. |
| İkon ve marka | Çalışan React ekranlarında Lucide React çizgi ikonları kullanılır. Örnekler Home, Settings, Paperclip, ArrowUp ve Square. Genel SVG çizgi kalınlığı 1,65’tir ve bileşenler bunu değiştirebilir. `rail-icon.png` gezinti ve sohbet işaretidir. `icon.icns`, `icon.ico` ve `icon.png` uygulama paketlerini temsil eder. Maskot çizimleri kaynakta yerel SVG olarak tanımlanır. |
| İstatistik grafikleri | `ComparisonBars.tsx` zaman aralıklarındaki kayıtlı çalıştırmaları yatay Recharts çubuklarıyla karşılaştırır. `CalendarHeatmap.tsx` klavyeyle gezilebilen SVG takvimidir. `TokenCharts.tsx` günlük token serilerini SVG olarak çizer, `Indicators.tsx` parçalı çubukları ve bağlam kadranını üretir. |
| Grafik verisinin anlamı | Statistics ekranı aktif profil ve örnek veri durumunu etiketler. Bazı günlük token/proje serileri ve dönem karşılaştırmaları `demo` alanıyla beslenir. Gerçek ölçüm bulunmadığında bileşen eksik veri durumunu gösterir. |

Hareket tarifleri ve grafik çizimleri doğrudan bu kaynaklardan izlenebilir. [Ayarlar geçişi](../desktop/src/App.tsx) · [Piksel çizimi](../desktop/src/pixel-background.ts) · [Maskot ve tepki stilleri](../desktop/src/appearance.css) · [İstatistik panelleri](../desktop/src/statistics/Dashboard.tsx)

Depodaki önceki ekran kayıtlarında koyu sohbet ve açık tema ayarları görülebilir. Bunlar belgelerde saklanan görüntülerdir. [Koyu sohbet ekranı](dragons-web-dev/evidence/dragon-flight/chat-dark.png) · [Açık tema ayarları](dragons-web-dev/evidence/dragon-flight/settings-light.png)

## Ana React penceresi dışındaki görsel yüzeyler

| Yüzey | Çizim ve stil kaynağı |
|---|---|
| API anahtarı penceresi | `desktop/secret.html` kökteki `desktop/style.css` dosyasını yükler. Açık renkli yüzey `#f7f6f3`, koyu metin `#2f3437`, gövde fontu `-apple-system, Helvetica Neue, sans-serif`. Bu penceredeki başlık **22 px Georgia**, ikinci tercihi serif. |
| Chrome paylaşım popup’ı | `desktop/chrome-session-extension/popup.css` sistemin açık/koyu renklerini, 14 px system-ui ve mavi birincil düğmeyi tanımlar. Kişisel tarayıcıdaki diğer küçük HTML popup’ları kendi DOM ve tarayıcı stilleriyle gelir. |
| Terminal | `src/terminal/banner.ts` Unicode başlığı, `renderer.ts` ANSI renklerini ve 120 ms aralıklı Braille etkinlik göstergesini üretir. `src/tui/screen.ts` karakter hücresi genişliğiyle yerleşim hesaplar. `src/tui/terminal.ts` değişen satırları terminale çizer. Yazı tipini kullanıcının terminal uygulaması seçer. |
| Uzak çalışma zamanı sayfası | `src/remote/dashboard.ts` yerel uzak-sunucu uç noktasının HTML, gömülü CSS ve düz JavaScript’ini içerir. `/dashboard` yüzeyinde 15 px/1,5 system-ui, `#10151b` zemin ve `#e7edf3` metin kullanılır. 750 px ve altında düzen tek sütuna iner. |

## Kök dizinden başlarken

| Dizin | İçerik |
|---|---|
| `desktop/` | Electron girişleri, React sunumu, tarayıcı eklentileri, yerel yardımcılar, uygulama ikonları ve Vite çıktıları. |
| `src/` | Çalışma zamanı, araçlar, sağlayıcılar, CLI/TUI, Desktop host servisleri, uzak bağlantı ve oturum yönetimi. |
| `tests/` | Runtime, CLI, Desktop, frontend, entegrasyon, kabul ve test yardımcıları. |
| `scripts/` | Derleme, paketleme, test keşfi ve belirli ortamlar için doğrulama araçları. |
| `catalog/` | Uygulamayla gelen sürümlü örnek eklenti ve beceri tanımları. |
| `docs/` | Kullanım/kabul belgeleri, iş planları ve görsel kanıtlar. |
| `extensions/` | VS Code’da seçili metni Desktop incelemesine aktarılabilir yerel belgeye dönüştüren eklenti. |
| `native/` | Windows checkpoint erişimi için Node yerel eklentisi ve derleme tanımı. |
| `experiments/`, `spikes/` | İlkinde macOS yerel süreç ve kimlik araştırmaları var. İkincisinde bu kopyada yalnız Finder üstverisi var. |
| `.github/` | CI, paket doğrulama, kararlılık iş akışları ve issue/PR şablonları. |
| `dist/`, `.test-build/`, `desktop-artifacts/`, `test-results/` | Sırasıyla derlenmiş çalışma zamanı, derlenmiş testler, paketleme çıktıları ve önceki test çıktıları. |
| `node_modules/`, `.git/`, `.hermes/` | Yüklü üçüncü taraf bağımlılıkları, Git’in dahili kayıtları ve yerel ajan durumu. Bu üç dizinin özel/veri içerikleri ve üretilmiş çıktı ağaçları proje kaynağı envanterine dahil edilmedi. |

Kökteki `package.json`, kilit dosyası, TypeScript/paketleyici ayarları ve proje belgeleri de ekte tek tek açıklanmıştır. [Kök ve destek dosyaları](proje-haritasi-ek.md)

## React stil dosyalarının tamamı

İkinci sütun CSS dosyasını doğrudan içe aktaran kaynakları gösterir. Bir bileşenin görünümü üçüncü sütunda anlatılan dosyayla birlikte global kurallardan ve seçili temadan da etkilenebilir.

| CSS dosyası | Yükleyen kaynak | Etkilediği öğeler |
|---|---|---|
| [appearance.css](../desktop/src/appearance.css) | [AppearanceEffects.tsx](../desktop/src/AppearanceEffects.tsx) | Görünüm ayarları, tema ve font önizlemeleri, mesaj saydamlığı, maskot ve tepki kalpleri için kuralları içerir. Vibe-rise ve pet animasyonlarını, hareket azaltma tercihine özel kuralları tanımlar. |
| [bot-editor.css](../desktop/src/bot-editor.css) | [bot-editor.tsx](../desktop/src/bot-editor.tsx) | Bot sihirbazının adım şeridini, avatar seçimlerini, ayrıntı sekmelerini, talimat alanını ve eylem düğmelerini biçimlendirir. |
| [composer-attachments.css](../desktop/src/composer-attachments.css) | [ComposerAttachmentDialog.tsx](../desktop/src/ComposerAttachmentDialog.tsx) | Ek seçme penceresinde klasör yolu, kaydırılabilir dosya satırları, alt düğmeler ve içe aktarılan seçili metnin önizleme alanını düzenler. |
| [conversation-activity.css](../desktop/src/conversation-activity.css) | [ConversationActivity.tsx](../desktop/src/ConversationActivity.tsx) | Zengin mesaj, kod renklendirme, kopyalama, araç izleri, işlem çıktıları, eklenen/silinen satırlar ve tam pencere terminal görünümüne özgü stilleri tanımlar. |
| [desktop-home.css](../desktop/src/desktop-home.css) | [DesktopEntry.tsx](../desktop/src/DesktopEntry.tsx) | Proje açılış sayfasının konumunu, genişliğe göre ölçeklenen başlığı, proje seçme düğmesini, yüklenme ve hata metinlerini düzenler. |
| [imported-history.css](../desktop/src/imported-history.css) | [ImportedHistory.tsx](../desktop/src/ImportedHistory.tsx) | İçe aktarılan geçmişin açılır bölümü, kaynak üstverileri ve sohbet bağlam ayrıntılarının aralık ve taşma kurallarını tanımlar. |
| [knowledge.css](../desktop/src/knowledge.css) | [KnowledgePanels.tsx](../desktop/src/KnowledgePanels.tsx) | Bellek ve beceri listesiyle ayrıntı/düzenleme alanını iki sütuna yerleştirir. Dar pencerede düzeni tek sütuna indirir. |
| [layout.css](../desktop/src/layout.css) | [LayoutEditor.tsx](../desktop/src/LayoutEditor.tsx) | Yerleşim düzenleyicisinin örtüsünü, şablon önizlemelerini ve panel kutularını çizer. Özel çalışma alanı ızgarasına hesaplanan koordinatları uygular ve dar pencereye uyarlar. |
| [library.css](../desktop/src/library.css) | [Library.tsx](../desktop/src/Library.tsx) | Kütüphanenin kategori kenar çubuğunu, liste/kart düzenlerini, türe göre dosya ikon renklerini, önizlemeyi ve dar ekran davranışını belirler. |
| [management.css](../desktop/src/management.css) | [Bots.tsx](../desktop/src/Bots.tsx) | Bot kartları, yükleme iskeletleri, oturum filtreleri, bağlam menüsü, mesaj ekleri ve bildirimler için paylaşılan stilleri toplar. Yükleme iskeleti management-pulse kullanır. |
| [navigation-rail.css](../desktop/src/navigation-rail.css) | [NavigationRail.tsx](../desktop/src/NavigationRail.tsx) | Dikey uygulama menüsündeki marka, ikon düğmeleri, profil açılır menüsü ve etkin hedefin konumunu tanımlar. Kısa pencerelere özel aralıklar içerir. |
| [pixel-background.css](../desktop/src/pixel-background.css) | [PixelBackground.tsx](../desktop/src/PixelBackground.tsx) | Canvas’ı içerik arkasına yerleştirir. Açık/koyu ve boş sohbet durumlarına göre opaklığı değiştirir, zorunlu sistem renklerinde dekoru gizler. |
| [plugins.css](../desktop/src/plugins.css) | [PluginsPanel.tsx](../desktop/src/PluginsPanel.tsx) | Eklenti katkılarının sütunlarını ve araç gezinmesinin panel içindeki yerini ayarlar. Dar pencerede katkıları tek sütunda gösterir. |
| [provider-settings.css](../desktop/src/provider-settings.css) | [ProviderSettings.tsx](../desktop/src/ProviderSettings.tsx) | Bağlantı kartlarını, bağlı durum etiketini, yerel adres alanını, cihaz kodunu ve sağlayıcı giriş diyaloğunu biçimlendirir. |
| [right-sidebar.css](../desktop/src/right-sidebar.css) | [RightSidebar.tsx](../desktop/src/RightSidebar.tsx) | Sağ sekmeler, dosya tablosu, metin/görsel önizleme, Git değişiklikleri ve oturum yapılandırma alanlarını biçimlendirir. Geniş pencerede yan yana görünüm kuralları içerir. |
| [schedules.css](../desktop/src/schedules.css) | [SchedulesPanel.tsx](../desktop/src/SchedulesPanel.tsx) | Zamanlanmış görev listesini, durum etiketlerini, görev formunu, son çalışmaları ve takvimdeki gün hücrelerini düzenler. |
| [settings.css](../desktop/src/settings.css) | [Settings.tsx](../desktop/src/Settings.tsx) | Tercihlerin kategori menüsü, arama, içerik, anahtarlar, bildirimler ve kaydetme düğmelerini tanımlar. Pencere genişliğine ve azaltılmış harekete uyum sağlar. |
| [shell-surfaces.css](../desktop/src/shell-surfaces.css) | [main.tsx](../desktop/src/main.tsx) | Başlık, dikey menü ve durum çubuğuna ortak dış yüzeyi, ikincil menülere 13 px yuvarlatılmış iç yüzeyi verir. Etkin gezinme düğmesi ve odaktaki ileti alanı için vurgu tanımlar. |
| [sidebar-sessions.css](../desktop/src/sidebar-sessions.css) | [SidebarSessions.tsx](../desktop/src/SidebarSessions.tsx) | Oturum ve proje satırlarının girintisini, renk noktalarını, seçili satırı, bağlam menüsünü ve düzenleme penceresini biçimlendirir. |
| [skills-hub.css](../desktop/src/skills-hub.css) | [PluginsPanel.tsx](../desktop/src/PluginsPanel.tsx), [SkillsHubPanel.tsx](../desktop/src/SkillsHubPanel.tsx) | Beceri sekmelerini, katalog kartlarını, sürüm/özet kimliği alanlarını ve onay penceresinin yerleşimini tanımlar. |
| [snapshot-fork.css](../desktop/src/snapshot-fork.css) | [SnapshotFork.tsx](../desktop/src/SnapshotFork.tsx) | Oturum anlık görüntüsünün seçim, önizleme ve sonuç pencerelerini biçimlendirir. Uzun kimliklerin ve dar ekranların sığmasını sağlar. |
| [statistics.css](../desktop/src/statistics.css) | [Statistics.tsx](../desktop/src/Statistics.tsx) | Ölçüm kartları, takvim hücreleri, grafikler, göstergeler ve açıklamalarda tema değişkenlerini kullanır. Hareket kabul edildiğinde 180 ms stat-measure-in geçişini uygular. |
| [style.css](../desktop/src/style.css) | [main.tsx](../desktop/src/main.tsx) | Ana Tailwind 4 girişidir. Tema renklerini, sistem fontlarını, temel etiketleri, klavye odağını ve masaüstü kabuğunun sohbet, yazma alanı, onay, durum çubuğu ve duyarlı yerleşimlerini tanımlar. |
| [tools-gallery.css](../desktop/src/tools-gallery.css) | [ToolsGallery.tsx](../desktop/src/ToolsGallery.tsx) | Araç galerisinin aramasını, sınıflarını, öne çıkan alanını, dekorunu, ikon kutularını ve kart ızgarasını düzenler. |
| [voice-control.css](../desktop/src/voice-control.css) | [VoiceControl.tsx](../desktop/src/VoiceControl.tsx) | Dikte düğmesinin, iptal eyleminin ve durum metninin ileti alanındaki yerleşimini, dar pencerede metnin görünürlüğünü belirler. |
| [window-titlebar.css](../desktop/src/window-titlebar.css) | [DesktopEntry.tsx](../desktop/src/DesktopEntry.tsx), [WindowTitlebar.tsx](../desktop/src/WindowTitlebar.tsx) | Başlık çubuğunun sürüklenebilir alanlarını, düğmelerin tıklama bölgelerini, macOS için ayrılan boşluğu ve küçük pencere davranışını tanımlar. |
| [workspace-navigation.css](../desktop/src/workspace-navigation.css) | [Shell.tsx](../desktop/src/Shell.tsx) | Bağlama göre değişen ikinci menü, tam sayfa çalışma alanı panelleri ve profil diyaloğu için yerleşim ve dar pencere kurallarını içerir. |

## Desktop dosyaları

İlk grup Electron girişleri, görsel varlıklar ve araç yapılandırmalarıdır. Ardından React ağacı, tarayıcı bileşenleri, yerel yardımcılar ve derleme çıktıları gelir.

### `desktop/` · 28 dosya

| Dosya | Görevi |
|---|---|
| [desktop/.DS_Store](../desktop/.DS_Store) | Finder’ın bu klasör için sakladığı yerel görünüm üstverisi. |
| [desktop/README.md](../desktop/README.md) | Masaüstü uygulamasının çalıştırma komutlarını, React ile DOM denetleyicisinin sorumluluklarını, IPC sınırını ve kabul testlerinin kapsamını açıklar. |
| [desktop/browser-container-bridge.mjs](../desktop/browser-container-bridge.mjs) | İzole Chromium konteynerinde CDP ve izinli ağ çıkışının baytlarını standart girdi/çıktı üzerinden taşır ve tarayıcı sürecinin yaşam döngüsünü yönetir. |
| [desktop/chrome-pairing.mjs](../desktop/chrome-pairing.mjs) | Yerel menüden başlatılan Chrome eşleştirme akışını, yerel yardımcı kaydını ve bağlanan yardımcının doğrulamasını yönetir. |
| [desktop/chrome-read-broker.mjs](../desktop/chrome-read-broker.mjs) | Eşleştirilmiş Chrome profiliyle okuma taleplerine aracılık eder. Yerel bağlantının ve bekleyen tek işlemin ömrünü yönetir. |
| [desktop/chrome-session-link.mjs](../desktop/chrome-session-link.mjs) | İsteğe bağlı sekme paylaşımında Desktop tarafındaki geçici yerel bağlantıyı kurar, seçme, okuma ve Google sorgusu isteklerini eklentiye taşır. |
| [desktop/chrome-session-menu.mjs](../desktop/chrome-session-menu.mjs) | Yerel menüde Chrome sekme paylaşımını bağlama, yeniden bağlama ve durdurma eylemlerini sunar. Geçici paylaşım kartını Electron diyaloğunda gösterir. |
| [desktop/design.md](../desktop/design.md) | Masaüstünün hedef renk, tipografi, ikon, pencere düzeni ve etkileşim kurallarını tarif eder. Önerileri çalışan CSS ile karşılaştırmak gerekir. |
| [desktop/icon.icns](../desktop/icon.icns) | macOS uygulama paketi için çok çözünürlüklü uygulama simgesi. |
| [desktop/icon.ico](../desktop/icon.ico) | Windows paketleyicisinin kullandığı, birden çok boyut içeren uygulama simgesi. |
| [desktop/icon.png](../desktop/icon.png) | 1024 × 1024 saydam PNG. Electron ve Linux paketleme ayarlarında kullanılan ana uygulama simgesidir. |
| [desktop/index.html](../desktop/index.html) | Vite’ın kaynak HTML girişidir. Yerel içerik güvenlik politikasını, React’in bağlanacağı root öğesini ve src/main.tsx modülünü tanımlar. |
| [desktop/logo.png](../desktop/logo.png) | 128 × 128 saydam logo dosyası. İncelenen Desktop kaynaklarında bu dosyaya doğrudan çalışan bir içe aktarma bulunmuyor. |
| [desktop/mac-tab-control.mjs](../desktop/mac-tab-control.mjs) | İsteğe bağlı macOS sekme denetimi için yerel diyalog, tek kullanımlık yardımcı bağlantısı ve Chrome sürücüsünü birleştirir. |
| [desktop/main.mjs](../desktop/main.mjs) | Electron ana süreç girişidir. Home veya çalışma alanı penceresini açar, yerel renderer dosyalarını yükler, IPC’yi güvenilir hosta bağlar ve kapanışta temizler. |
| [desktop/playwright.config.ts](../desktop/playwright.config.ts) | Electron uçtan uca senaryolarının dizinini, tek işçiyi, süre sınırını ve raporlamayı belirler. |
| [desktop/preload.cjs](../desktop/preload.cjs) | Sandbox içindeki arayüze pencere üzerinden yalnızca request ve events çağrılarını sunar. Hostun sahip olduğu pencere denetimleri için doğrulanmış komutları işler. |
| [desktop/rail-icon.png](../desktop/rail-icon.png) | 96 × 96 saydam PNG. Gezinti şeridi ve sohbet yüzeyi bunu Vite ile JS paketine gömer. |
| [desktop/renderer.d.ts](../desktop/renderer.d.ts) | TypeScript’in aşamalı olarak taşınan düz JavaScript DOM denetleyicisini bir modül olarak tanımasını sağlar. |
| [desktop/renderer.js](../desktop/renderer.js) | React yerleştikten sonra yüklenen DOM denetleyicisidir. Gönderme, iptal, araç onayı, oturum olayları ve bazı panelleri yönetip sunum durumunu günceller. |
| [desktop/secret-preload.cjs](../desktop/secret-preload.cjs) | API anahtarı penceresinde yalnızca değeri güvenilir sürece gönderen dragonsSecret.submit köprüsünü açar. |
| [desktop/secret-prompt.mjs](../desktop/secret-prompt.mjs) | Anahtar girişi için ayrı ve geçici bir Electron penceresi kurar, pencerenin IPC yanıtını ve iptal/kapanış yaşam döngüsünü yönetir. |
| [desktop/secret.html](../desktop/secret.html) | Sağlayıcı API anahtarını girmek için parola alanı, kaydetme/iptal düğmeleri ve durum alanı içeren ayrı HTML belge. |
| [desktop/secret.js](../desktop/secret.js) | Anahtar formundaki yazdırılabilir karakterleri denetler, gönderirken alanı temizler ve Escape veya İptal eylemlerini işler. |
| [desktop/style.css](../desktop/style.css) | Açık renkli eski masaüstü seçicilerini ve secret-page stillerini içerir. Ayrı anahtar penceresi doğrudan bu stil dosyasını yükler. |
| [desktop/tsconfig.json](../desktop/tsconfig.json) | React kaynakları, Vite yapılandırmaları ve frontend testleri için DOM türleri, react-jsx, Bundler çözümlemesi ve çıktı üretmeyen sıkı tip denetimini ayarlar. |
| [desktop/vite.config.ts](../desktop/vite.config.ts) | React ve Tailwind eklentilerini çalıştırır. Yerel Electron yüklemesi için göreli yollar ve tek JS/tek CSS çıktısıyla desktop/ui dizinini üretir. |
| [desktop/vitest.config.ts](../desktop/vitest.config.ts) | Frontend için tests/frontend altındaki .test.tsx dosyalarını React eklentisi ve jsdom ile çalıştıracak şekilde Vitest’i ayarlar. |

### `desktop/src/` · 88 dosya

| Dosya | Görevi |
|---|---|
| [desktop/src/AccountModels.tsx](../desktop/src/AccountModels.tsx) | Hosttan gelen hesap modeli listesini doğrular ve ChatGPT aboneliğiyle giriş, durum sorgulama ve çıkış denetimlerini gösterir. |
| [desktop/src/App.tsx](../desktop/src/App.tsx) | Pencerenin ana kabuğunu kurar. Çalışma alanını bağlı tutar, tercihlere hash yönlendirmesi yapar ve ⌘/Ctrl+K ile cmdk komut menüsünü açar. Motion ile tercihler görünümüne kısa bir giriş verir. |
| [desktop/src/appearance.css](../desktop/src/appearance.css) | Görünüm ayarları, tema ve font önizlemeleri, mesaj saydamlığı, maskot ve tepki kalpleri için kuralları içerir. Vibe-rise ve pet animasyonlarını, hareket azaltma tercihine özel kuralları tanımlar. |
| [desktop/src/appearance.ts](../desktop/src/appearance.ts) | Özelleştirme taslağını Nanostores içinde tutar. 13 temanın açık/koyu paletlerini tanımlar ve sistem tercihine göre etkin paleti seçer. |
| [desktop/src/AppearanceEffects.tsx](../desktop/src/AppearanceEffects.tsx) | Seçilen paleti, yazı tipini, ölçeği ve metin yönünü belgeye uygular. Yerleşik SVG maskotları, koşullu masaüstü hayvanını ve uygulama ipuçlarını da içerir. |
| [desktop/src/AppearanceSettings.tsx](../desktop/src/AppearanceSettings.tsx) | Görünüm ayarlarını genel, tema, tipografi, pencere düzeni, sohbet ve maskot sayfalarına böler. Font önizlemesini, palet örneklerini, hareket seçimlerini ve destek durumu etiketlerini gösterir. |
| [desktop/src/bot-editor.css](../desktop/src/bot-editor.css) | Bot sihirbazının adım şeridini, avatar seçimlerini, ayrıntı sekmelerini, talimat alanını ve eylem düğmelerini biçimlendirir. |
| [desktop/src/bot-editor.tsx](../desktop/src/bot-editor.tsx) | Bot sihirbazının kimlik, avatar, model, talimat ve beceri alanlarını, doğrulama işlevlerini ve bot ayrıntılarının sekmelerini tanımlar. |
| [desktop/src/Bots.tsx](../desktop/src/Bots.tsx) | Masaüstünün açtığı bot yönetim ekranıdır. Kayıtlı tanımları ve sağlayıcıları hosttan okur, sihirbazla bot ekler, ayrıntıları düzenler ve silme işlemini onaylatır. |
| [desktop/src/bridge.d.ts](../desktop/src/bridge.d.ts) | Renderer tarafından görülen window.dragons istek/olay arabirimiyle denetleyicinin görünüm güncellemeleri için kullandığı window.dragonsPresentation tiplerini bildirir. |
| [desktop/src/Chat.tsx](../desktop/src/Chat.tsx) | assistant-ui dış durum adaptörüne gönderilen mesajlarla araç olaylarını tek zaman çizelgesinde birleştirir. Mesaj kopyalama, düzenlenebilir taslak, tepki ve uygun mesajdan sohbet dallandırma kontrollerini gösterir. |
| [desktop/src/composer-attachments.css](../desktop/src/composer-attachments.css) | Ek seçme penceresinde klasör yolu, kaydırılabilir dosya satırları, alt düğmeler ve içe aktarılan seçili metnin önizleme alanını düzenler. |
| [desktop/src/ComposerAttachmentDialog.tsx](../desktop/src/ComposerAttachmentDialog.tsx) | Dosya, klasör, görsel veya URL referansı için Radix diyaloğu açar. Yerel öğeler için hostun döndürdüğü çalışma alanı listesini kullanır ve seçimi ileti taslağına ekler. |
| [desktop/src/ComposerContext.tsx](../desktop/src/ComposerContext.tsx) | İleti taslağındaki bağlam referanslarını ve oturumda seçilen bilgileri gösterir. Oturum dökümünü okur, ekleri görünür kılar ve taslaktaki referansı kaldırmayı sağlar. |
| [desktop/src/conversation-activity.css](../desktop/src/conversation-activity.css) | Zengin mesaj, kod renklendirme, kopyalama, araç izleri, işlem çıktıları, eklenen/silinen satırlar ve tam pencere terminal görünümüne özgü stilleri tanımlar. |
| [desktop/src/ConversationActivity.tsx](../desktop/src/ConversationActivity.tsx) | Araç kartlarını, son çalışmanın kullanım bilgisini, konuşma anahatlarını ve dosya bazlı değişiklik satırlarını gösterir. Kod bloklarına yerel sözcüksel renklendirme, kopyalama ve terminal çıktısı görünümü ekler. |
| [desktop/src/ConversationChrome.tsx](../desktop/src/ConversationChrome.tsx) | Boş sohbetin logosunu, oturum ve çalışma alanı etiketlerini, model ve politika seçimlerini, ekleme ve dikte kısayollarını bir araya getirir. Panel geçişlerini mevcut denetleyiciye iletir. |
| [desktop/src/desktop-home.css](../desktop/src/desktop-home.css) | Proje açılış sayfasının konumunu, genişliğe göre ölçeklenen başlığı, proje seçme düğmesini, yüklenme ve hata metinlerini düzenler. |
| [desktop/src/DesktopEntry.tsx](../desktop/src/DesktopEntry.tsx) | Başlangıçta masaüstü hostuna proje açık mı diye sorar. Yanıta göre proje seçme ekranını veya App bileşenini açar, erişilemeyen başlangıç için yeniden deneme sunar. |
| [desktop/src/dragon-flight.ts](../desktop/src/dragon-flight.ts) | Ejderhanın gövde ve kanat geometrisini hareket ettirir ve silueti piksel ızgarasına işler. Canvas arka planının ejderha desenini üretir. |
| [desktop/src/editor-draft.ts](../desktop/src/editor-draft.ts) | Kaydedilmemiş düzenleme sırasında pencere kapanışı ve profil değişimi denetimine dinleyiciler ekler. Düzenleme bittiğinde dinleyicileri kaldıran işlevi döndürür. |
| [desktop/src/FallbackSettings.tsx](../desktop/src/FallbackSettings.tsx) | Ana model kullanılamadığında başvurulacak sağlayıcı ve model hedeflerinin sırasını içeren ayar taslağını düzenler, hedef ekler ve kaldırır. |
| [desktop/src/imported-history.css](../desktop/src/imported-history.css) | İçe aktarılan geçmişin açılır bölümü, kaynak üstverileri ve sohbet bağlam ayrıntılarının aralık ve taşma kurallarını tanımlar. |
| [desktop/src/ImportedHistory.tsx](../desktop/src/ImportedHistory.tsx) | İçe aktarılan oturum bağlamının kaynağını, tarihlerini, planını ve kapsam dışında kalan içeriği açılır ayrıntılarla gösterir. Okumaları etkin rota ve oturuma bağlar. |
| [desktop/src/InspectorPanels.tsx](../desktop/src/InspectorPanels.tsx) | Dosya gezgini, metin/görsel önizlemesi ve Git inceleme panelini çizer. Değişiklik satırlarını renklendirir, denetleyicinin kullandığı eylem düğümlerini sağlar. |
| [desktop/src/knowledge.css](../desktop/src/knowledge.css) | Bellek ve beceri listesiyle ayrıntı/düzenleme alanını iki sütuna yerleştirir. Dar pencerede düzeni tek sütuna indirir. |
| [desktop/src/KnowledgePanels.tsx](../desktop/src/KnowledgePanels.tsx) | Bellek belgeleriyle kurulu becerileri kapsamlarına göre listeler. Belge oluşturma, düzenleme, kaldırma ve beceriyi mevcut oturumun bağlamına ekleme arayüzünü yönetir. |
| [desktop/src/layout.css](../desktop/src/layout.css) | Yerleşim düzenleyicisinin örtüsünü, şablon önizlemelerini ve panel kutularını çizer. Özel çalışma alanı ızgarasına hesaplanan koordinatları uygular ve dar pencereye uyarlar. |
| [desktop/src/layout.ts](../desktop/src/layout.ts) | Beş yerleşim şablonunu ve panel adlarını tanımlar. Sıralamayı günceller, sohbet ve yazma alanı dahil panellerin CSS Grid satır/sütun değişkenlerini hesaplar. |
| [desktop/src/LayoutEditor.tsx](../desktop/src/LayoutEditor.tsx) | Radix diyaloğunda yerleşim şablonlarını küçük ızgaralarla gösterir. Paneller sürüklemeyle veya ok düğmeleriyle sıralanabilir, düzenin adı ve sütun sayısı kaydedilebilir. |
| [desktop/src/LayoutTerminal.tsx](../desktop/src/LayoutTerminal.tsx) | Yerleşime sabitlenebilen terminal panelinde oturumun EXECUTE türündeki araç çıktılarını gösterir. |
| [desktop/src/library.css](../desktop/src/library.css) | Kütüphanenin kategori kenar çubuğunu, liste/kart düzenlerini, türe göre dosya ikon renklerini, önizlemeyi ve dar ekran davranışını belirler. |
| [desktop/src/Library.tsx](../desktop/src/Library.tsx) | Geçerli oturumun dosya eklerini kategori, arama ve sıralamayla kart ya da liste halinde gösterir. Seçilen ekin sınırlı önizlemesini, boyutunu ve bağlama ekleme eylemini sunar. |
| [desktop/src/main.tsx](../desktop/src/main.tsx) | React kökünü, HashRouter ve TanStack Query sağlayıcısını bağlar. Ana stil ve kabuk yüzeylerini yükler. Sorgu önbelleği 30 saniye taze kalır ve pencere odağında otomatik yenilenmez. |
| [desktop/src/management.css](../desktop/src/management.css) | Bot kartları, yükleme iskeletleri, oturum filtreleri, bağlam menüsü, mesaj ekleri ve bildirimler için paylaşılan stilleri toplar. Yükleme iskeleti management-pulse kullanır. |
| [desktop/src/message-markdown.tsx](../desktop/src/message-markdown.tsx) | Mesajlardaki sınırlı Markdown biçimlerini React öğelerine dönüştürür. Liste, vurgu, satır içi kod ve kod bloklarını işler, HTML veya URL yorumlayıcısı kullanmaz. |
| [desktop/src/metadata.ts](../desktop/src/metadata.ts) | Hostun providers yanıtını sınırlandırılmış kimlik ve görünen ad çiftlerine indirerek salt okunur sağlayıcı listesi üretir. |
| [desktop/src/MicrophoneControl.tsx](../desktop/src/MicrophoneControl.tsx) | Üst bileşenin verdiği durum ve geri çağrılardan erişilebilir mikrofon düğmesi üretir. Kayıt, iptal ve izin durumları için ikon ve ekran okuyucu metni seçer. |
| [desktop/src/navigation-rail.css](../desktop/src/navigation-rail.css) | Dikey uygulama menüsündeki marka, ikon düğmeleri, profil açılır menüsü ve etkin hedefin konumunu tanımlar. Kısa pencerelere özel aralıklar içerir. |
| [desktop/src/NavigationRail.tsx](../desktop/src/NavigationRail.tsx) | Pencerenin dar dikey gezinme çubuğunu çizer. Yerel PNG marka simgesini, Lucide hedef düğmelerini, klavyeyle gezinmeyi, profil ve ayarlar erişimini bir araya getirir. |
| [desktop/src/PanelResize.tsx](../desktop/src/PanelResize.tsx) | Yan panel ve inceleyicinin genişliğini sürükleme veya klavye ile değiştirir. Yan panel 180–360 px, inceleyici 280–520 px aralığındadır. Çift tıklama varsayılan genişliği geri getirir. |
| [desktop/src/pixel-background.css](../desktop/src/pixel-background.css) | Canvas’ı içerik arkasına yerleştirir. Açık/koyu ve boş sohbet durumlarına göre opaklığı değiştirir, zorunlu sistem renklerinde dekoru gizler. |
| [desktop/src/pixel-background.ts](../desktop/src/pixel-background.ts) | Canvas 2D ile dalga, sıralı tarama desenleri, ejderha siluetleri ve imleç dalgaları çizer. Hareket moduna göre hızı azaltır veya sabit kareye geçer, görünmeyen belgede animasyonu durdurur. |
| [desktop/src/PixelBackground.tsx](../desktop/src/PixelBackground.tsx) | Dekoratif canvas öğesini React ağacına bağlar. Yüzey etkin olduğunda çizimi başlatır, hareket tercihi değiştiğinde yeniler ve bileşen kaldırıldığında durdurur. |
| [desktop/src/plugins.css](../desktop/src/plugins.css) | Eklenti katkılarının sütunlarını ve araç gezinmesinin panel içindeki yerini ayarlar. Dar pencerede katkıları tek sütunda gösterir. |
| [desktop/src/PluginsPanel.tsx](../desktop/src/PluginsPanel.tsx) | Profil kapsamındaki eklentileri listeler, kurulu sürüm ile katkıları gösterir ve değişiklik öncesi onay alır. Desteklenen temayı veya yerleşimi ayar taslağına aktarabilir. |
| [desktop/src/preferences.ts](../desktop/src/preferences.ts) | Ayarların kayıtlı sürümünü ve yerel taslaklarını ayrı izler. Görünüm, varsayılan model, alt ajan ve yedek model değerlerini doğrular, sürüm bilgisiyle hosta kaydeder. |
| [desktop/src/presentation.ts](../desktop/src/presentation.ts) | Nanostores içinde etkin pencerenin mesaj, araç, oturum, panel, dosya eki ve görünüm durumunu tutar. Denetleyici olaylarını doğrular ve saklanan UI verisini sınırlar. |
| [desktop/src/ProfileDialog.tsx](../desktop/src/ProfileDialog.tsx) | Yeni yerel profil adını alır ve denetimden sonra profil oluşturma komutunu taslağa hazırlar. |
| [desktop/src/provider-connections.ts](../desktop/src/provider-connections.ts) | Sağlayıcı bağlantısı özetini doğrular ve görünüm deposuna yazar. Profil veya bağlantı değişimini izler, meşgul host için sınırlı yeniden deneme yapar. |
| [desktop/src/provider-settings.css](../desktop/src/provider-settings.css) | Bağlantı kartlarını, bağlı durum etiketini, yerel adres alanını, cihaz kodunu ve sağlayıcı giriş diyaloğunu biçimlendirir. |
| [desktop/src/ProviderSettings.tsx](../desktop/src/ProviderSettings.tsx) | Sağlayıcı bağlantılarını türlerine ve durumlarına göre listeler. API anahtarı, hesapla giriş ve yerel uç nokta akışlarını host üzerinden başlatır, bekleme ve yenileme durumunu gösterir. |
| [desktop/src/right-sidebar.css](../desktop/src/right-sidebar.css) | Sağ sekmeler, dosya tablosu, metin/görsel önizleme, Git değişiklikleri ve oturum yapılandırma alanlarını biçimlendirir. Geniş pencerede yan yana görünüm kuralları içerir. |
| [desktop/src/RightSidebar.tsx](../desktop/src/RightSidebar.tsx) | Sağ inceleyicinin açma/kapama düğmesini, Files/Review/Branch gezinmesini ve etkin çalışma alanı/oturum göstergesini sağlar. |
| [desktop/src/schedules.css](../desktop/src/schedules.css) | Zamanlanmış görev listesini, durum etiketlerini, görev formunu, son çalışmaları ve takvimdeki gün hücrelerini düzenler. |
| [desktop/src/SchedulesPanel.tsx](../desktop/src/SchedulesPanel.tsx) | Zamanlanmış görevleri takvim veya listede gösterir. UTC için tek seferlik ya da tekrarlı görev tanımlama, elle çalıştırma, yeniden deneme ve son yürütmelerin ayrıntılarını sunar. |
| [desktop/src/SelectedTextImport.tsx](../desktop/src/SelectedTextImport.tsx) | Kullanıcının seçtiği VS Code .dragonsrequest dosyasını doğrular ve metni önizletir. Onaylanan metni yalnızca boş ileti taslağına ekler. |
| [desktop/src/SessionConfiguration.tsx](../desktop/src/SessionConfiguration.tsx) | Oturuma özel model ve düşünme ayarlarının açılır alanını barındırır. İçine verilen denetimlerin görünürlüğünü yönetir. |
| [desktop/src/SessionContextMenu.tsx](../desktop/src/SessionContextMenu.tsx) | Bir oturum satırı için devam etme, dallandırma, yeniden adlandırma, etiket ve sabitleme içeren Radix bağlam menüsünü tanımlar. |
| [desktop/src/SessionDetails.tsx](../desktop/src/SessionDetails.tsx) | Oturum dökümünden planı veya seçili becerileri gösterir. İkinci bileşeni, oturum başlığı ve etiketlerini düzenleyen diyaloğu içerir. |
| [desktop/src/settings.css](../desktop/src/settings.css) | Tercihlerin kategori menüsü, arama, içerik, anahtarlar, bildirimler ve kaydetme düğmelerini tanımlar. Pencere genişliğine ve azaltılmış harekete uyum sağlar. |
| [desktop/src/Settings.tsx](../desktop/src/Settings.tsx) | Tercihlerin arama ve kategori gezinmesini kurar. Profil varsayılanlarını, sağlayıcı, alt ajan, görünüm ve yedek model sayfalarını birleştirir, taslakların kaydedilmesini yönetir. |
| [desktop/src/shell-surfaces.css](../desktop/src/shell-surfaces.css) | Başlık, dikey menü ve durum çubuğuna ortak dış yüzeyi, ikincil menülere 13 px yuvarlatılmış iç yüzeyi verir. Etkin gezinme düğmesi ve odaktaki ileti alanı için vurgu tanımlar. |
| [desktop/src/Shell.tsx](../desktop/src/Shell.tsx) | Profil şeridini ve menüsünü, oturumlar kenar çubuğunu ve çalışma alanı inceleyicisini kurar. Profil, oturum ve içerik panellerinin kabuktaki yerini belirler. |
| [desktop/src/ShellPanels.tsx](../desktop/src/ShellPanels.tsx) | Seçili panel adına göre botlar, otomasyon, bellek, beceriler, eklentiler, kütüphane, terminal ve istatistik gibi görünümleri bağlar. Bot ve zamanlama panelini ilk ziyaretten sonra bağlı tutar. |
| [desktop/src/sidebar-sessions.css](../desktop/src/sidebar-sessions.css) | Oturum ve proje satırlarının girintisini, renk noktalarını, seçili satırı, bağlam menüsünü ve düzenleme penceresini biçimlendirir. |
| [desktop/src/SidebarSessions.tsx](../desktop/src/SidebarSessions.tsx) | Kaydedilmiş sohbetleri ve projeleri kenar çubuğunda düzenler. Arama, sabitleme, renk/ikon, proje ataması, dallandırma ve silme etkileşimlerini yönetir. |
| [desktop/src/skills-hub.css](../desktop/src/skills-hub.css) | Beceri sekmelerini, katalog kartlarını, sürüm/özet kimliği alanlarını ve onay penceresinin yerleşimini tanımlar. |
| [desktop/src/SkillsHubPanel.tsx](../desktop/src/SkillsHubPanel.tsx) | USER kapsamındaki paketli beceri kataloğunu ve hostun doğruladığı kaynak önizlemesini gösterir. Kurulum değişikliklerini seçili sürümün özeti ve kullanıcı onayıyla gönderir. |
| [desktop/src/SkillsLearningPanel.tsx](../desktop/src/SkillsLearningPanel.tsx) | Beceri kullanım gözlemlerini ve önerileri gösterir. Öneriyi kapatma, revizyonu arşivleme veya öğrenme kayıtlarını sıfırlama gibi eylemleri seçili kapsam için yönetir. |
| [desktop/src/snapshot-fork.css](../desktop/src/snapshot-fork.css) | Oturum anlık görüntüsünün seçim, önizleme ve sonuç pencerelerini biçimlendirir. Uzun kimliklerin ve dar ekranların sığmasını sağlar. |
| [desktop/src/SnapshotFork.tsx](../desktop/src/SnapshotFork.tsx) | Kaydedilmiş bir oturumu seçtirir, kopyalanacak içeriğin ve hedefin sınırlı önizlemesini gösterir. Onaydan sonra oluşturulan yeni oturumu açma ve işlem sonucunu tekrar inceleme olanağı verir. |
| [desktop/src/statistics-read.ts](../desktop/src/statistics-read.ts) | Özet, proje ve oturum ölçümü yanıtlarının biçim ve sınırlarını denetler. React kancası sayfalı okumayı, geçersiz sayfa belirtecinden dönüşü ve görünüm dışı sonuçların elenmesini yönetir. |
| [desktop/src/statistics.css](../desktop/src/statistics.css) | Ölçüm kartları, takvim hücreleri, grafikler, göstergeler ve açıklamalarda tema değişkenlerini kullanır. Hareket kabul edildiğinde 180 ms stat-measure-in geçişini uygular. |
| [desktop/src/Statistics.tsx](../desktop/src/Statistics.tsx) | Profil ölçümlerini, proje ve oturum envanterlerini ayrı okumalarla alır. Özet ekranını, sayfalamayı, yükleme ve ölçüm bulunamaması durumlarını yönetir. |
| [desktop/src/style.css](../desktop/src/style.css) | Ana Tailwind 4 girişidir. Tema renklerini, sistem fontlarını, temel etiketleri, klavye odağını ve masaüstü kabuğunun sohbet, yazma alanı, onay, durum çubuğu ve duyarlı yerleşimlerini tanımlar. |
| [desktop/src/SubagentSettings.tsx](../desktop/src/SubagentSettings.tsx) | Alt ajanların ana model seçimini devralmasını veya ayrı sağlayıcı/model kullanmasını ayarlar. Bu tercihe ait onay ve doğrulama durumunu gösterir. |
| [desktop/src/ToastNotifications.tsx](../desktop/src/ToastNotifications.tsx) | Geçici bildirimleri Nanostores üzerinden Radix Toast bileşenine taşır. Metni sınırlar, bildirimi dört saniye gösterir ve oturum değişiminde temizler. |
| [desktop/src/tools-gallery.css](../desktop/src/tools-gallery.css) | Araç galerisinin aramasını, sınıflarını, öne çıkan alanını, dekorunu, ikon kutularını ve kart ızgarasını düzenler. |
| [desktop/src/ToolsGallery.tsx](../desktop/src/ToolsGallery.tsx) | Yerleşik çalışma alanı araçlarını arama, kategori ve sıralama içeren kartlarla sunar. Dosya gezgini, beceriler ve eklentiler gibi hedeflere geçiş sağlar. |
| [desktop/src/voice-control.css](../desktop/src/voice-control.css) | Dikte düğmesinin, iptal eyleminin ve durum metninin ileti alanındaki yerleşimini, dar pencerede metnin görünürlüğünü belirler. |
| [desktop/src/VoiceControl.tsx](../desktop/src/VoiceControl.tsx) | Mesaj yazma alanındaki çalışan dikte akışıdır. Hosttan durumu alır, kayıt/iptali ister ve doğrulanmış dökümü aynı oturumun boş taslağına bırakır. |
| [desktop/src/window-titlebar.css](../desktop/src/window-titlebar.css) | Başlık çubuğunun sürüklenebilir alanlarını, düğmelerin tıklama bölgelerini, macOS için ayrılan boşluğu ve küçük pencere davranışını tanımlar. |
| [desktop/src/WindowTitlebar.tsx](../desktop/src/WindowTitlebar.tsx) | Özel başlık çubuğunda geri/ileri gezinme ve panel açma düğmelerini gösterir. Son 50 görünümü izler ve macOS pencere düğmelerine alan ayırır. |
| [desktop/src/workspace-navigation.css](../desktop/src/workspace-navigation.css) | Bağlama göre değişen ikinci menü, tam sayfa çalışma alanı panelleri ve profil diyaloğu için yerleşim ve dar pencere kurallarını içerir. |
| [desktop/src/workspace-route.ts](../desktop/src/workspace-route.ts) | Bağlı kalan çalışma alanındaki özel veri okuyucularına rota kimliğini ileten React Context tanımıdır. Gizlenmiş çalışma alanı null kullanır. |
| [desktop/src/Workspace.tsx](../desktop/src/Workspace.tsx) | Sohbeti, yazma alanını, onay alanını, oturumları ve inceleyiciyi birleştirir. React içeriği ile renderer.js denetleyicisinin kullandığı sabit DOM düğümleri burada buluşur. |

### `desktop/src/components/ui/` · 21 dosya

| Dosya | Görevi |
|---|---|
| [desktop/src/components/ui/attachment.tsx](../desktop/src/components/ui/attachment.tsx) | İleti eki için durum, boyut ve yön özellikli taşıyıcıyı, başlığı ve işlem düğmesini verir. |
| [desktop/src/components/ui/badge.tsx](../desktop/src/components/ui/badge.tsx) | Araç durumları gibi kısa etiketler için data-slot ve varyant bilgisi taşıyan, gerektiğinde Radix Slot kullanan bileşendir. |
| [desktop/src/components/ui/bubble.tsx](../desktop/src/components/ui/bubble.tsx) | Sohbet içeriğini hedeflenebilir bubble-content yuvasına sarar. Balonun arka planı ve ölçüleri dış CSS kurallarından gelir. |
| [desktop/src/components/ui/button.tsx](../desktop/src/components/ui/button.tsx) | Düğme veya alt öğe üzerine uygulanan Radix Slot üretir. data-variant ve data-size ile görünüm seçimini çağırana bırakır. |
| [desktop/src/components/ui/code-block.tsx](../desktop/src/components/ui/code-block.tsx) | Kod metnini soldan sağa pre/code içinde gösterir. Satıra bölme, numaralandırma, kaydırma ve boş satırların korunmasını destekler. |
| [desktop/src/components/ui/collapsible.tsx](../desktop/src/components/ui/collapsible.tsx) | Radix açılır bölümün kökünü, tetikleyicisini ve içeriğini ortak data-slot adlarıyla dışa aktarır. |
| [desktop/src/components/ui/dropdown-menu.tsx](../desktop/src/components/ui/dropdown-menu.tsx) | Radix menünün tetikleyicisini, portalını ve öğelerini sarar. Yerleşim yönü, kenar payı ve yıkıcı eylem varyantını iletir. |
| [desktop/src/components/ui/hover-card.tsx](../desktop/src/components/ui/hover-card.tsx) | Tetikleyici ve portal içeriğinden oluşan Radix bilgi kartını sağlar. Açıklamayı hedefe göre hizalar. |
| [desktop/src/components/ui/input-group.tsx](../desktop/src/components/ui/input-group.tsx) | Tek ve çok satırlı girişleri aynı input-group-control yuvasıyla sunar. İleti alanının yerel giriş bileşenlerini yeniden kullanır. |
| [desktop/src/components/ui/input.tsx](../desktop/src/components/ui/input.tsx) | Tek satırlı yerel HTML girişini data-slot ile işaretler ve tür, sınıf, olay gibi özellikleri geçirir. |
| [desktop/src/components/ui/item.tsx](../desktop/src/components/ui/item.tsx) | Başlık ve açıklama içeren satırlar için öğe kabı ve açıklama paragrafı sağlar. Liste/öneri içeriği bu çerçeveyi kullanabilir. |
| [desktop/src/components/ui/LICENSE.shadcn](../desktop/src/components/ui/LICENSE.shadcn) | Yerel uyarlamalarda korunan shadcn MIT lisans metnini ve telif bilgisini içerir. |
| [desktop/src/components/ui/marker.tsx](../desktop/src/components/ui/marker.tsx) | İşaretçi ve dekoratif ikon yuvalarını sağlar. İç ikon erişilebilirlik ağacında gizlenir. |
| [desktop/src/components/ui/message-scroller.tsx](../desktop/src/components/ui/message-scroller.tsx) | Tek sohbet kaydırma alanını izler. Kullanıcı sona yakınken yeni içeriği takip eder, yukarı çıktığında sona dön düğmesini gösterir. |
| [desktop/src/components/ui/message.tsx](../desktop/src/components/ui/message.tsx) | Sohbet satırını, hizalamayı, başlık ve alt bilgi yuvalarını tanımlar. Mesaj eylemlerinin gövdeden ayrı yerleşmesini sağlar. |
| [desktop/src/components/ui/progress.tsx](../desktop/src/components/ui/progress.tsx) | Radix ilerleme göstergesinde sayısal değeri iç çubuğun yatay konumuna dönüştürür. |
| [desktop/src/components/ui/PROVENANCE.md](../desktop/src/components/ui/PROVENANCE.md) | Her uyarlamanın shadcn kayıt kaynağını ve özgün kayıt yanıtının SHA-256 değerini listeler. Yerel sohbet kaydırma ve kod renklendirme tercihlerinin farklarını açıklar. |
| [desktop/src/components/ui/separator.tsx](../desktop/src/components/ui/separator.tsx) | Radix ayırıcı çizgisi için yatay/dikey yönü ve dekoratif/semantik kullanım seçeneğini iletir. |
| [desktop/src/components/ui/textarea.tsx](../desktop/src/components/ui/textarea.tsx) | Çok satırlı yerel HTML girişini textarea yuvasıyla sunar ve standart form özelliklerini geçirir. |
| [desktop/src/components/ui/tooltip.tsx](../desktop/src/components/ui/tooltip.tsx) | Radix ipucunun sağlayıcısını, tetikleyicisini, portal içeriğini ve okunu birleştirir. Varsayılan açılış gecikmesini sıfır yapar. |
| [desktop/src/components/ui/trace.tsx](../desktop/src/components/ui/trace.tsx) | İşlem izlerinin durum çizgisi, ikon, başlık ve açıklamasını bir araya getirir. Ayrıntıların açılıp kapanması için kendi Collapsible bileşenini kullanır. |

### `desktop/src/components/ai-elements/` · 6 dosya

| Dosya | Görevi |
|---|---|
| [desktop/src/components/ai-elements/composer.tsx](../desktop/src/components/ai-elements/composer.tsx) | Sohbet giriş alanını, gönder/durdur düğmelerini, onay kutusunu, öneri satırını ve model seçim menüsünü alt düzey UI parçalarından kurar. |
| [desktop/src/components/ai-elements/conditional.tsx](../desktop/src/components/ai-elements/conditional.tsx) | Yayımlanmış özet, kaynak/alıntı, hata yığını, alt ajan ve test sonuçları için koşullu görünümlerdir. Dosya, bu özel veri biçimleri için henüz üretim kaynağı bulunmadığını belirtir. |
| [desktop/src/components/ai-elements/conversation.tsx](../desktop/src/components/ai-elements/conversation.tsx) | assistant-ui mesajını yerel mesaj çerçevesi ve balonla birleştirir. Sohbetin kaydırma yüzeyini ve doğrulanmış mesajdan dallanma diyaloğunun tetikleyicisini sağlar. |
| [desktop/src/components/ai-elements/detail-hint.tsx](../desktop/src/components/ai-elements/detail-hint.tsx) | Salt okunur ek açıklamayı klavye veya dokunmayla da açılabilen bir düğme ve Radix HoverCard ile gösterir. |
| [desktop/src/components/ai-elements/operations.tsx](../desktop/src/components/ai-elements/operations.tsx) | Araç yürütümünü açılır kartta, araç sırasını zaman çizelgesinde, komut çıktısını kod alanında ve değişen yolları ağaçta sunar. Son çalışmanın bildirilen token kullanımını da etiketler. |
| [desktop/src/components/ai-elements/plan.tsx](../desktop/src/components/ai-elements/plan.tsx) | Doğrulanmış görevleri durum ikonlarıyla listeler. Plan ve kuyruk görünümlerinde hangi durumdaki görevlere bakıldığını ayırır. |

### `desktop/src/statistics/` · 6 dosya

| Dosya | Görevi |
|---|---|
| [desktop/src/statistics/CalendarHeatmap.tsx](../desktop/src/statistics/CalendarHeatmap.tsx) | Tamamlanmış çalışmaları haftalara ve günlere göre özel SVG hücrelerle gösterir. Sıfır, düşük, orta, yüksek ve ölçülmemiş günler ayrı gösterilir. |
| [desktop/src/statistics/ComparisonBars.tsx](../desktop/src/statistics/ComparisonBars.tsx) | Recharts ile duyarlı bir sütun grafiği çizer. Dönem etiketleri, sayısal değerler ve ölçülemeyen satırlar için metinsel karşılıklar sunar. |
| [desktop/src/statistics/Dashboard.tsx](../desktop/src/statistics/Dashboard.tsx) | Etkinlik takvimini, ana ölçümleri, sıralamaları, token grafiklerini, oturum bağlamını ve ölçüm kapsamı ayrıntılarını tek istatistik görünümünde toplar. |
| [desktop/src/statistics/Indicators.tsx](../desktop/src/statistics/Indicators.tsx) | Ölçüm kartlarını, veri kapsamı etiketlerini, parçalı sıralama çubuklarını ve bağlam doluluk kadranını üretir. Eksik ölçümü sayıdan ayırır. |
| [desktop/src/statistics/model.ts](../desktop/src/statistics/model.ts) | Hostun saat dilimindeki günler için takvim hücrelerini ve yoğunluk sınıflarını hesaplar. 30, 60 ve 90 günlük karşılaştırmalarda yalnızca ölçülen günleri toplar. |
| [desktop/src/statistics/TokenCharts.tsx](../desktop/src/statistics/TokenCharts.tsx) | Sağlanan demo ayrıntılarından günlük token kırılımını ve proje dağılımını özel SVG yığılmış sütunlarla çizer. Klavye veya imleçle gün seçimi, dönem karşılaştırması ve veri yok görünümü içerir. |

### `desktop/browser-image/` · 5 dosya

| Dosya | Görevi |
|---|---|
| [desktop/browser-image/Dockerfile](../desktop/browser-image/Dockerfile) | Linux arm64 tabanını ve Chromium sürümünü sabitleyip tarayıcı köprüsünü yetkisiz bir kullanıcıyla çalıştıracak Docker imajını tanımlar. |
| [desktop/browser-image/Dockerfile.dockerignore](../desktop/browser-image/Dockerfile.dockerignore) | İmajın derleme bağlamına yalnız gereken Docker ve köprü dosyalarını dahil eder. |
| [desktop/browser-image/README.md](../desktop/browser-image/README.md) | İzole Chromium imajının yerel derleme koşullarını, ağ modelini ve elde edilmiş sınırlı test kanıtını açıklar. |
| [desktop/browser-image/seccomp_profile.json](../desktop/browser-image/seccomp_profile.json) | Tarayıcı konteynerinin Linux sistem çağrılarında uygulanacak seccomp izinlerini ve varsayılan ret davranışını tanımlar. |
| [desktop/browser-image/start-browser.sh](../desktop/browser-image/start-browser.sh) | Konteyner girişinde Node ile browser-container-bridge.mjs sürecini başlatır. |

### `desktop/chrome-session-extension/` · 8 dosya

| Dosya | Görevi |
|---|---|
| [desktop/chrome-session-extension/link.mjs](../desktop/chrome-session-extension/link.mjs) | Eklenti ve Desktop’ın paylaştığı eşleştirme, mesaj şemaları, şifreli taşıma ve bağlantı yaşam döngüsü kodudur. |
| [desktop/chrome-session-extension/manifest.json](../desktop/chrome-session-extension/manifest.json) | MV3 sekme paylaşımı eklentisinin tarayıcı sürümünü, izinlerini, popup’ını, modül worker’ını ve yerel bağlantı politikasını tanımlar. |
| [desktop/chrome-session-extension/popup.css](../desktop/chrome-session-extension/popup.css) | Paylaşım popup’ına 354 px genişlik, 14 px sistem yazısı, açık/koyu sistem renkleri, mavi birincil düğme ve klavye odağı uygular. |
| [desktop/chrome-session-extension/popup.html](../desktop/chrome-session-extension/popup.html) | Eşleştirme kartı, geçerli sekme, belge paylaşımı ve Google sorgusunun kullanıcı tarafından incelendiği HTML arayüzü. |
| [desktop/chrome-session-extension/popup.mjs](../desktop/chrome-session-extension/popup.mjs) | Popup düğmelerini worker’a bağlar, bağlantı/paylaşım aşamasına göre metinleri ve görünür eylemleri günceller. |
| [desktop/chrome-session-extension/selected-document.mjs](../desktop/chrome-session-extension/selected-document.mjs) | Seçilmiş görünür belgeyi işaretler ve doğrular. İlgili akışta sınırlandırılmış metin okumayı veya gözden geçirilen Google sorgusuna yönlendirmeyi uygular. |
| [desktop/chrome-session-extension/session-worker.mjs](../desktop/chrome-session-extension/session-worker.mjs) | Chrome tarafında seçimin, eşleştirmenin, belge kimliğinin ve bekleyen sorgu onayının yaşam döngüsünü yönetir. |
| [desktop/chrome-session-extension/worker.mjs](../desktop/chrome-session-extension/worker.mjs) | MV3 servis worker girişidir. Gerçek Chrome API’sini ve yerel bağlantı işlevini oturum worker’ına bağlar. |

### `desktop/personal-browser/` · 14 dosya

| Dosya | Görevi |
|---|---|
| [desktop/personal-browser/README.md](../desktop/personal-browser/README.md) | Kişisel tarayıcı hedefleri için seçim, eşleştirme ve isteğe bağlı okuma prototiplerinin farklı paketlerini ve kabul sınırlarını belgeler. |
| [desktop/personal-browser/extension-adapter.mjs](../desktop/personal-browser/extension-adapter.mjs) | Geliştirme amaçlı WebExtension adaptöründe sekme denetleyicisini sayfa okumasına bağlar. Desteklenmeyen yazma eylemlerini reddeder. |
| [desktop/personal-browser/extension-core.mjs](../desktop/personal-browser/extension-core.mjs) | Tarayıcı seçimi, HTTPS kaynağı, etkin sekme ve seçim iptali için Chrome/Firefox’tan bağımsız durum mantığını taşır. |
| [desktop/personal-browser/page-operations.mjs](../desktop/personal-browser/page-operations.mjs) | Tarayıcının izole sayfa bağlamına aktarabildiği işlemleri tanımlar. Paketlenmiş okuyucu burada sınırlandırılmış görünür metin okuma yolunu kullanır. |
| [desktop/personal-browser/popup-pairing.mjs](../desktop/personal-browser/popup-pairing.mjs) | Kullanıcı seçimi onayladığında yerel durum portunu açar ve sekme, odak veya popup ömrü değişince seçimi iptal eder. |
| [desktop/personal-browser/popup.html](../desktop/personal-browser/popup.html) | Sekme kimliği ve kaynağının paylaşılmasına yönelik seçim, onay ve iptal düğmelerini barındırır. |
| [desktop/personal-browser/popup.mjs](../desktop/personal-browser/popup.mjs) | Paketin tarayıcı/kaynak politikasını seçme popup’ına bağlar ve durum değişikliklerini HTML alanlarına yazar. |
| [desktop/personal-browser/review-background.mjs](../desktop/personal-browser/review-background.mjs) | Geliştirme amaçlı okuma incelemesinin arka plan girişidir. Paket politikasını ve mevcut tarayıcı API’sini inceleme akışına iletir. |
| [desktop/personal-browser/review-entry.mjs](../desktop/personal-browser/review-entry.mjs) | Okuma incelemesi oturumunu kurar. Kurulum başarısız olduğunda sonraki port bağlantılarını güvenli biçimde kapatır. |
| [desktop/personal-browser/review-page.mjs](../desktop/personal-browser/review-page.mjs) | İzole sayfa bağlamında seçili belgeyi işaretler, aynı belge kaldığını denetler ve izinli görünür metni çıkarır. |
| [desktop/personal-browser/review-popup.html](../desktop/personal-browser/review-popup.html) | Tek seferlik sekme okumasını Türkçe açıklayan, Seç, Uygula ve İptal denetimleri olan inceleme ekranıdır. |
| [desktop/personal-browser/review-popup.mjs](../desktop/personal-browser/review-popup.mjs) | Seçim ve okuma aşamasına göre popup durumunu Türkçe gösterir ve kullanıcı eylemlerini açık porta iletir. |
| [desktop/personal-browser/review-session.mjs](../desktop/personal-browser/review-session.mjs) | Seçilen belgenin ve kullanıcı onayının aynı okuma isteğine ait kalmasını sağlayan inceleme oturumunu yönetir. |
| [desktop/personal-browser/tab-events.mjs](../desktop/personal-browser/tab-events.mjs) | Sekme değişimi, silinmesi, gezinme ve pencere odağı değişikliklerini izleyip geçerliliği biten seçimi geri çeker. |

### `desktop/personal-browser/chrome-pair/` · 6 dosya

| Dosya | Görevi |
|---|---|
| [desktop/personal-browser/chrome-pair/manifest.json](../desktop/personal-browser/chrome-pair/manifest.json) | İsteğe bağlı okuma içeren Chrome eşleştirme eklentisinin MV3 izinlerini, site izin istemini, popup’ını ve worker’ını bildirir. |
| [desktop/personal-browser/chrome-pair/pair.html](../desktop/personal-browser/chrome-pair/pair.html) | Profil bağlama, mevcut site için okuma yetkisi isteme ve isteğe bağlı bağlantı tanılama kontrollerini sunar. |
| [desktop/personal-browser/chrome-pair/pair.mjs](../desktop/personal-browser/chrome-pair/pair.mjs) | Tanılama formundaki tek kullanımlık kodu native messaging yardımcısına iletir ve eşleştirme sonucunu kullanıcıya gösterir. |
| [desktop/personal-browser/chrome-pair/read-worker.mjs](../desktop/personal-browser/chrome-pair/read-worker.mjs) | Bağlı profil ve etkinleştirilen site için seçili sekmeyi doğrular, yerel istekleri ve sınırlandırılmış okuma yanıtını yönetir. |
| [desktop/personal-browser/chrome-pair/site-policy.mjs](../desktop/personal-browser/chrome-pair/site-policy.mjs) | İzin verilebilen HTTPS sitelerini ve etkin sekmeyi doğrular, profilde etkinleştirilen site kayıtlarını okur. |
| [desktop/personal-browser/chrome-pair/site-popup.mjs](../desktop/personal-browser/chrome-pair/site-popup.mjs) | Popuptaki profil bağlama ve mevcut site okumasını açıp kapatma düğmelerini tarayıcı izinleriyle ilişkilendirir. |

### `desktop/native-browser/` · 8 dosya

| Dosya | Görevi |
|---|---|
| [desktop/native-browser/chrome-pair.m](../desktop/native-browser/chrome-pair.m) | macOS için derlenen Objective-C yardımcıdır. Chrome native messaging eşleştirmesi ve derleme kipine bağlı yerel kimlik denetimi/okuma iletişimini yürütür. |
| [desktop/native-browser/desktop-read-launcher.m](../desktop/native-browser/desktop-read-launcher.m) | Amaçla sınırlandırılmış başlatıcıdır. Beklenen macOS uygulama imajını ve imzasını doğrular, açtığı GUI sürecinin kimliğini gözetir. |
| [desktop/native-browser/launch-contract.md](../desktop/native-browser/launch-contract.md) | Okuyucu için başlatıcı, GUI, yardımcı ve paket yerleşimi arasındaki macOS kimlik sözleşmesini ve hangi derlemelerde geçerli olduğunu açıklar. |
| [desktop/native-browser/launch-identity.h](../desktop/native-browser/launch-identity.h) | Yerel bileşenlerin paylaştığı macOS süreç kimliği, imza ve başlatıcı doğrulama tanımlarını içerir. |
| [desktop/native-browser/launcher-parent.plist](../desktop/native-browser/launcher-parent.plist) | Başlatıcı için macOS imzalama politikasında beklenen üst süreç kimliğini launchd olarak tanımlar. |
| [desktop/native-browser/read-review-host.mjs](../desktop/native-browser/read-review-host.mjs) | Doğrulanmış yerel port üzerinden seçilen sekmeye özgü, kullanıcı onaylı tek okuma aracını sunar ve dönen metni sınırlar. |
| [desktop/native-browser/review-local-channel.mjs](../desktop/native-browser/review-local-channel.mjs) | Okuma incelemesinin iki yerel ucu arasında karşılıklı TLS kullanan soket bağlantısı kurar, bağlantı ve temizleme ömrünü yönetir. |
| [desktop/native-browser/selection-port.mjs](../desktop/native-browser/selection-port.mjs) | Native messaging akışından sekme seçimini veya iptalini okur. Tarayıcıyı, izinli kaynağı ve sekme kimliğini doğrulayarak seçim olayını bildirir. |

### `desktop/native-tabs/` · 3 dosya

| Dosya | Görevi |
|---|---|
| [desktop/native-tabs/gui.plist](../desktop/native-tabs/gui.plist) | İsteğe bağlı yerel sekme denetimi derlemesinde Electron GUI için kullanılan macOS imza yetkilerini tanımlar. |
| [desktop/native-tabs/protected-install.h](../desktop/native-tabs/protected-install.h) | Yerel sekme yardımcısının beklediği korumalı kurulum yolunun sahiplik ve erişim özelliklerini denetler. |
| [desktop/native-tabs/tab-agent.m](../desktop/native-tabs/tab-agent.m) | Doğrulanmış GUI için tek kullanımlık macOS aracısıdır. Pakete derlenen sekme işlemini OSAKit ile yürütür ve kanal kapandığında işlemi sonlandırır. |

### `desktop/ui/` · 3 dosya

| Dosya | Görevi |
|---|---|
| [desktop/ui/index.html](../desktop/ui/index.html) | Vite’ın ürettiği ve Electron’un yüklediği HTML belgesi. Derlenmiş renderer.js ile style.css dosyalarına başvurur. |
| [desktop/ui/renderer.js](../desktop/ui/renderer.js) | React ekranlarını, DOM denetleyicisini ve kullanılan arayüz bağımlılıklarını birleştiren üretilmiş JavaScript paketi. |
| [desktop/ui/style.css](../desktop/ui/style.css) | Tailwind çıktısı ile içe aktarılan global ve bileşen stillerinin birleştiği, uygulamanın yüklediği üretilmiş CSS. |

## Runtime dosyaları

`src/` kökündeki 130 dosya işlevine göre gruplandı. Alt dizinlerdeki 101 dosya kendi klasörünün altında listelenir.

### src/ · Çalışma zamanı, komut girişi ve proje bağlamı · 22 dosya

| Dosya | Görevi |
|---|---|
| [src/cli.ts](../src/cli.ts) | Komut satırının giriş noktasıdır. Argümanları, profili, sağlayıcıyı ve çalışma dizinini çözüp etkileşimli oturumu veya seçilen komutu başlatır. |
| [src/agent.ts](../src/agent.ts) | Sağlayıcıya isteği gönderir, dönen araç çağrılarını model sırasıyla işler, gerekli izinleri sorar ve sonuçları sonraki tura taşır. |
| [src/runtime.ts](../src/runtime.ts) | Oturumu oluşturma ve sürdürme, kullanıcı girdisi, çalışma olayları, onay istekleri, iptal ve kapanış için ortak uygulama API’sini sağlar. |
| [src/shared-runtime.ts](../src/shared-runtime.ts) | Birden fazla istemcinin aynı çalışma zamanına bağlanmasını, etkin çalışmayı izlemesini ve sınırlı olay kuyrukları üzerinden güncelleme almasını yönetir. |
| [src/runtime-observation.ts](../src/runtime-observation.ts) | Oturum kimliğinden etkin çalışmanın izleme tutamacını alır. Çalışmayı zaten başlatmış olan istemci sahipliği korur. |
| [src/runtime-redaction.ts](../src/runtime-redaction.ts) | Kalıcı kayıtlara ya da sunuma giden metindeki tanınan hassas kalıpları maskeler. Parçalara bölünen akışları da işler. |
| [src/diagnostics.ts](../src/diagnostics.ts) | Çalışma süresi, iptal durumu, sağlayıcı hata sınıfları ve araç çağrıları için bellekte sınırlı tanı özetleri tutar. |
| [src/config.ts](../src/config.ts) | Dragons yapılandırma dosyasının yerini bulur, okur, doğrular ve günceller. Sağlayıcı seçimleriyle yürütme, tarayıcı ve masaüstü ayarlarını kapsar. |
| [src/version.ts](../src/version.ts) | Kurulu paketin package.json dosyasındaki sürümü doğrular ve DRAGONS_VERSION olarak dışarı verir. |
| [src/profiles.ts](../src/profiles.ts) | Etkin profili ve profile ait yapılandırma, beceri, oturum gibi verilerin depolama yollarını yönetir. |
| [src/profile-usage.ts](../src/profile-usage.ts) | Sağlayıcının bildirdiği token toplamlarını derler, çalışma ve bot kullanım olaylarını profil kapsamında sınırlı biçimde kaydeder. |
| [src/reasoning-preferences.ts](../src/reasoning-preferences.ts) | Profilin yedek sağlayıcı ve modele göre akıl yürütme ayarlarını sağlayıcı kayıt sistemine bağlar, değişen seçimleri yapılandırmaya işler. |
| [src/retry.ts](../src/retry.ts) | Sağlayıcı hatalarını türlerine ayırır ve tekrar denenebilir istekleri sınırlı sayıda yeniden gönderir. |
| [src/context-budget.ts](../src/context-budget.ts) | Karakter bütçesi aşıldığında bağlamın en yeni bölümünü tutar ve eksilttiği bölümün yerine açık bir işaret ekler. |
| [src/advisory-context.ts](../src/advisory-context.ts) | Proje bilgisi, seçilen beceriler, bellek, plan ve varsa oturumun aktarılan geçmişini model isteğinin bağlam bütçesine yerleştirir. |
| [src/project-context.ts](../src/project-context.ts) | Çalışma alanındaki proje talimatlarını, Git durumunu ve depo yapısı bilgisini bulup model için okunabilir bağlama dönüştürür. |
| [src/repository-intelligence.ts](../src/repository-intelligence.ts) | Paket bildirimi, paket yöneticisi, çalışma alanı paketleri, mevcut komutlar ve Git göstergesinden depo özeti çıkarır. |
| [src/platform-path.ts](../src/platform-path.ts) | Yolları hedef işletim sisteminin kurallarıyla birleştirir ve araçlarda gösterilecek göreli yolları taşınabilir biçime çevirir. |
| [src/desktop-appearance.ts](../src/desktop-appearance.ts) | Electron ana süreci ile arayüzün paylaştığı görünüm sözleşmesidir. Tema, ölçek, yazı tipi, panel düzeni, hareket ve diğer tercihlerin varsayılanlarını ve geçerli değerlerini tanımlar. |
| [src/slash-commands.ts](../src/slash-commands.ts) | Eğik çizgiyle başlayan komutların adlarını ve yardım metinlerini bir arada tutarak kullanıcıya gösterilecek yardım listesini üretir. |
| [src/slash-choices.ts](../src/slash-choices.ts) | Komut menüleri için sağlayıcı, oturum açma ve diğer seçim seçeneklerini hazırlar ve bunları seçim yapan arayüze sunar. |
| [src/.DS_Store](../src/.DS_Store) | macOS Finder’ın bu klasörün görünümü için tuttuğu ikili üstveri dosyasıdır. |

### src/ · Kod, dosya ve araç işlemleri · 26 dosya

| Dosya | Görevi |
|---|---|
| [src/tools.ts](../src/tools.ts) | Dosya okuma, arama, yazma, yama ve komut çalıştırma gibi araçları oluşturur. Dosya işlemlerinde çalışma alanı sınırını, komutlarda süre ve çıktı sınırlarını uygular. |
| [src/tool-catalog.ts](../src/tool-catalog.ts) | Bir çalışmaya ait araçları dizinler. Liste büyüdüğünde temel araçları görünür tutar, diğerlerinin arama ve açıklama üzerinden keşfedilmesini sağlar. |
| [src/tool-mutation-warning.ts](../src/tool-mutation-warning.ts) | Kısmen başarısız yazma işlemlerinde etkilenmiş olabilecek yolları ve geri alma kapsamını kullanıcıya gösterilecek uyarıya dönüştürür. |
| [src/programmatic-tool.ts](../src/programmatic-tool.ts) | Sınırlı sayıda araç adımını bildirimsel biçimde yorumlar. Bir adımın çıktısı sonraki adımın girdisi olabilir ve çağrılar çalışma zamanından geçer. |
| [src/apply-patch.ts](../src/apply-patch.ts) | Birleşik diff biçimini ayrıştırır, hedef dosya ve bağlam satırlarını doğrular ve yazma öncesi her dosyanın yeni içeriğini hazırlar. |
| [src/change-review.ts](../src/change-review.ts) | Çalışmadan önceki Git durumunu araçların bildirdiği değişikliklerle karşılaştırarak bu çalışmaya ait dosyaları ve diff özetini çıkarır. |
| [src/checkpoint.ts](../src/checkpoint.ts) | Oturum sırasında izlenebilen dosya değişikliklerinin bellekteki geri alma noktalarını yönetir ve bunları sorgulayan yerel komutları işler. |
| [src/checkpoint-operation-patch.ts](../src/checkpoint-operation-patch.ts) | Doğrulanmış önceki ve sonraki dosya içeriklerinden, tamamlanan işlem için arayüzde gösterilecek satır farklarını ve eksik kapsam bilgisini üretir. |
| [src/checkpoint-structural-fs.ts](../src/checkpoint-structural-fs.ts) | Dosya oluşturma, değiştirme ve silme işlemleri için önceki durumu ve işlem kaydını tutar. Seçilen değişiklikleri geri almadan önce güncel durumu doğrular. |
| [src/checkpoint-win32.ts](../src/checkpoint-win32.ts) | Geri alma altyapısındaki dosya tanıtıcısı işlemlerini platforma uyarlar ve varsa Windows’un yerel güvenli dosya erişimi uygulamasını kullanır. |
| [src/read-only-git.ts](../src/read-only-git.ts) | Okuma amaçlı Git komutlarını ortak bir yoldan çalıştırır, depo tanımlı harici yardımcıları ve filtreleri devre dışı bırakır, isteğe bağlı indeks yazımını bastırır. |
| [src/worktree.ts](../src/worktree.ts) | Açıkça istenen yalıtılmış Git çalışma ağacını ve dalını oluşturur veya aynı depoya kayıtlı bir kardeş çalışma ağacını seçer. |
| [src/symbol-navigation.ts](../src/symbol-navigation.ts) | Desteklenen kaynak dosyalarındaki işlev, sınıf ve diğer sembolleri satır numarasıyla çıkarır, çalışma alanında ad ve sözdizimsel referans arar. |
| [src/test-intelligence.ts](../src/test-intelligence.ts) | İlgili kaynak dosyasına, depodaki test dosyalarına ve paket yöneticisine bakarak çalıştırılabilecek test komutlarını önerir. |
| [src/lsp-approval.ts](../src/lsp-approval.ts) | Dil sunucusunun çalıştırılabilir dosyasını, argümanlarını ve incelenecek belgeyi kullanıcıya gösterilecek onay kapsamına dönüştürür. |
| [src/lsp-diagnostics.ts](../src/lsp-diagnostics.ts) | Onaylanmış belge için yapılandırılmış dil sunucusunu ayrı bir süreçte başlatır ve sınırlı tanı mesajlarını toplar. |
| [src/artifacts.ts](../src/artifacts.ts) | attach_file aracını oluşturur. Çalışma alanındaki normal bir dosyanın doğrulanmış bilgilerini ve sınırlı önizlemesini yerel ek olarak sunar. |
| [src/inline-context.ts](../src/inline-context.ts) | Kullanıcının açık dosya, klasör, diff, görsel ve URL başvurularını ayrıştırır ve desteklenen içeriği yeni model isteğine hazırlar. |
| [src/inline-context-url.ts](../src/inline-context-url.ts) | Açıkça eklenen URL’nin hedefini denetler ve kabul edilen genel HTTPS adresinden bağlam metnini boyut sınırıyla alır. |
| [src/clipboard-image.ts](../src/clipboard-image.ts) | Kullanıcı panodaki görseli açıkça eklediğinde işletim sisteminin pano aracı üzerinden boyutu sınırlı bir PNG okur. |
| [src/document-extraction.ts](../src/document-extraction.ts) | PDF, Office, OpenDocument ve EPUB belgelerinden sınırlı metin çıkarır. Arşiv tabanlı biçimleri yerel olarak açar ve uygun PDF’lerde OCR yolunu da kullanabilir. |
| [src/document-ocr.ts](../src/document-ocr.ts) | OCR gerektiğinde Tesseract’a sayfanın PNG verisini standart girdiden verir ve tanınan metni sınırlı çıktı olarak döndürür. |
| [src/notebook-extraction.ts](../src/notebook-extraction.ts) | Jupyter defterini ayrıştırarak hücrelerin kaynak metnini alır, yürütme çıktılarını ve defter üstverisini dışarıda bırakır. |
| [src/image-generation.ts](../src/image-generation.ts) | Görsel sağlayıcısından gelen PNG’yi biçim ve boyut açısından denetler ve yazma onayıyla çalışma alanının kökünde yeni bir dosyaya kaydeder. |
| [src/image-generation-tool.ts](../src/image-generation-tool.ts) | Görsel üretme ve dosyaya yazma işlemini generate_image adıyla çalışma zamanının WRITE yetkilendirmesine bağlar. |
| [src/lifecycle-hooks.ts](../src/lifecycle-hooks.ts) | Ana uygulamanın belirlediği yaşam döngüsü olaylarını kayıtlı araçlarla eşleştirir ve çalışmadan önce sabit tetikleyici yapılandırmasını doğrular. |

### src/ · Yürütme ortamları, tarayıcı, ağ ve ses · 22 dosya

| Dosya | Görevi |
|---|---|
| [src/execution-backend.ts](../src/execution-backend.ts) | Komut yürütme bileşenlerinin ortak istek ve sonuç tiplerini, çalışma dizini, iptal, zaman aşımı ve çıktı sınırlarını tanımlar. |
| [src/execution-backend-factory.ts](../src/execution-backend-factory.ts) | Ana uygulamadaki yürütme ayarına göre Docker, SSH veya Singularity uygulamasını hazırlar ve gerekli yolları çözer. |
| [src/docker-execution-backend.ts](../src/docker-execution-backend.ts) | Komutları ana uygulamanın seçtiği Docker imajında çalıştırır, çalışma alanını bağlar ve tamamlanan veya iptal edilen konteyneri temizler. |
| [src/ssh-execution-backend.ts](../src/ssh-execution-backend.ts) | Komutu ana uygulamanın yapılandırdığı SSH hedefindeki eşlenmiş çalışma dizininde çalıştırır, süreyi ve dönen çıktıyı sınırlar. |
| [src/singularity-execution-backend.ts](../src/singularity-execution-backend.ts) | Linux’ta mevcut Apptainer veya Singularity yürütücüsü ve önceden seçilmiş yerel imajla komutu yalıtılmış bir süreçte çalıştırır. |
| [src/host-egress.ts](../src/host-egress.ts) | Ana uygulamanın önceden tanımladığı HTTPS hizmetine onaylanan JSON verisini gönderen aracı oluşturur ve hizmet kimlik bilgisini çağrı anında çözer. |
| [src/browser-automation.ts](../src/browser-automation.ts) | Yalıtılmış tarayıcı için gezinme, görünür metni okuma, tıklama, alan doldurma ve ekran görüntüsü araçlarını sürücü sözleşmesine bağlar. |
| [src/configured-browser-tools.ts](../src/configured-browser-tools.ts) | Tarayıcı özelliği etkinleştirildiğinde yapılandırmadan sürücü ve araç listesini kurar, oturum kapanırken tarayıcının kaynaklarını serbest bırakır. |
| [src/isolated-browser-launcher.ts](../src/isolated-browser-launcher.ts) | Sabitlenmiş imajla Chromium konteynerini başlatır ve stdio köprüsü, çıkış vekili ve konteynerin yaşam döngüsünü yönetir. |
| [src/isolated-browser-driver.ts](../src/isolated-browser-driver.ts) | Yalıtılmış Chromium’a CDP üzerinden bağlanır ve denetlenen sayfa işlemlerini tarayıcı araçlarının beklediği sürücü biçiminde uygular. |
| [src/browser-cdp-socket.ts](../src/browser-cdp-socket.ts) | Hazır köprü akışı üzerinden CDP mesajlarını taşımak için WebSocket çerçevelerini kodlar ve çözer. |
| [src/browser-stdio-bridge.ts](../src/browser-stdio-bridge.ts) | Konteynerin standart girdi ve çıktısında birden çok bağlantıyı taşır, Chromium’un yerel CDP bağlantısına ve vekil kanalına erişim sağlar. |
| [src/browser-egress-proxy.ts](../src/browser-egress-proxy.ts) | Yalıtılmış tarayıcıdan izin verilen hedeflere yönelik CONNECT isteklerini özel bir Unix soketinde karşılayan çıkış vekilini kurar. |
| [src/computer-use.ts](../src/computer-use.ts) | Ana uygulamanın sunduğu masaüstü sürücüsünü pencere ve öğe araçlarına bağlar. İşlem öncesinde hedef pencereyi, güncel görünümü ve gerekli onayı denetler. |
| [src/web-research.ts](../src/web-research.ts) | Etkinleştirildiğinde Brave veya Tavily ile web araması ve genel HTTPS sayfalarından kaynak adresiyle birlikte metin çıkarma araçlarını sağlar. |
| [src/specialized-search.ts](../src/specialized-search.ts) | Ana uygulamanın sağladığı kimlik bilgisiyle X API v2 üzerinde güncel herkese açık gönderileri arar ve metinleri kaynak bağlantılarıyla döndürür. |
| [src/mcp-client.ts](../src/mcp-client.ts) | MCP sunucularının stdio veya HTTP bağlantılarını kurar, ilan edilen araçları sınırlar içinde keşfeder ve çalışma zamanına birer araç olarak sunar. |
| [src/mcp-credential-store.ts](../src/mcp-credential-store.ts) | Uzak MCP bağlantılarının bearer token değerlerini profil ve sunucu kapsamına bağlı olarak işletim sisteminin kimlik bilgisi deposunda yönetir. |
| [src/voice.ts](../src/voice.ts) | Ses verisi ve metin sınırlarını doğrular, yazıya çevirme, ses sentezi ve açık onayla mikrofon kaydı için sağlayıcıdan bağımsız hizmeti kurar. |
| [src/voice-microphone.ts](../src/voice-microphone.ts) | Önceden seçilmiş FFmpeg yürütücüsüyle macOS AVFoundation mikrofonundan tek seferlik, süre ve boyut sınırı olan ses kaydı alır. |
| [src/voice-mode.ts](../src/voice-mode.ts) | Uyandırma sözcüğünü tanır ve sesli oturumda kaydetme, yazıya çevirme, yanıt alma ve isteğe bağlı seslendirme adımlarını yürütür. |
| [src/voice-operations.ts](../src/voice-operations.ts) | Ses hizmetindeki her işleme, mikrofon onayı ve kaydı dahil, zaman aşımı ve dışarıdan iptal uygulanmasını sağlar. |

### src/ · Oturumlar, geçmiş ve bellek · 16 dosya

| Dosya | Görevi |
|---|---|
| [src/session-store.ts](../src/session-store.ts) | Oturum kayıtlarını, mesajları, sağlayıcı devam durumunu ve organizasyon bilgisini doğrular. Oturumları dosyada saklar ve eşzamanlı değişiklikleri düzenler. |
| [src/session-title.ts](../src/session-title.ts) | Başlık metnini doğrular, otomatik başlığı konuşmadan türetir ve elle verilmiş başlıkların korunmasını sağlar. |
| [src/session-project-memberships.ts](../src/session-project-memberships.ts) | Oturumların proje etiketlerine atamalarını kaydeder ve tam mesaj geçmişini okumadan belirli projelerdeki oturumların bulunmasını sağlar. |
| [src/session-search.ts](../src/session-search.ts) | Tamamlanan araç gözlemlerini kayda hazırlar ve sınırlı oturum geçmişi üzerinde geçici bir arama dizini oluşturur. |
| [src/session-conversation-recovery.ts](../src/session-conversation-recovery.ts) | Tarayıcı okuma oturumunun sağlayıcı ve modeli eşleştiğinde son kullanıcı ve asistan mesajlarından maskelenmiş bir konuşma ön eki oluşturur. |
| [src/chat-presentation-contracts.ts](../src/chat-presentation-contracts.ts) | Sohbet mesajı üstverisini, başlığın kaynağını, belirli mesaja kadar dallandırma isteklerini ve işlem farklarının arayüzde kullanılacak biçimini doğrular. |
| [src/session-snapshot-contracts.ts](../src/session-snapshot-contracts.ts) | Oturum geçmişini önizleme ve yeni oturuma çatallama isteklerinin, seçimin, geçici doğrulama kimliğinin, sonuçların ve veri sınırlarının ortak sözleşmesini tanımlar. |
| [src/session-snapshot-display-contracts.ts](../src/session-snapshot-display-contracts.ts) | Aktarılan geçmişin masaüstünde gösterilecek özetini ve konuşma yanıtına eklenen görünüm verisinin boyut ve alanlarını doğrular. |
| [src/session-snapshot-context.ts](../src/session-snapshot-context.ts) | Aktarılan mesajları talimatlardan ayrı bir geçmiş bloğuna dönüştürür. Bütçeye sığan en yeni satırları ve eksiltilen miktarı hesaplar. |
| [src/session-snapshot-owner.ts](../src/session-snapshot-owner.ts) | Oturum dosyalarının ve dizinlerinin kimliğini doğrular. Yeni oturum kaydını önceden var olan bir kaydın üzerine yazmadan yayımlar. |
| [src/session-snapshot-service.ts](../src/session-snapshot-service.ts) | Seçilmiş geçmişten sınırlı ve maskelenmiş bir önizleme hazırlar, ardından geçerli seçim ve tek kullanımlık doğrulamayla yeni oturumu oluşturur. |
| [src/session-learning-owner.ts](../src/session-learning-owner.ts) | Beceri kullanımı kaydını oturum dosyasına bağlarken okuma, kilitli güncelleme ve tamamlama için ayrılan kaydın sahipliğini doğrular. |
| [src/session-loop.ts](../src/session-loop.ts) | Bir oturumun düzenli veya boşta kaldığında tetiklenen zamanlayıcısını yönetir ve bir önceki tur sürerken yeni tur başlatılmasını engeller. |
| [src/session-loop-runtime.ts](../src/session-loop-runtime.ts) | Oturum zamanlayıcısını mevcut oturum bağlamını koruyan, araçları kısıtlanmış çalışma zamanı çağrısına bağlar. |
| [src/memory.ts](../src/memory.ts) | Kullanıcı veya proje kapsamındaki bellek kayıtlarını saklar, metin eşleşmesiyle ilgili kayıtları seçer ve onaya sunulacak bellek önerilerini hazırlar. |
| [src/external-memory.ts](../src/external-memory.ts) | Belirli bir bellek kaydının dış sağlayıcıyla paylaşılmasını veya dış sağlayıcıdan silinmesini, o kayıt ve hedef için alınmış ayrı bir onaya bağlar. |

### src/ · Planlar, alt ajanlar ve zamanlanmış çalışmalar · 25 dosya

| Dosya | Görevi |
|---|---|
| [src/plan.ts](../src/plan.ts) | Oturuma bağlı görev ağacını, önkoşulları, durumları ve değişiklik geçmişini yönetir. Hazır görevleri sıralar ve planı düzenleyen araçları sunar. |
| [src/orchestration.ts](../src/orchestration.ts) | Planın seçilen, önkoşulları tamamlanmış adımlarını uygun yerel, paralel veya arka plan yürütücüsüne verir ve sonuçları plana işler. |
| [src/subagent-model.ts](../src/subagent-model.ts) | Alt ajan için seçilen sağlayıcı ve model bilgisini ayrıştırıp doğrular. |
| [src/subagents.ts](../src/subagents.ts) | Yeni model örneği ve çalışma alanıyla sınırlı okuma araçlarıyla araştırma yapan tek bir alt ajanı çağıran aracı oluşturur. |
| [src/parallel-subagents.ts](../src/parallel-subagents.ts) | Bağımsız araştırmaları sınırlı eşzamanlılıkla yeni alt ajanlara dağıtır ve raporları tek bir araç sonucunda birleştirir. |
| [src/mixture-of-agents.ts](../src/mixture-of-agents.ts) | Farklı modellerden salt okunur bağımsız aday yanıtları alır ve bunları araç kullanmayan bir sentez modeline iletir. |
| [src/background-tasks.ts](../src/background-tasks.ts) | Yalnız süreç belleğinde yaşayan arka plan görevlerinin başlamasını, sınırlı raporlarını, durumunu ve iptalini yönetir. |
| [src/persistent-background-jobs.ts](../src/persistent-background-jobs.ts) | Arka plan görevlerinin sınırlı kayıtlarını dosyalarda saklar. Başlatma, durum izleme, iptal ve açıkça istenen sürdürme işlemlerini koordine eder. |
| [src/effectful-background-jobs.ts](../src/effectful-background-jobs.ts) | Arka planda değişiklik yapacak araç çağrılarını süreli ve çağrıya özgü yetkilerle sınırlar. Kalıcı bir işe devam edilirken yetkiyi yeniden doğrular. |
| [src/persistent-job-rename.ts](../src/persistent-job-rename.ts) | Kalıcı iş kaydının atomik olarak değiştirilmesi sırasında Windows dosya paylaşım çakışmalarını sınırlı yeniden denemelerle karşılar. |
| [src/batch-queue.ts](../src/batch-queue.ts) | Profil ve çalışma alanı başına toplu görev kuyruğunu, görev sahipliğini ve ilerleme kayıtlarını dosyada saklar. |
| [src/batch-runner.ts](../src/batch-runner.ts) | Toplu kuyruktaki görevleri sırayla, her biri için yeni model ve yerleşik okuma araçlarıyla çalıştırır, sonucu kuyruğa kaydeder. |
| [src/cron-schedule.ts](../src/cron-schedule.ts) | Beş alanlı UTC cron ifadesini ayrıştırır ve belirtilen zamandan sonra gelen ilk eşleşen dakikayı hesaplar. |
| [src/cron-scheduler.ts](../src/cron-scheduler.ts) | Tek seferlik veya yinelenen görevleri oluşturur, duraklatır ve zamanı gelen görevi çalıştırmadan önce ilgili zaman dilimini kalıcı olarak ayırır. |
| [src/cron-store.ts](../src/cron-store.ts) | Zamanlanmış görevlerin profil ve çalışma alanına ait dosyalarını, revizyon denetimlerini ve yazma kilidini yönetir. |
| [src/cron-runner.ts](../src/cron-runner.ts) | Zamanlanmış görevi sabit çalışma alanında, ilgili beceriyi yeniden doğrulayarak yerleşik salt okunur araçlarla çalıştırır. |
| [src/persistent-goals.ts](../src/persistent-goals.ts) | Kalıcı bir hedefin ölçütünü, süre ve tur bütçesini, durum geçişlerini ve açıkça başlatılan bir sonraki turu yönetir. |
| [src/persistent-goal-store.ts](../src/persistent-goal-store.ts) | Kalıcı hedefleri çalışma alanına ayrılmış bir dizinde, revizyon denetimi ve sahiplik kilidiyle saklar. |
| [src/persistent-goals-runtime.ts](../src/persistent-goals-runtime.ts) | Hedefin bir turunu çalışma zamanının yerleşik okuma araçlarına bağlar ve tamamlanma kararını ana uygulamanın doğrulamasına bırakır. |
| [src/persistent-goal-service.ts](../src/persistent-goal-service.ts) | Oturumun hedef ekleme, listeleme, çalıştırma, duraklatma ve tamamlama komutlarını ilgili hedef yöneticisine bağlar. |
| [src/kanban.ts](../src/kanban.ts) | Kalıcı Kanban panosundaki görevleri, durumları, önkoşulları, devir ve işçi sahipliklerini çalışma alanı bazında yönetir. |
| [src/kanban-worker.ts](../src/kanban-worker.ts) | Bir işçinin tek görevi üstlenmesini, kendisine verilen yürütücüyü çağırmasını ve sonucu panoya bildirmesini sağlar. |
| [src/kanban-worker-entry.ts](../src/kanban-worker-entry.ts) | Kanban işçi sürecinin girişidir. Seçilen profilin sağlayıcısını ve okuma araçlarını işçi içinde kurar. |
| [src/kanban-worker-process.ts](../src/kanban-worker-process.ts) | Bir Kanban görevi için ayrı işçi sürecini sabit giriş noktasından başlatır, iptal ve süre sınırını izler. |
| [src/kanban-worker-lane.ts](../src/kanban-worker-lane.ts) | Kullanıcının belirlediği sıradaki Kanban görevlerinin hazır ve birbirine uygun olduğunu kontrol edip bunları ayrı işçi süreçlerinde sırayla çalıştırır. |

### src/ · Beceriler ve eklentiler · 19 dosya

| Dosya | Görevi |
|---|---|
| [src/skills.ts](../src/skills.ts) | Kullanıcı ve proje kapsamındaki beceri belgelerini keşfeder, içerik ve kimliklerini doğrular ve etkin becerileri model isteği için birleştirir. |
| [src/skill-management.ts](../src/skill-management.ts) | Kullanıcı becerilerini oluşturur, doğrular, düzenler, arşivler ve siler. İçeriği değiştiren araçları WRITE onayına bağlar. |
| [src/skill-hub.ts](../src/skill-hub.ts) | Ana uygulamanın seçtiği yerel beceri kataloglarını listeler ve sürümü ile içerik özeti doğrulanmış becerilerin kurulmasını, güncellenmesini veya kaldırılmasını sağlar. |
| [src/extension-management.ts](../src/extension-management.ts) | Profilin Skills Hub isteklerini doğrulanmış yerel envanter ve kurulum işlemlerine yönlendirir, hataları ortak sonuç biçimine çevirir. |
| [src/extension-management-contracts.ts](../src/extension-management-contracts.ts) | Skills Hub için listeleme, önizleme, kurma, güncelleme ve kaldırma komutlarının hedef, revizyon, boyut ve sonuç şemalarını doğrular. |
| [src/skill-context-inclusion.ts](../src/skill-context-inclusion.ts) | Model isteğine gerçekten giren beceri sürümlerini çalışma sonucuyla ilişkilendirir ve öğrenme kaydının aynı sonucu bir kez kullanabilmesini sağlar. |
| [src/skill-curator.ts](../src/skill-curator.ts) | Kullanılan becerilerin kapsam, içerik özeti, sayı ve tarihlerini kaydeder, bunlardan bakım, birleştirme ve arşiv önerileri çıkarır. |
| [src/skill-learning.ts](../src/skill-learning.ts) | Profilin iznine ve kaydedilmiş kullanım bilgisine göre beceri kullanımını, bakım önerilerini ve bu önerilerle ilgili işlemleri yönetir. |
| [src/skill-learning-storage.ts](../src/skill-learning-storage.ts) | Öğrenme izni, sürüm ve kullanım kayıtlarını profil deposunda doğrular, okur, yazar ve saklama süresine göre ayıklar. |
| [src/skill-learning-contracts.ts](../src/skill-learning-contracts.ts) | Beceri öğrenme istekleri, hedefleri, önerileri, durum yanıtları ve bunların sınırları için ortak veri sözleşmelerini tanımlar ve denetler. |
| [src/skill-learning-inventory.ts](../src/skill-learning-inventory.ts) | Kullanıcı ve proje becerilerini tarar. Öğrenme hizmetine her becerinin kapsamını, kimliğini ve sürümü belirleyen içerik özetini verir. |
| [src/skill-learning-session.ts](../src/skill-learning-session.ts) | Oturumda saklanan taslak veya kesinleşmiş beceri kullanımı kaydının veri yapısını ve geçerli alanlarını tanımlar. |
| [src/skill-learning-commit.ts](../src/skill-learning-commit.ts) | Başarılı çalışmada gerçekten kullanılan becerileri kaydedilmiş oturuma bağlar, kaydın bütünlüğünü doğrular ve yarım kalmış aktarımı yeniden deneyebilir. |
| [src/plugins.ts](../src/plugins.ts) | Eklenti manifestlerini doğrular, yerel eklentileri keşfeder ve ana uygulamanın kaydettiği araç fabrikalarından o çalışma için EXECUTE onaylı araçlar oluşturur. |
| [src/plugin-catalog.ts](../src/plugin-catalog.ts) | Projede incelenmiş eklentilerin sabit katalog bilgilerini tutar ve onaylanan sürümlerin profil içinde kurulumunu, etkinliğini ve araç listesini yönetir. |
| [src/plugin-storage.ts](../src/plugin-storage.ts) | Kurulu eklenti dosyalarını ve etkinleştirme bilgisini okur veya yazar. Dosya kimliği, dizin ve içerik boyutu denetimlerini burada toplar. |
| [src/plugin-management.ts](../src/plugin-management.ts) | Profilin eklenti yönetimi isteklerini kataloğa bağlar ve etkin eklentilerin araçlarını bir çalışma için mevcut araçlarla birleştirir. |
| [src/plugin-management-contracts.ts](../src/plugin-management-contracts.ts) | Eklenti listesi, ayrıntı, kurulum ve etkinlik değişiklikleri ile arayüze sunulan katkılar için istek ve sonuç biçimlerini doğrular. |
| [src/store-mutation-lock.ts](../src/store-mutation-lock.ts) | Profil deposuna yapılan değişiklikleri kilit dosyasıyla sıraya alır ve başka bir işlem kilidi tutuyorsa bunu çağırana bildirir. |

### src/cli/ · 24 dosya

| Dosya | Görevi |
|---|---|
| [src/cli/batch-commands.ts](../src/cli/batch-commands.ts) | /batch girdisinden görev listesi, çalıştırma sınırı, kuyruk kimliği ve revizyonu çıkarır. Listeleme, çalıştırma ve kurtarma için ayrı komutlar üretir. |
| [src/cli/commands.ts](../src/cli/commands.ts) | Komut satırı argümanlarını doğrular ve CLI girişine türü belirlenmiş komutlar verir. Sağlayıcı seçimi ve alt komutların ayrıştırılması buradan geçer. |
| [src/cli/cron-commands.ts](../src/cli/cron-commands.ts) | Profil ve çalışma alanına ait zamanlanmış görevlerin oluşturulmasını ve yönetimini, zamanlayıcının ön planda çalışmasını ve kapanışını koordine eder. |
| [src/cli/cron-startup-linux.ts](../src/cli/cron-startup-linux.ts) | Zamanlayıcının sonraki kullanıcı girişinde başlayabilmesi için kullanıcıya ait systemd servis birimini yönetir. |
| [src/cli/cron-startup-windows.ts](../src/cli/cron-startup-windows.ts) | Zamanlayıcının kullanıcı oturumuyla açılması için Windows kayıt defterindeki HKCU Run girdisini yönetir. |
| [src/cli/cron-startup.ts](../src/cli/cron-startup.ts) | Oturum açılışında zamanlayıcı başlatma işlemini işletim sistemine yönlendirir. macOS için kullanıcıya ait launchd LaunchAgent tanımını yönetir. |
| [src/cli/desktop-launch.ts](../src/cli/desktop-launch.ts) | Çalıştırılabilir girişin terminalde mi Desktop’ta mı açılacağını seçer. Desktop başlatıldığında ana süreçten ayrı bir dosya tanıtıcısı üzerinden hazır olma bilgisini alır. |
| [src/cli/goal-commands.ts](../src/cli/goal-commands.ts) | /goal komutundaki hedefi, tamamlanma ölçütünü, son tarihi ve tur bütçesini ayrıştırıp oturuma bağlı kalıcı hedef isteği üretir. |
| [src/cli/kanban-commands.ts](../src/cli/kanban-commands.ts) | /kanban ile kart ekleme, atama, bağımlılık, ilerleme, devir ve worker komutlarını ayrıştırır. Pano üzerindeki yönetim işlemlerini çağırıp sonucu metne dönüştürür. |
| [src/cli/line-input.ts](../src/cli/line-input.ts) | Etkileşimli terminalde Node readline ile satır düzenleme, komut seçimi ve iptal sunar. Borudan gelen girdiyi satır satır okur. |
| [src/cli/memory-commands.ts](../src/cli/memory-commands.ts) | Kullanıcı veya proje belleğinin kapsamını çözer. Kayıtları listeleme, öneri yönetimi ve belleği istem bağlamına alma işlemlerini terminale bağlar. |
| [src/cli/mixture-commands.ts](../src/cli/mixture-commands.ts) | /moa girdisindeki soruyu, iki ila dört aday sağlayıcıyı ve yanıtları birleştirecek sağlayıcıyı doğrular. |
| [src/cli/model-picker.ts](../src/cli/model-picker.ts) | Sağlayıcı, model ve desteklenen akıl yürütme düzeyini kademeli bir menüyle seçtirir. Seçimin yapılandırmaya nasıl aktarılacağını tanımlar. |
| [src/cli/plan-commands.ts](../src/cli/plan-commands.ts) | Oturumun görev planını listeler ve düzenler. /plan ile bağımlılık, üst görev ve durum değişikliklerini, yürütülebilir adımların gösterimini yönetir. |
| [src/cli/plugins-command.ts](../src/cli/plugins-command.ts) | CLI eklenti komutlarını yönetim servisine çevirir. Kurma, güncelleme, kaldırma ve etkinlik değişikliklerinde onay ile beklenen sürüm durumunu taşır. |
| [src/cli/secret-input.ts](../src/cli/secret-input.ts) | API anahtarını etkileşimli terminalden ayrı bir okuyucuyla alır. Girdi yankısını ve iptal sonrasında terminal kipinin geri yüklenmesini yönetir. |
| [src/cli/selection-menu.ts](../src/cli/selection-menu.ts) | Klavye tuşlarını menü satırı seçme, geri dönme veya iptal etme sonucuna çevirir. Seçili satır ile görünür menü metnini üretir. |
| [src/cli/session-snapshot-command.ts](../src/cli/session-snapshot-command.ts) | Bir oturumdan yeni sohbet kopyası çıkarmak için kaynak anlık görüntüsünü önizler, seçili sağlayıcı ve modelle onaylar, işlemin sonucunu bildirir. |
| [src/cli/skill-authoring-command.ts](../src/cli/skill-authoring-command.ts) | Kullanıcı veya proje beceri belgesini oluşturma, düzenleme, arşivleme ve silme komutlarını işler. Değişikliklerde hedef dosyayı ve beklenen içeriği denetler. |
| [src/cli/skills-commands.ts](../src/cli/skills-commands.ts) | Erişilebilir kullanıcı ve proje becerilerini listeler, içeriklerini gösterir ve oturumda etkinleştirilen becerileri kaydeder. |
| [src/cli/skills-hub-command.ts](../src/cli/skills-hub-command.ts) | Paketlenmiş beceri kataloğunda listeleme, ayrıntı, kurulum, güncelleme ve kaldırma işlemlerini terminalden yönetir. |
| [src/cli/skills-learning-command.ts](../src/cli/skills-learning-command.ts) | Beceri kullanımını ve öğrenme önerilerini terminalde gösterir. İnceleme, reddetme, arşivleme veya öğrenme durumunu değiştirme taleplerini onayla işler. |
| [src/cli/voice-commands.ts](../src/cli/voice-commands.ts) | Ses dosyasını yazıya aktarma, metni seslendirme, mikrofondan dinleme ve sınırlı turlu sesli konuşma komutlarını uygun ses servisine bağlar. |
| [src/cli/voice-playback.ts](../src/cli/voice-playback.ts) | Üretilen sesi macOS’ta geçici dosyadan ön planda oynatır. İptal edildiğinde oynatıcıyı ve geçici veriyi temizler. |

### src/desktop/ · 44 dosya

| Dosya | Görevi |
|---|---|
| [src/desktop/app-launch.ts](../src/desktop/app-launch.ts) | Belirlenmiş macOS uygulamalarını açma, seçiciden uygulama seçme ve çalışma alanını VS Code’da açma işlemlerini tek çağrılık onay isteyen araçlara dönüştürür. |
| [src/desktop/batch-service.ts](../src/desktop/batch-service.ts) | Masaüstü için profil ve çalışma alanına bağlı görev kuyruğunu yönetir. Çalıştırma ve kurtarma onaylarını geçerli oturuma, modele ve revizyona bağlar. |
| [src/desktop/bot-service.ts](../src/desktop/bot-service.ts) | Profilin bot tanımlarını doğrular, kaydeder ve siler. Seçilen botun modeli, talimatları ve becerileriyle bir oturum başlatır. |
| [src/desktop/bridge.ts](../src/desktop/bridge.ts) | Renderer’dan gelen komutların biçim ve boyutunu denetler, host işlemlerine yönlendirir. Oturum ve çalıştırma sahipliğini, onay yanıtlarını ve olay iletimini izler. |
| [src/desktop/chat-prefix-service.ts](../src/desktop/chat-prefix-service.ts) | Bir konuşmada seçilen mesaj dahil o noktaya kadarki geçmişi önizler ve bundan yeni oturum oluşturur. Eski mesaj kimliklerini ve tekrarlanan istekleri de işler. |
| [src/desktop/chrome-read-grants.ts](../src/desktop/chrome-read-grants.ts) | Chrome okuma iznini site kökeni, alıcı sağlayıcı/model, profil ve çalışma alanıyla ilişkilendirir. Saklanan izinleri kontrol eder ve geri alır. |
| [src/desktop/chrome-read-tools.ts](../src/desktop/chrome-read-tools.ts) | Kullanıcının paylaştığı Chrome belgesini seçme ve izinle okuma araçlarını tanımlar. Desteklenen paylaşım akışında kullanıcı incelemesiyle Google arama isteği de sunar. |
| [src/desktop/cron-service.ts](../src/desktop/cron-service.ts) | Desktop’tan tek seferlik veya dönemsel görev ekleme, duraklatma, tetikleme ve yeniden denemeyi yönetir. Çalıştırma geçmişini özetler. |
| [src/desktop/git-review.ts](../src/desktop/git-review.ts) | Ortak salt okunur Git katmanından değişiklik durumunu, dosya farkını, dalları ve worktree listesini alıp Desktop panellerine uygun veriye dönüştürür. |
| [src/desktop/host.ts](../src/desktop/host.ts) | Masaüstü ana süreci için modeli, profili, çalışma alanını, runtime’ı ve yerel servisleri bir araya getirir. UI’ın kullanacağı yerel kontrolleri bağlı runtime ile eşler. |
| [src/desktop/kanban-service.ts](../src/desktop/kanban-service.ts) | Desktop pano komutlarını, işçi başlatmayı ve kilit kurtarmayı yönetir. İşçi işlemleri için bekleyen onayı host tarafında saklar. |
| [src/desktop/knowledge-service.ts](../src/desktop/knowledge-service.ts) | Bellek ve beceri belgelerini kart veya ayrıntı olarak sunar. Kullanıcı ve proje kapsamında oluşturma, okuma, revizyon kontrollü düzenleme ve silme sağlar. |
| [src/desktop/local-controls.ts](../src/desktop/local-controls.ts) | Profil seçimi, oturum ve beceri listeleri, hesap girişi ve API anahtarı yuvalarını yöneten host işlevlerini köprüye bağlar. |
| [src/desktop/mac-chrome-driver.ts](../src/desktop/mac-chrome-driver.ts) | macOS otomasyonu üzerinden Chrome’un ön penceresindeki uygun sekmeleri okur, seçilen sekmeye geçer ve değişimden sonraki etkin sekmeyi doğrular. |
| [src/desktop/mac-tab-chat.ts](../src/desktop/mac-tab-chat.ts) | Sohbet çalıştırmasına özel Chrome sekme listesi ve seçim araçlarını kurar. Seçim kimliklerinin ömrünü ve kullanıcı onayını yönetir. |
| [src/desktop/mixture-service.ts](../src/desktop/mixture-service.ts) | Birden çok modelden aday yanıt ve ayrı bir modelden sentez alınacak çalıştırmayı hazırlar. Sağlayıcı seçimini çözümleyip host onayından sonra yürütür. |
| [src/desktop/model-catalogue.ts](../src/desktop/model-catalogue.ts) | Statik veya keşfedilmiş model listesini Desktop için kimlik, görünen ad, kaynak ve kullanılabilir akıl yürütme düzeylerine dönüştürür. |
| [src/desktop/owned-computer-driver.ts](../src/desktop/owned-computer-driver.ts) | Dragons’ın kendi Kanban görünümündeki erişilebilir hedefleri yakalar ve izinli tıklamaları bu görünüme iletir. Ana sürecin sağladığı pencereye bağlıdır. |
| [src/desktop/persistent-goal-service.ts](../src/desktop/persistent-goal-service.ts) | Ortak kalıcı hedef servisini ve komut tipini Desktop adlarıyla yeniden dışa aktarır. CLI ve Desktop aynı uygulamayı kullanır. |
| [src/desktop/plugin-ui.ts](../src/desktop/plugin-ui.ts) | Eklentinin bildirdiği panel, üst çubuk veya durum metni, vurgu rengi ve yerleşim önerisini manifest ve izin verilen değerlerle doğrular. |
| [src/desktop/provider-connections.ts](../src/desktop/provider-connections.ts) | Yerel yapılandırma ve kimlik bilgisi durumundan, sağlayıcı bağlantı kartları için anlık durum üretir. Sunucu sağlığı veya kota ölçümü yapmaz. |
| [src/desktop/session-loop-service.ts](../src/desktop/session-loop-service.ts) | Bağlı Desktop oturumu için süreç içi, salt okunur tekrarlama zamanlayıcısını başlatır ve durdurur. Kullanıcı etkinliğini takip eder. |
| [src/desktop/session-service.ts](../src/desktop/session-service.ts) | Çalışma alanına bağlı sohbet dökümlerini listeler ve okur. Başlık, etiket, düzenleme bilgisi, beceri seçimi ve oturum silme işlemlerini yönetir. |
| [src/desktop/session-snapshot.ts](../src/desktop/session-snapshot.ts) | Desktop’ta oturum kopyalama servisini pencere bağlantısına ve profil politikasına bağlar. İzinli model seçimini ve anlık görüntü onayının ömrünü kontrol eder. |
| [src/desktop/settings-service.ts](../src/desktop/settings-service.ts) | Profil ayarlarını okur ve kaydeder. Görünüm, model, yedek sağlayıcı ve alt ajan seçimlerini IPC girdisinden kalıcı yapılandırmaya kadar doğrular. |
| [src/desktop/skills-learning.ts](../src/desktop/skills-learning.ts) | Beceri öğrenme yönetimini Desktop penceresine bağlar. Bir pencerenin hangi inceleme ve onay kayıtlarını kullanabileceğini takip eder. |
| [src/desktop/statistics-contracts.ts](../src/desktop/statistics-contracts.ts) | Özet, proje ve bağlam sorguları için Desktop ile istatistik okuyucusu arasındaki veri tiplerini tanımlar. Metriklerin ölçüm durumunu sayısal değerden ayrı taşır. |
| [src/desktop/statistics-memberships.ts](../src/desktop/statistics-memberships.ts) | Profildeki oturum kayıtlarından proje üyeliklerini okur ve önbelleğe alır. İstatistik listelerine gösterime uygun proje etiketleri sağlar. |
| [src/desktop/statistics-sample.ts](../src/desktop/statistics-sample.ts) | İşaretlenmiş demo profili için sabit örnek etkinlik, token ve sıralama verilerini üretir. Grafikteki örnek ölçümlerin kaynağıdır. |
| [src/desktop/statistics-service.ts](../src/desktop/statistics-service.ts) | Profil kullanımını ve oturum üyeliklerini özet, sıralama, proje ve bağlam ölçümlerine dönüştürür. Uzun listelerde sayfalama uygular. |
| [src/desktop/update-appimage.ts](../src/desktop/update-appimage.ts) | Linux AppImage adayını manifest ve dosya özetiyle yeniden doğrular. Etkin sürümün değişimini, sağlık kontrolünü ve gerektiğinde geri almayı koordine eder. |
| [src/desktop/update-controller.ts](../src/desktop/update-controller.ts) | Host tarafında güncelleme denetimi, hazırlama, iptal ve kapanış durumlarını takip eder. Arayüze yalnız işlemin durumunu sunar. |
| [src/desktop/update-health-worker.ts](../src/desktop/update-health-worker.ts) | Güncelleme adayını yalıtılmış bir alt süreçte sağlık kontrolü kipinde çalıştırır. Süre, çıktı ve sonlanma sınırlarını uygular. |
| [src/desktop/update-health.ts](../src/desktop/update-health.ts) | Özel sağlık kontrolü açılış argümanını tanır. Kontrol sürecine geçici bir ana dizin ve sınırlı ortam değişkenleri sağlar. |
| [src/desktop/update-macos-decode.ts](../src/desktop/update-macos-decode.ts) | macOS paketindeki ZIP32 kayıtlarını boyut sınırları ve bütünlük denetimleriyle çözer. Info.plist içinden paket kimliği, sürüm ve çalıştırılabilir dosya adını okur. |
| [src/desktop/update-macos-lifecycle.ts](../src/desktop/update-macos-lifecycle.ts) | Geçici bir laboratuvar dizininde macOS güncelleme devrini, durum günlüğünü ve kurtarmayı yönetir. Kapsamı kaynakta deneysel olarak tanımlanmıştır. |
| [src/desktop/update-macos-preflight.ts](../src/desktop/update-macos-preflight.ts) | Güncelleme öncesi macOS paket imzasını, dosya sistemi ve kurulum yolunun özelliklerini host politikası ve sabit sistem araçlarıyla denetler. |
| [src/desktop/update-macos.ts](../src/desktop/update-macos.ts) | macOS uygulama paketini denetim için geçici dizine hazırlar. Arşiv yollarını ve bağlantıları doğrular. Etkinleştirme girişi bu sürümde desteklenmiyor. |
| [src/desktop/update-transaction.ts](../src/desktop/update-transaction.ts) | Güncelleme adayını, etkin paketi ve yedeği kilit ile işlem günlüğü altında değiştirir. Sağlık onayı gelmezse önceki duruma dönebilir. |
| [src/desktop/update-transport.ts](../src/desktop/update-transport.ts) | Güvenilen kaynaktan güncelleme manifestini ve paketi indirir. Adres, boyut ve iptal denetimlerinden sonra paketi doğrulama ve hazırlamaya verir. |
| [src/desktop/update.ts](../src/desktop/update.ts) | Ed25519 imzalı manifesti doğrular, paketin boyut ve SHA-256 özetini kontrol eder ve hazırlama alanına yazar. Varsayılan üretim güncelleme politikası kapalıdır. |
| [src/desktop/voice-service.ts](../src/desktop/voice-service.ts) | Kullanıcı onayı ve mikrofon izniyle 10 saniyelik kayıt alır, sesi yazıya çevirir ve düzenlenebilir sohbet taslağı döndürür. |
| [src/desktop/workspace-browser.ts](../src/desktop/workspace-browser.ts) | Çalışma alanındaki dizinleri listeler, seçilen dosya için boyut sınırına tabi metin veya görüntü önizlemesi üretir. |
| [src/desktop/workspace.ts](../src/desktop/workspace.ts) | Masaüstü için varsayılan çalışma klasörünü hazırlar. Host tarafından verilen başlangıç argümanı ve klasör seçimi üzerinden kullanılacak dizini belirler. |

### src/provider/ · 19 dosya

| Dosya | Görevi |
|---|---|
| [src/provider/anthropic.ts](../src/provider/anthropic.ts) | Anthropic Messages protokolündeki metin ve araç kullanımı bloklarını ajan olaylarına çevirir. Devam eden konuşma geçmişini sınırlar ve doğrular. |
| [src/provider/api-key-auth.ts](../src/provider/api-key-auth.ts) | API anahtarlarını profil ve sağlayıcı için en fazla sekiz adlandırılmış yuvada yönetir. Çalıştırma için anahtar seçimini ve geçici bekleme durumunu izler. |
| [src/provider/builtins.ts](../src/provider/builtins.ts) | Yerleşik altı sağlayıcının model fabrikalarını, yeteneklerini ve kimlik bilgisi gereksinimlerini kayda ekler. |
| [src/provider/codex-auth.ts](../src/provider/codex-auth.ts) | ChatGPT aboneliği için cihazla OAuth girişini, erişim bilgilerinin yenilenmesini, giriş durumunu ve çıkışı koordine eder. |
| [src/provider/codex-models.ts](../src/provider/codex-models.ts) | ChatGPT hesabından kullanılabilir model listesini keşfeder. Görünen model ve akıl yürütme bilgisini doğrular ve kimlik kapsamına bağlı bir önbellek tutar. |
| [src/provider/codex.ts](../src/provider/codex.ts) | ChatGPT aboneliğinin Codex Responses akışını okur. Sunucu olaylarını metne, araç çağrısına ve sonraki turda kullanılacak devam durumuna dönüştürür. |
| [src/provider/compatibility.ts](../src/provider/compatibility.ts) | Sağlayıcı HTTP ve protokol hatalarını ortak nedenlere sınıflar. İsteğin hangi aşamada kesildiğini izleyerek tanılama ve yedek model kararlarına veri sağlar. |
| [src/provider/credential-store.ts](../src/provider/credential-store.ts) | ChatGPT oturum bilgileri için işletim sisteminin kimlik deposunu ve eski yerel kayıt biçimini kapsüller. Eski kayıttan geçişi ve yeni girişle değiştirmeyi yönetir. |
| [src/provider/fallback.ts](../src/provider/fallback.ts) | Yeni bir konuşmanın ilk uygun isteği başarısız olduğunda yedek sağlayıcı/modeli deneyebilir. Oturumun model kimliğini değişimle birlikte günceller. |
| [src/provider/gemini.ts](../src/provider/gemini.ts) | Gemini streamGenerateContent yanıtında metin parçaları, işlev çağrıları ve kullanım sayılarını ayrıştırır. Sonraki isteğin konuşma geçmişini kurar. |
| [src/provider/local.ts](../src/provider/local.ts) | Ollama benzeri yerel modelleri anahtarsız OpenAI uyumlu Chat Completions protokolüne bağlar. Yerel adaptörün konuşma devam durumunu ayrı tanımlar. |
| [src/provider/model-catalogue.ts](../src/provider/model-catalogue.ts) | Yerleşik sağlayıcıların statik model listelerini ve kimlik denetimini tanımlar. Yapılandırılmış ve varsayılan modeli seçim listesine dahil eder. |
| [src/provider/model-discovery.ts](../src/provider/model-discovery.ts) | Dinamik model keşfinin sonucunu, veri kaynağını ve görünürlüğü tanımlar. Keşfedilen model bilgisinden desteklenen akıl yürütme düzeylerini çıkarır. |
| [src/provider/openai-image-generation.ts](../src/provider/openai-image-generation.ts) | OpenAI görsel üretimi çağrısını ortak ImageGenerator arayüzüne uyarlar. Yanıt boyutu ve dönen görsel verisini denetler. |
| [src/provider/openai-voice.ts](../src/provider/openai-voice.ts) | OpenAI’ın yazıya dönüştürme ve ses sentezi uçlarını ortak ses sağlayıcısına bağlar. Model, içerik türü ve yanıt boyutunu kontrol eder. |
| [src/provider/openai.ts](../src/provider/openai.ts) | OpenAI SDK’nın Responses API akışından metin ve araç çağrıları üretir. Araç sonuçlarını ve önceki yanıt kimliğini sonraki isteğe aktarır. |
| [src/provider/openrouter.ts](../src/provider/openrouter.ts) | OpenRouter Chat Completions olay akışından parçalı metin ve işlev çağrılarını birleştirir. Konuşma sırasını ve devam geçmişini doğrular. |
| [src/provider/reasoning.ts](../src/provider/reasoning.ts) | Her modelin desteklediği akıl yürütme düzeylerini tanımlar. Kaydedilen tercihleri doğrular ve OpenAI istek biçimine çevirir. |
| [src/provider/registry.ts](../src/provider/registry.ts) | Sağlayıcı tanımlarını doğrular ve kaydeder. İstek başına uygun model örneğini oluşturmak ve yetenek bilgisine ulaşmak için ortak giriş noktasıdır. |

### src/remote/ · 5 dosya

| Dosya | Görevi |
|---|---|
| [src/remote/client.ts](../src/remote/client.ts) | Yerel HTTP taşımasına kimliği doğrulanmış bağlantı açar. Komutları sıra numarasıyla gönderir ve sunucudan gelen olay akışını tüketir. |
| [src/remote/dashboard.ts](../src/remote/dashboard.ts) | Loopback servisinin /dashboard sayfasını ve tarayıcı betiğini içerir. Gömülü CSS’li koyu HTML arayüzünde bağlantı, oturum, MCP durumu, etkinlik ve onaylar yer alır. |
| [src/remote/event-types.ts](../src/remote/event-types.ts) | Runtime olaylarından hangilerinin uzak istemciye Server-Sent Events üzerinden aktarılabileceğini listeler. |
| [src/remote/runtime.ts](../src/remote/runtime.ts) | Uzak istemciyi CLI, TUI veya Desktop’ın kullanabileceği runtime arayüzüne uyarlar. Oturum olaylarını kuyruklar, çalıştırma sonuçlarını ve onay sahipliğini izler. |
| [src/remote/server.ts](../src/remote/server.ts) | Loopback HTTP sunucusunda bağlantı, oturum, komut ve olay akışı uçlarını sağlar. Tarayıcı için /dashboard HTML’ini ve betiğini de buradan sunar. |

### src/terminal/ · 2 dosya

| Dosya | Görevi |
|---|---|
| [src/terminal/banner.ts](../src/terminal/banner.ts) | Terminal açılışında gösterilen Unicode blok harfli DRAGON başlığını, ejderha çizimini ve mottosunu metin sabitleri olarak tutar. |
| [src/terminal/renderer.ts](../src/terminal/renderer.ts) | Satır tabanlı CLI için ANSI renkleri, altın-kırmızı açılış çizimi, 120 ms aralıklı etkinlik göstergesi, araç simgeleri ve onay çerçevesi üretir. TTY dışı çıkış için sade metin kullanır. |

### src/tui/ · 7 dosya

| Dosya | Görevi |
|---|---|
| [src/tui/confirmation-input.ts](../src/tui/confirmation-input.ts) | Tam ekran terminalde yerel yönetim işlemleri için kullanıcının “yes” yazıp Enter’a basmasını bekler. Escape veya iptalle bekleyen onayı kapatır. |
| [src/tui/controller.ts](../src/tui/controller.ts) | Runtime oturumu ve olaylarından sohbet, araç etkinliği, bekleyen onay ve çalışma durumunu üretir. TUI komutlarını, gönderimi ve iptali koordine eder. |
| [src/tui/input.ts](../src/tui/input.ts) | Terminalden gelen karakterleri, kaçış dizilerini ve yapıştırılan veriyi ekleme, silme, gezinme veya iptal gibi giriş eylemlerine çevirir. |
| [src/tui/local-commands.ts](../src/tui/local-commands.ts) | Profil, giriş, oturum, beceri ve eklenti gibi yerel eğik çizgi komutlarını tam ekran terminalle ilgili servislere bağlar. |
| [src/tui/screen.ts](../src/tui/screen.ts) | Konuşma veya etkinlik panelini, taslağı, seçimleri ve onay alanını terminalin satır/sütun ölçüsüne yerleştirir. Unicode karakter genişliğini ve kaydırma konumunu hesaba katar. |
| [src/tui/secret-input.ts](../src/tui/secret-input.ts) | Tam ekran TUI’da API anahtarı için ayrı bir girdi alanı sağlar. Ekranda yıldız gösterir ve girilen değeri sohbet taslağından ayrı tutar. |
| [src/tui/terminal.ts](../src/tui/terminal.ts) | Tam ekran terminal döngüsünü işletir. Ham girdi, yeniden boyutlandırma, değişen satırların ANSI ile çizimi ve çıkışta terminal kipinin geri yüklenmesi bu dosyadadır. |
