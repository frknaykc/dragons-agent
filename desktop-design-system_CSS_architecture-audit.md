# Desktop Design System & CSS Architecture Audit

## A. Yönetici özeti

**Genel değerlendirme:** Desktop uygulamasında belirgin bir tasarım sistemi mevcut. Token tanımları, tema paletleri, ortak kontroller, ekran yerleşimleri ve bağımsız belgelerin üretimi birbirinden ayrılmış. İncelenen kaynaklar, geniş çaplı bir CSS yeniden yazımını veya bütün sabit değerlerin token’a dönüştürülmesini gerekçelendirmiyor.

Başlıca güçlü yönler:

- `foundation.css`, ortak tasarım değerleri için belirgin bir merkez.
- Tema paletleri `appearance.ts` içinde tanımlanıyor; `AppearanceEffects.tsx` bunları kök CSS değişkenlerine uyguluyor.
- Ortak kontroller `components/ui/` ile `ui-controls.css` arasında açık bir bileşen/stil sözleşmesi kullanıyor.
- Ana pencere ve bağımsız belgeler aynı foundation, kontrol ve durum stillerini paylaşıyor.
- Erişilebilir odak, reduced-motion ve forced-colors kuralları mevcut.
- Panel ölçümleri, SVG geometrisi ve dekoratif efekt hesapları genel tasarım token’larından ayrılmış.
- `desktop/ui/style.css` ve `desktop/style.css` dosyalarının otomatik çıktı olduğu **build kaynaklarından doğrulandı**.

Doğrulanmış sorunlar çoğunlukla düşük önem seviyesinde:

1. Snapshot bildiriminde mevcut spacing token’larının doğrudan sayılarla tekrarlanması.
2. Statistics odak katmanında mevcut layer token’ının doğrudan sayıyla tekrarlanması.
3. İki ortak bileşende belgelenen motion ölçeğinin dışında sabit süreler bulunması.
4. README’nin semantic renk eşlemesinin sahibini güncel kaynakla uyumsuz göstermesi.

**Yüksek önem seviyesinde doğrulanmış bir görsel veya mimari hata saptanmadı.** Bu ifade, uygulamanın bütün görsel durumlarının doğrulandığı anlamına gelmez.

### Denetimin tamamlanma durumu

Bu çalışma geniş bir **salt okunur kaynak denetimidir**, ancak istenen kapsamın tamamının kapandığını söyleyemem:

- Bütün hardcoded kullanımların bağlamsal olarak sınıflandırıldığı eksiksiz occurrence dökümü tamamlanmadı.
- Bütün token’ların bütün tüketicilerini kapsayan eksiksiz kullanım matrisi tamamlanmadı.
- Repo genelindeki dolaylı görsel kaynakların tamamının keşfedildiği kesinleştirilmedi.
- Çalışan uygulama, computed style, ekran görüntüsü ve gerçek portal stacking doğrulaması yapılmadı.
- Build veya test çalıştırılmadı; mevcut üretilmiş dosyaların kaynaklarla güncelliği doğrulanmadı.

Aşağıdaki raporda bu sınırlamalar gizlenmeden, doğrulanmış sonuçlar ile açık kalan konular ayrılmıştır.

**Repo dosyalarında değişiklik yapılmadı.** Başlangıç ve son Git durumlarının tam kayıtları karşılaştırıldı; aynı 760 durum girdisi korundu. Bu karşılaştırma dosya içeriklerinin başlangıç hash envanteri değildir; fakat denetimde yazma, düzenleme, build, formatlama veya kurulum işlemi kullanılmadı.

---

## B. Dosya envanteri

Aşağıdaki tablolarda:

- **Kaynak:** Elle düzenlenen dosya.
- **Çıktı:** Build sürecinin ürettiği dosya.
- Aynı satırda birden fazla dosya yalnızca ortak sorumluluk/bağımlılık taşıdıklarında listelenmiştir.
- Başlangıç listeniz dışındaki kaynaklar **Ek** olarak belirtilmiştir.
- Bu bölüm görsel mimari envanteridir; okunan fakat doğrudan stil sahibi olmayan yardımcı dosyaların listesi J bölümündedir.

### B.1. Tasarım, tema ve CSS kaynakları

CSS yolları aksi belirtilmedikçe `desktop/src/` altındadır.

| Dosya yolu | Tür | Gerçek sorumluluğu | Etkilenen yüzey | Bağımlılıkları | Kaynak / çıktı |
|---|---|---|---|---|---|
| `desktop/design.md` | Markdown | Bileşen sahipliği, token, kontrol, durum ve erişilebilirlik sözleşmesi | Desktop geneli | Gerçek uygulama kaynaklarıyla uyumlu tutulmalı | Kaynak |
| `foundation.css` | CSS | Primitive/semantic değerler, ölçüler, global element kuralları, erişilebilirlik fallback’leri | Ana pencere ve bağımsız belgeler | Tailwind theme işleme | Kaynak |
| `appearance.ts` | TS | Tema paletleri, görünüm draft state’i, açık/koyu mod çözümleme | Ana pencere görünümü | Nanostores, `src/desktop-appearance.ts` | Kaynak |
| `ui-controls.css` | CSS | `data-slot`/variant/size üzerinden ortak kontrol görünümü | Button, input, menü, dialog, switch | Foundation token’ları, ortak bileşen DOM sözleşmesi | Kaynak |
| `ui-states.css` | CSS | Loading, progress, feedback ve toast stilleri | Ortak durum bileşenleri | Foundation token’ları | Kaynak |
| `style.css` | CSS | Ana stil girişi, shell/workspace/chat/composer/inspector yerleşimi | Ana pencere | Tailwind, tw-animate-css, shadcn CSS, foundation/control/state | Kaynak |
| `appearance.css` | CSS | Görünüm ayarları, theme-specific on-signal eşlemesi, font/ölçek/dekorasyon uygulamaları | Appearance, chat ve shell | Runtime root değişkenleri, foundation | Kaynak |
| `settings.css` | CSS | Settings sayfası ve kategori yerleşimi | Settings | Ortak token’lar ve kontroller | Kaynak |
| `bot-editor.css` | CSS | Bot düzenleyici yerleşimi | Bot editor | Ortak token’lar ve kontroller | Kaynak |
| `right-sidebar.css` | CSS | Sağ sidebar ve içindeki bilgi yerleşimleri | Inspector/right sidebar | Ortak token’lar | Kaynak |
| `standalone.css` | CSS | Bağımsız, kaydırılabilir belge girişi ve yüzey yerleşimi | Secret, extension popup, pairing, dashboard belgesi | Tailwind, foundation/control/state, seçilmiş UI kaynakları | Kaynak |
| **Ek:** `shell-surfaces.css` | CSS | Shell yüzeyleri, kenarlık kaldırma ve secondary-navigation inset görünümü | Titlebar, rail, sidebar’lar | Root ve ekran selector’ları, foundation | Kaynak |
| **Ek:** `conversation-activity.css` | CSS | Rich text, tool activity, patch ve conversation detay stilleri | Conversation | Foundation, `@reference "./style.css"` | Kaynak |
| **Ek:** `composer-attachments.css` | CSS | Attachment seçimi ve önizleme yerleşimi | Composer attachment dialog | Foundation | Kaynak |
| **Ek:** `desktop-home.css` | CSS | Başlangıç/karşılama yüzeyi | Desktop entry | Foundation | Kaynak |
| **Ek:** `imported-history.css` | CSS | İçe aktarılmış konuşma sunumu | Imported history | Foundation | Kaynak |
| **Ek:** `knowledge.css` | CSS | Knowledge/memory içerik ve yönetim yerleşimleri | Knowledge panelleri | Foundation | Kaynak |
| **Ek:** `layout.css` | CSS | Layout editor, pane ve terminal yerleşimleri | Workspace düzenleme | Foundation, dinamik layout değişkenleri | Kaynak |
| **Ek:** `library.css` | CSS | Library sayfası, secondary navigation ve içerik düzeni | Library | Navigation/foundation token’ları | Kaynak |
| **Ek:** `management.css` | CSS | Yönetim listeleri ve bot ekranı yerleşimleri | Bots/yönetim | Foundation | Kaynak |
| **Ek:** `navigation-rail.css` | CSS | Ana navigation rail görünümü | Shell | Foundation | Kaynak |
| **Ek:** `pixel-background.css` | CSS | Dekoratif canvas’ın yerleşimi ve katmanı | Chat ve içerik yüzeyleri | Decoration layer token’ı | Kaynak |
| **Ek:** `plugins.css` | CSS | Plugin yönetim ekranına özgü yerleşim | Plugins | Foundation, skills-hub ortak stilleri | Kaynak |
| **Ek:** `provider-settings.css` | CSS | Provider bağlantı/configuration ekranları | Provider Settings | Foundation | Kaynak |
| **Ek:** `schedules.css` | CSS | Schedule listesi, form ve ayrıntı yerleşimleri | Schedules | Foundation | Kaynak |
| **Ek:** `sidebar-sessions.css` | CSS | Session satırları ve sidebar içeriği | Session sidebar | Navigation/foundation token’ları | Kaynak |
| **Ek:** `skills-hub.css` | CSS | Hub yerleşimi ve yerel semantic alias’lar | Skills Hub ve ilgili dialog’lar | Foundation | Kaynak |
| **Ek:** `snapshot-fork.css` | CSS | Snapshot dialog’u ve sonuç bildirimi | Snapshot/fork | Foundation | Kaynak |
| **Ek:** `statistics.css` | CSS | Dashboard, grafik, heatmap ve yerel grafik renkleri | Statistics | Foundation, Recharts tüketicileri | Kaynak |
| **Ek:** `tools-gallery.css` | CSS | Tool katalog kartları ve sayfa yerleşimi | Tools gallery | Foundation | Kaynak |
| **Ek:** `window-titlebar.css` | CSS | Draggable titlebar ve native kontrol boşlukları | Ana pencere | Foundation, Electron pencere geometrisi | Kaynak |
| **Ek:** `workspace-navigation.css` | CSS | Workspace içi navigation ve panel başlıkları | Workspace | Foundation/navigation token’ları | Kaynak |

### B.2. Tema, yerleşim ve dinamik stil uygulayıcıları

| Dosya yolu | Tür | Gerçek sorumluluğu | Etki | Bağımlılıkları | Durum |
|---|---|---|---|---|---|
| `desktop/src/AppearanceEffects.tsx` | TSX | Root palette/font/zoom değişkenleri, appearance dataset’leri; dekoratif pet SVG’leri | Ana pencere | `appearance.ts`, `appearance.css`, React | Kaynak |
| `desktop/src/AppearanceSettings.tsx` | TSX | Görünüm kontrolleri ve tema örnekleri | Appearance | State, ortak UI, theme palette’leri | Kaynak |
| `src/desktop-appearance.ts` | TS | Görünüm veri modeli, varsayılanlar, sınırlar ve parse kuralları | Persist edilen görünüm davranışı | Runtime veri sözleşmesi | Kaynak |
| `desktop/src/preferences.ts` | TS | Görünüm/layout tercihleri ve state bağlantıları | Ana pencere | Appearance/runtime bridge | Kaynak |
| `desktop/src/layout.ts` | TS | Grid template ve pane koordinatlarını CSS custom property olarak üretme | Workspace ve layout preview | Layout modeli, React CSSProperties | Kaynak |
| `desktop/src/PanelResize.tsx` | TSX | Ölçülen panel genişliğini root değişkenine yazma | Sidebar/inspector | Resizable panel bileşenleri | Kaynak |
| `desktop/src/Workspace.tsx` | TSX | Workspace bileşimi, scrollbar gutter ölçümü | Chat/composer/paneller | Layout, presentation, ortak UI | Kaynak |
| `desktop/src/PixelBackground.tsx` | TSX | Canvas lifecycle, görünürlük ve motion seçimi | Dekoratif arka plan | Appearance, çizim motoru | Kaynak |
| `desktop/src/pixel-background.ts` | TS | Canvas geometri, renk ve alpha hesapları | Pixel dekorasyonu | Canvas API | Kaynak |
| `desktop/src/dragon-flight.ts` | TS | Dekoratif dragon davranış/geometri verileri | Dekorasyon | Sunum kodu | Kaynak |

### B.3. Ekran ve kompozisyon kaynakları

Bu tabloda TSX dosyalarının sorumluluğu **ekran kompozisyonudur**; ortak kontrol görünümünün tamamını bu dosyalar sahiplenmez.

| `desktop/src/` altındaki dosya | Gerçek sorumluluğu / yüzey | Temel görsel bağımlılık | Durum |
|---|---|---|---|
| `main.tsx` | React girişi ve ana CSS importları | `DesktopEntry`, `style.css`, `shell-surfaces.css` | Kaynak |
| `DesktopEntry.tsx` | Başlangıç/proje açma yüzeyi | Titlebar, home CSS, ortak UI | Kaynak |
| `App.tsx` | Uygulama bileşimi | Shell, görünüm ve ekran bileşenleri | Kaynak |
| `Shell.tsx`, `ShellPanels.tsx` | Workspace shell ve panel kompozisyonu | Workspace navigation, ortak UI | Kaynak |
| `NavigationRail.tsx` | Ana ekran geçişleri | Rail CSS, icon token’ları | Kaynak |
| `WindowTitlebar.tsx` | Pencere üst şeridi | Titlebar CSS, ortak button/icon | Kaynak |
| `Chat.tsx` | Mesaj listesi, mesaj aksiyonları | Conversation bileşenleri, ortak UI | Kaynak |
| `ConversationActivity.tsx` | Tool/output/rich-content sunumu | Conversation activity CSS, dialog/code bileşenleri | Kaynak |
| `ConversationChrome.tsx` | Chat çevresindeki toolbar/aksiyonlar | Ortak button/menu/icon | Kaynak |
| `ComposerContext.tsx` | Composer context sunumu | Ortak UI | Kaynak |
| `ComposerAttachmentDialog.tsx` | Attachment dialog’u | Attachment CSS, dialog/input/list kontrolleri | Kaynak |
| `SelectedTextImport.tsx` | Seçili metin import önizlemesi | Dialog ve form kontrolleri | Kaynak |
| `VoiceControl.tsx` | Ses kaydı durum/aksiyon kontrolleri | Button, status ve ikonlar | Kaynak |
| `ImportedHistory.tsx` | İçe aktarılan konuşma görünümü | Imported-history CSS | Kaynak |
| `message-markdown.tsx` | Mesaj Markdown sunumu | Markdown/rich-text bileşimi | Kaynak |
| `Settings.tsx` | Settings sayfası ve alt sayfa yönlendirmesi | Settings CSS, ortak UI | Kaynak |
| `ProviderSettings.tsx` | Provider bağlantı ekranları | Provider CSS, ortak UI | Kaynak |
| `AccountModels.tsx` | Hesap/model seçim ve yönetim kontrolleri | Ortak UI | Kaynak |
| `FallbackSettings.tsx` | Fallback model ayarları | Ortak UI | Kaynak |
| `SubagentSettings.tsx` | Subagent ayarları | Ortak UI | Kaynak |
| `SessionConfiguration.tsx` | Session configuration kontrolleri | Ortak UI | Kaynak |
| `SessionDetails.tsx` | Session ayrıntıları | Ortak UI | Kaynak |
| `ProfileDialog.tsx` | Profil modalı | Dialog ve form kontrolleri | Kaynak |
| `SidebarSessions.tsx` | Session listesi, menüler ve organization dialog’u | Sidebar CSS, dropdown/context menu/dialog | Kaynak |
| `RightSidebar.tsx` | Sağ sidebar navigation ve kompozisyonu | Right-sidebar CSS | Kaynak |
| `InspectorPanels.tsx` | Inspector içeriği | Ortak UI ve global inspector stilleri | Kaynak |
| `WorkspaceCollections.tsx` | Workspace dosya/collection sunumu | Ortak UI, icon token’ları | Kaynak |
| `LayoutEditor.tsx` | Layout preview ve düzenleme modalı | `layout.ts`, layout CSS, dialog | Kaynak |
| `LayoutTerminal.tsx` | Layout içindeki terminal/output sunumu | Layout CSS | Kaynak |
| `Library.tsx` | Library sayfası | Library CSS, ortak UI | Kaynak |
| `Bots.tsx`, `bot-editor.tsx` | Bot listesi ve düzenleyicisi | Management/bot-editor CSS | Kaynak |
| `SchedulesPanel.tsx` | Schedule yönetimi | Schedules CSS | Kaynak |
| `KnowledgePanels.tsx` | Knowledge/memory panelleri | Knowledge CSS | Kaynak |
| `SkillsHubPanel.tsx` | Skills Hub | Skills-hub CSS | Kaynak |
| `SkillsLearningPanel.tsx` | Skill learning sunumu | Ortak UI/knowledge-hub kompozisyonu | Kaynak |
| `PluginsPanel.tsx` | Plugin yönetimi | Skills-hub ve plugins CSS | Kaynak |
| `ToolsGallery.tsx` | Tool katalog ekranı | Tools-gallery CSS | Kaynak |
| `SnapshotFork.tsx` | Snapshot/fork işlemlerinin sunumu | Snapshot-fork CSS, dialog | Kaynak |
| `Statistics.tsx` | Statistics sayfa kompozisyonu | Statistics CSS, grafik bileşenleri | Kaynak |
| `ToastNotifications.tsx` | Bildirim kuyruğunun sunumu | Ortak toast ve state stilleri | Kaynak |

### B.4. Ortak UI ve AI kompozisyonları

`desktop/src/components/ui/` altındaki dosyalar kaynak kod olarak incelendi; `node_modules` içindeki kütüphane dosyalarıyla karıştırılmadı.

| Dosyalar | Gerçek sorumluluğu | Temel bağımlılık | Durum |
|---|---|---|---|
| `button.tsx` | Button variant/size ve Slot composition | Radix Slot, `ui-controls.css` | Kaynak |
| `input.tsx`, `textarea.tsx`, `native-select.tsx`, `input-group.tsx` | Form control DOM/slot sözleşmesi | Ortak control CSS | Kaynak |
| `checkbox.tsx`, `switch.tsx`, `slider.tsx` | Stateful form primitive’leri | Radix, semantic token’lar | Kaynak |
| `toggle.tsx`, `toggle-group.tsx` | Toggle variant ve grup spacing’i | Radix, yerel `--gap` | Kaynak |
| `dialog.tsx`, `alert-dialog.tsx` | Modal/alert modal composition | Radix Portal, overlay/dialog layer’ları | Kaynak |
| `dropdown-menu.tsx`, `context-menu.tsx` | Menüler ve portal/container davranışı | Radix, control CSS | Kaynak |
| `popover.tsx`, `hover-card.tsx`, `tooltip.tsx` | Floating content | Radix, layer/motion token’ları | Kaynak |
| `navigation-menu.tsx` | Navigation menu ve viewport | Radix, utility stiller | Kaynak |
| `tabs.tsx`, `collapsible.tsx` | Tab/disclosure primitive’leri | Radix | Kaynak |
| `calendar.tsx` | Takvim ve gün hücresi sunumu | React Day Picker, button, yerel cell değişkenleri | Kaynak |
| `command.tsx` | Command list/dialog sunumu | cmdk, ortak UI | Kaynak |
| `resizable.tsx` | Resize panel/handle wrapper’ları | react-resizable-panels | Kaynak |
| `card.tsx`, `item.tsx`, `table.tsx` | İçerik kapsayıcıları ve tablo | Semantic utility/token’lar | Kaynak |
| `field.tsx`, `label.tsx` | Form alanı etiket/açıklama kompozisyonu | Ortak UI | Kaynak |
| `badge.tsx`, `avatar.tsx`, `breadcrumb.tsx`, `separator.tsx` | Küçük ortak sunum primitive’leri | Semantic utility/token’lar | Kaynak |
| `alert.tsx`, `empty.tsx` | Feedback ve boş durum sunumu | `ui-states.css` | Kaynak |
| `progress.tsx`, `spinner.tsx`, `skeleton.tsx` | Loading/progress sunumu | State CSS, motion token’ları | Kaynak |
| `toast.tsx` | Toast primitive’leri | Radix Toast, `ui-states.css` | Kaynak |
| `attachment.tsx`, `bubble.tsx`, `message.tsx`, `marker.tsx` | Mesaj ve attachment primitive’leri | Ortak token’lar | Kaynak |
| `message-scroller.tsx` | Mesaj kaydırma ve sona dönme kontrolü | Scroll ölçümleri, button | Kaynak |
| `code-block.tsx` | Kod/output sunumu | Ortak typography ve code stilleri | Kaynak |
| `trace.tsx` | Trace satırı ve disclosure kompozisyonu | Collapsible, icon ve motion utility’leri | Kaynak |
| `chart.tsx` | Responsive grafik kapsayıcısı | Recharts | Kaynak |
| `PROVENANCE.md` | Yerel uyarlamaların kaynak/lisans kaydı | Upstream kaynak bilgileri | Dokümantasyon |
| `components/ai-elements/composer.tsx` | Composer composition | Ortak UI | Kaynak |
| `components/ai-elements/conversation.tsx` | Conversation composition | Message/marker/button | Kaynak |
| `components/ai-elements/operations.tsx` | Tool/patch/operation sunumu | Ortak UI | Kaynak |
| `components/ai-elements/plan.tsx` | Plan görevlerinin sunumu | Trace/badge/icon | Kaynak |
| `components/ai-elements/conditional.tsx` | Koşullu structured-content sunumları | Trace/item/badge/code | Kaynak |
| `components/ai-elements/detail-hint.tsx` | Yardımcı detay/hint sunumu | Ortak UI | Kaynak |

Statistics alt bileşenleri:

| Dosya | Sorumluluk | Bağımlılık |
|---|---|---|
| `statistics/Dashboard.tsx` | Dashboard bölüm kompozisyonları | Ortak UI, statistics CSS |
| `statistics/TokenCharts.tsx` | Token serileri ve proje renk eşlemesi | Recharts, `--stat-*` |
| `statistics/ComparisonBars.tsx` | Karşılaştırma çubukları | Grafik/veri ölçüleri |
| `statistics/CalendarHeatmap.tsx` | Gün hücreleri ve yoğunluk | Statistics CSS, `--day-fill` |
| `statistics/Indicators.tsx` | Gösterge/metric sunumu | Ortak typography ve statistics CSS |
| `statistics/model.ts` | Grafik sunum modelinin hazırlanması | Statistics verisi |

### B.5. Girişler, bağımsız belgeler ve üretim

| Dosya | Tür | Gerçek sorumluluğu | Etki / bağımlılık | Durum |
|---|---|---|---|---|
| `desktop/index.html` | HTML | Ana renderer kaynak girişi | Vite/main.tsx | Kaynak |
| `desktop/main.mjs` | JS | Electron pencere oluşturma, native geometri, built asset yükleme | Ana pencere | Kaynak |
| `desktop/renderer.js` | JS | Mevcut imperative controller/DOM davranışı | React ile paylaşılan UI sınırı | Kaynak; `ui/renderer.js` ile aynı dosya değil |
| `desktop/secret-prompt.mjs` | JS | Ayrı credential penceresinin host lifecycle’ı ve ölçüleri | Secret window | Kaynak |
| `desktop/secret.js` | JS | Statik credential formunun istemci davranışı | Secret document | Kaynak |
| `desktop/surfaces/documents.tsx` | TSX | Bağımsız HTML belgelerini ortak bileşenlerle üretme | Secret, popup, pairing, dashboard belgesi | Kaynak |
| `desktop/surfaces/pair-client.tsx` | TSX | Pairing yüzeyinin istemci girişi | Pairing UI | Kaynak |
| `desktop/surfaces/pair-diagnostic.tsx` | TSX | Pairing diagnostic kompozisyonu | Pairing UI | Kaynak |
| `desktop/vite.config.ts` | TS | Ana renderer/CSS bundle üretimi | `desktop/ui/` | Kaynak |
| `scripts/build-ui-documents.mjs` | JS | Statik HTML/CSS/client çıktılarının üretimi ve kontrolü | Standalone belgeler | Kaynak |
| `components.json` | JSON | shadcn registry/style/alias yapılandırması | Ortak bileşen geliştirme | Kaynak |
| `package.json` | JSON | UI bağımlılıkları ve build komutları | Build zinciri | Kaynak |
| `desktop/ui/index.html` | HTML | Ana pencerenin yüklediği belge | Vite çıktısı | Çıktı |
| `desktop/ui/renderer.js` | JS | Renderer bundle | Vite çıktısı | Çıktı |
| `desktop/ui/style.css` | CSS | Ana pencerenin birleşik stili | Vite çıktısı | **Çıktı doğrulandı** |
| `desktop/style.css` | CSS | Standalone birleşik stil | `standalone.css` → build script | **Çıktı doğrulandı** |
| `desktop/chrome-session-extension/popup.css` | CSS | Extension standalone stili | Aynı standalone CSS üretimi | Çıktı |
| `desktop/personal-browser/chrome-pair/popup.css` | CSS | Pairing standalone stili | Aynı standalone CSS üretimi | Çıktı |
| `desktop/secret.html` | HTML | Credential belgesi | `renderDocuments().secret` | Çıktı |
| `desktop/chrome-session-extension/popup.html` | HTML | Share popup | `renderDocuments().share` | Çıktı |
| `desktop/personal-browser/popup.html` | HTML | Selection popup | `renderDocuments().selection` | Çıktı |
| `desktop/personal-browser/review-popup.html` | HTML | Review popup | `renderDocuments().review` | Çıktı |
| `desktop/personal-browser/chrome-pair/pair.html` | HTML | Site pairing belgesi | `renderDocuments().sites` | Çıktı |
| `desktop/personal-browser/chrome-pair/pair-controls.js` | JS | Pairing client bundle | `pair-client.tsx` | Çıktı |
| `scripts/desktop-chrome-pair/pair.html` | HTML | Pairing belgesi | `renderDocuments().pair` | Çıktı |

**Kanıt:** `desktop/vite.config.ts:11–23`, `scripts/build-ui-documents.mjs:28–50`.

---

## C. Mevcut mimari

### C.1. Bağımlılık şeması

```text
src/desktop-appearance.ts
  └─ görünüm modeli / varsayılanlar / doğrulama
       ↓
desktop/src/appearance.ts
  ├─ Nanostores draft
  ├─ 13 tema × dark/light palette
  └─ resolvedPalette()
       ↓
AppearanceEffects.tsx
  ├─ html[data-appearance-theme][data-appearance-mode]
  ├─ inline --color-* değerleri
  ├─ --chat-font / --terminal-font / --chat-scale
  └─ zoom / --ui-scale / --message-fill

foundation.css
  ├─ primitive ve semantic token'lar
  ├─ component ölçüleri / layer / motion
  └─ global ve erişilebilirlik kuralları
       ↓
ui-controls.css + ui-states.css
       ↕
components/ui/*
       ↓
components/ai-elements/* + ekran TSX'leri
       ↓
ekran CSS'leri + style.css yerleşimleri
       ↓
shell-surfaces.css ve appearance.css kapsamlı override'ları
       ↓
Vite → desktop/ui/style.css + renderer.js + index.html
       ↓
Electron main.mjs

Ayrı üretim yolu:
foundation + ui-controls + ui-states
       ↓
standalone.css + surfaces/documents.tsx
       ↓
scripts/build-ui-documents.mjs
       ↓
secret / extension popup / pairing belgeleri
```

### C.2. Katmanlar ve yetkili kaynaklar

| Katman | Mevcut durum | Yetkili kaynak |
|---|---|---|
| Primitive token | Var | `foundation.css` |
| Semantic token | Var | `foundation.css:79–96` |
| Component ölçü token’ları | Var | `foundation.css:136–169`, bazı yerel component değişkenleri |
| Tema paletleri | Var | `appearance.ts:13–36` |
| Tema uygulama mekanizması | Var | `AppearanceEffects.tsx:14–30` |
| Tema-specific on-signal eşlemesi | Var | `appearance.css:3–8` |
| Ortak kontrol stilleri | Var | `ui-controls.css` ve yerel UI wrapper’ları |
| Ortak state stilleri | Var | `ui-states.css` |
| Ekran yerleşimleri | Var | Ekran CSS’leri ve TSX composition |
| Bağımsız pencere stili | Var | `standalone.css` |
| Ayrı merkezi opacity ölçeği | Saptanmadı | Değerler bağlama dağılmış |
| Ayrı JSON token paketi | Saptanmadı | Mevcut mimaride CSS/TS kullanılıyor |
| CSS-in-JS tema motoru | Saptanmadı | React inline style ve CSS değişkenleri kullanılıyor |

Opacity ölçeğinin veya JSON token paketinin bulunmaması tek başına hata değildir.

### C.3. Yükleme sırası

`desktop/src/style.css:1–7` içinde açık sıra:

1. `tailwindcss`
2. `tw-animate-css`
3. `shadcn/tailwind.css`
4. `foundation.css`
5. `ui-controls.css`
6. `ui-states.css`
7. Yerel kaynak taraması

`desktop/src/main.tsx:4–6`:

- `DesktopEntry`
- `style.css`
- `shell-surfaces.css`

Ekran CSS’leri ilgili TSX modüllerinden import ediliyor. Örneğin:

- `AppearanceEffects.tsx` → `appearance.css`
- `Settings.tsx` → `settings.css`
- `Statistics.tsx` → `statistics.css`
- `PluginsPanel.tsx` → `skills-hub.css` ve `plugins.css`

**Sınır:** ESM bağımlılık grafiğindeki bütün stylesheet’lerin nihai emitted CSS sırası bu denetimde tamamen yeniden kurulmadı. Kaynaktaki import sırası ile bütün bundle’ın nihai cascade sırasını aynı şey olarak değerlendirmiyorum.

### C.4. CSS kapsamları

- Foundation değerleri: theme/root düzeyi.
- Palette override’ları: `document.documentElement.style`.
- Açık mod label/status değişiklikleri: `:root[data-appearance-mode="light"]`.
- Shell değişkenleri: `:root .desktop-app`.
- Statistics değişkenleri: `.statistics-page`.
- Hub alias’ları: `.hub-panel, .hub-dialog`.
- Switch ölçüleri: component selector’ları.
- Heatmap rengi: `.stat-day` durum selector’ları.
- Layout koordinatları: ilgili React elementine verilen inline custom property’ler.
- Panel genişlikleri: ölçüme göre root’a yazılan değişkenler.

Bu kapsamlar aynı soyutlama seviyesinde değildir; hepsini global design token olarak saymak yanıltıcı olur.

---

## D. Design Token envanteri

### D.1. Sayım ve gösterim

`desktop/src/` altındaki 30 CSS kaynağında:

- **163 benzersiz custom property adı**
- **190 custom property bildirimi**
- Bunların **143 benzersiz adı `foundation.css` içinde**

Bu sayı **uygulamadaki bütün design token’ların toplamı değildir**. Runtime/TSX değişkenleri, Tailwind’in kendi değişkenleri ve Radix’in ürettiği değişkenler bu CSS bildirim sayısına dahil değildir.

Aşağıdaki tüketici sütunları doğrulanmış kullanım alanlarını gösterir; bütün dosyaları kapsayan eksiksiz kullanım matrisi değildir.

### D.2. Temel renkler

Kaynak: `desktop/src/foundation.css`.

| Token | Başlangıç değeri | Satır | Amaç / tüketim | Tema bağımlılığı |
|---|---|---:|---|---|
| `--color-background` | `#111111` | 3 | Ana arka plan; shell, workspace, settings, layout | Palette ile değişir |
| `--color-surface` | `#1b1b1b` | 4 | Panel/kart yüzeyleri | Palette ile değişir |
| `--color-raised` | `#242424` | 5 | Raised/secondary/hover yüzeyleri | Palette ile değişir |
| `--color-foreground` | `#e8e8e8` | 6 | Ana metin | Palette ile değişir |
| `--color-muted-foreground` | `#a3a3a3` | 7 | İkincil metin | Palette ile değişir |
| `--color-signal` | `#FF2800` | 8 | Primary vurgu | Palette ile değişir |
| `--color-on-signal` | `#080808` | 9 | Primary üzerindeki metin | `appearance.css:3–8` |
| `--color-accent-ink` | `#ff5434` | 10 | Vurgu metni/focus rengi | Palette ile değişir |
| `--color-success` | `#9be7b2` | 11 | Başarı durumu | Light: `#205523`, satır 72 |
| `--color-warning` | `#f7cf80` | 12 | Uyarı durumu | Light: `#73520a`, satır 73 |
| `--color-info` | `#a3d4ff` | 13 | Bilgi durumu | Light: `#23588c`, satır 74 |
| `--color-error` | `#ffacad` | 14 | Hata durumu | Light: `#8d1a25`, satır 75 |
| `--color-label-red` | `#ef9e9e` | 15 | Organization/label | Light: `#822b36`, satır 66 |
| `--color-label-orange` | `#dbb286` | 16 | Organization/label | Light: `#783e20`, satır 67 |
| `--color-label-yellow` | `#c4c98a` | 17 | Organization/label | Light: `#635314`, satır 68 |
| `--color-label-green` | `#96cda8` | 18 | Organization/label | Light: `#245936`, satır 69 |
| `--color-label-blue` | `#97c7d5` | 19 | Organization/label | Light: `#285787`, satır 70 |
| `--color-label-violet` | `#c4a7df` | 20 | Organization/label | Light: `#653e81`, satır 71 |
| `--color-scrim` | `rgb(0 0 0 / 50%)` | 21 | Modal scrim | Sabit |

Status ve label renklerinin palet başına değil mod başına değişmesi mevcut modelin bir özelliğidir; kendiliğinden hata değildir.

### D.3. Semantic renk eşlemeleri

Kaynak: `foundation.css:79–96`.

| Token | Değer | Satır | Amaç |
|---|---|---:|---|
| `--color-primary` | `var(--color-signal)` | 80 | Primary kontrol |
| `--color-primary-foreground` | `var(--color-on-signal)` | 81 | Primary kontrol metni |
| `--color-secondary` | `var(--color-raised)` | 82 | Secondary kontrol |
| `--color-secondary-foreground` | `var(--color-foreground)` | 83 | Secondary metin |
| `--color-card` | `var(--color-surface)` | 84 | Kart |
| `--color-card-foreground` | `var(--color-foreground)` | 85 | Kart metni |
| `--color-popover` | `var(--color-surface)` | 86 | Floating yüzey |
| `--color-popover-foreground` | `var(--color-foreground)` | 87 | Floating yüzey metni |
| `--color-muted` | `var(--color-raised)` | 88 | Muted yüzey |
| `--color-accent` | `var(--color-raised)` | 89 | Accent yüzey |
| `--color-accent-foreground` | `var(--color-foreground)` | 90 | Accent metin |
| `--color-border` | Foreground %18 + background | 91 | Dekoratif border |
| `--color-control-border` | Muted foreground %85 + raised | 92 | Kontrol sınırı |
| `--color-input` | `var(--color-control-border)` | 93 | Input sınırı |
| `--color-ring` | `var(--color-accent-ink)` | 94 | Focus |
| `--color-destructive` | `var(--color-error)` | 95 | Destructive durum |
| `--color-destructive-foreground` | `var(--color-background)` | 96 | Destructive yüzey üzeri metin |

`--color-border` ile `--color-control-border` aynı sorumluluğa sahip değildir. Sayısal/renksel benzerlik gerekçesiyle birleştirilmemelidir.

### D.4. Tipografi

| Token / değer | Kaynak satırları | Kullanım |
|---|---|---|
| `--font-sans`: `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` | 23 | Global UI |
| `--font-mono`: `ui-monospace, SFMono-Regular, Menlo, monospace` | 24 | Kod/terminal fallback’i |
| `--text-micro`: `10px`; `--text-caption`: `11px`; `--text-body`: `12px` | 25–27 | Micro, caption, body |
| `--text-label`: `13px`; `--text-reading`: `14px`; `--text-title`: `16px` | 28–30 | Kontrol etiketi, prose, title |
| `--text-heading`: `20px`; `--text-display`: `28px`; `--text-headline`: `36px` | 31–33 | Başlık ve büyük gösterim |
| `--tracking-heading`: `-.025em`; `--tracking-label`: `.06em`; `--tracking-eyebrow`: `.1em` | 34–36 | Başlık/etiket tracking’i |
| `--leading-tight`: `1.15`; `--leading-compact`: `1.3`; `--leading-normal`: `1.5`; `--leading-relaxed`: `1.6`; `--leading-prose`: `1.65` | 37–41 | Satır yükseklikleri |
| `--weight-normal`: `var(--font-weight-normal, 400)` | 127 | Normal ağırlık |
| `--weight-medium`: `var(--font-weight-medium, 500)` | 128 | Medium |
| `--weight-semibold`: `var(--font-weight-semibold, 600)` | 129 | Semibold |
| `--weight-bold`: `var(--font-weight-bold, 700)` | 130 | Bold alias |
| `--text-hero`: `clamp(var(--text-heading), 3vw, var(--text-headline))` | 163 | Karşılama/hero |
| `--text-metric`: `clamp(var(--text-heading), 2.25cqw, var(--text-display))` | 164 | Container-relative metric |
| `--chat-size`: `calc(var(--text-reading) * var(--chat-scale, 1))` | 165 | Kullanıcı ölçekli chat |

Bu token’lar foundation, conversation, settings, statistics, library, tools ve ortak kontrol stillerinde tüketiliyor. Font özelleştirmesi ayrıca runtime değişkenleri üzerinden uygulanıyor.

### D.5. Spacing ve prose

| Token | Değer | Kaynak |
|---|---|---|
| `--spacing` | `4px` | `foundation.css:43` |
| `--space-0` | `0px` | 106 |
| `--space-1` | `calc(var(--spacing) * 0.25)` | 107 |
| `--space-2` | `calc(var(--spacing) * 0.5)` | 108 |
| `--space-3` | `calc(var(--spacing) * 0.75)` | 109 |
| `--space-4` | `var(--spacing)` | 110 |
| `--space-5` | `calc(var(--spacing) * 1.25)` | 111 |
| `--space-6` | `calc(var(--spacing) * 1.5)` | 112 |
| `--space-8` | `calc(var(--spacing) * 2)` | 113 |
| `--space-10` | `calc(var(--spacing) * 2.5)` | 114 |
| `--space-12` | `calc(var(--spacing) * 3)` | 115 |
| `--space-14` | `calc(var(--spacing) * 3.5)` | 116 |
| `--space-16` | `calc(var(--spacing) * 4)` | 117 |
| `--space-18` | `calc(var(--spacing) * 4.5)` | 118 |
| `--space-20` | `calc(var(--spacing) * 5)` | 119 |
| `--space-24` | `calc(var(--spacing) * 6)` | 120 |
| `--space-28` | `calc(var(--spacing) * 7)` | 121 |
| `--space-32` | `calc(var(--spacing) * 8)` | 122 |
| `--space-36` | `calc(var(--spacing) * 9)` | 123 |
| `--space-40` | `calc(var(--spacing) * 10)` | 124 |
| `--space-48` | `calc(var(--spacing) * 12)` | 125 |
| `--space-64` | `calc(var(--spacing) * 16)` | 126 |
| `--prose-paragraph-gap` | `.65em` | 101 |
| `--prose-list-indent` | `1.6em` | 102 |
| `--prose-heading-before` | `1em` | 103 |
| `--prose-heading-after` | `.35em` | 104 |
| `--prose-code-inset` | `.22em` | 105 |

Spacing token’ları ekran CSS’leri ve ortak kontrollerde; prose token’ları `conversation-activity.css` içinde kullanılıyor.

`gap-3` gibi Tailwind spacing utility’leri bu sistemden bağımsız bir `3px` tanımı değildir. `--spacing` üzerinden ölçeklenir; hardcoded ihlal olarak sayılmadı.

### D.6. Geometry, border, shadow, icon ve kontrol ölçüleri

| Token / değer | `foundation.css` satırı | Kullanım amacı |
|---|---:|---|
| `--radius-xs: 3px` | 44 | Küçük geometry |
| `--radius-sm: 5px` | 45 | Küçük kontroller |
| `--radius-md: 8px` | 46 | Orta yüzeyler |
| `--radius-bubble: 9px` | 47 | Bubble |
| `--radius-lg: 10px` | 48 | Büyük kontrol/yüzey |
| `--radius-panel: 13px` | 49 | Panel |
| `--radius-xl: 14px` | 50 | Büyük kart/yüzey |
| `--radius-full: 9999px` | 51 | Pill/yuvarlak |
| `--shadow-sm: 0 1px 3px rgb(0 0 0 / 16%)` | 52 | Küçük elevation |
| `--shadow-md: 0 4px 16px rgb(0 0 0 / 24%)` | 53 | Orta elevation |
| `--shadow-lg: 0 12px 40px rgb(0 0 0 / 32%)` | 54 | Floating/modal elevation |
| `--border-width: 1px` | 131 | Standart border |
| `--border-emphasis: 2px` | 132 | Vurgulu border |
| `--border-style: solid` | 133 | Ortak border stili |
| `--focus-width: 2px` | 134 | Focus outline |
| `--focus-offset: 2px` | 135 | Focus offset |
| `--icon-xs: 12px` | 136 | Küçük ikon |
| `--icon-sm: 14px` | 137 | Küçük ikon |
| `--icon-md: 16px` | 138 | Standart ikon |
| `--icon-navigation: 18px` | 139 | Navigation |
| `--icon-lg: 20px` | 140 | Büyük ikon |
| `--icon-xl: 24px` | 141 | Prominent ikon |
| `--icon-feature: 32px` | 142 | Feature ikonu |
| `--icon-display: 48px` | 143 | Display ikonu |
| `--icon-stroke: 1.65` | 144 | Lucide/Tabler stroke |
| `--control-sm: 24px` | 145 | Küçük kontrol |
| `--control-md: 28px` | 146 | Standart kontrol |
| `--control-lg: 36px` | 147 | Büyük kontrol |

İkon token’larının bir kısmı CSS `var()` aramasında tüketicisiz görünüyor; ancak TSX içinde `size="var(--icon-sm)"` biçiminde kullanılıyor. Bu nedenle CSS-only aramadan “ölü token” sonucu çıkarılmadı.

### D.7. Katman, motion, breakpoint ve navigation

| Token / değer | Kaynak satırı | Amaç |
|---|---:|---|
| `--layer-base: 0` | 148 | Temel katman |
| `--layer-raised: 1` | 149 | Yerel yükseltme |
| `--layer-decoration: -1` | 150 | Dekorasyon |
| `--layer-popover: 10` | 151 | Popover/menu |
| `--layer-overlay: 40` | 152 | Modal overlay |
| `--layer-dialog: 41` | 153 | Modal içerik |
| `--layer-tooltip: 60` | 154 | Tooltip |
| `--layer-toast: 80` | 155 | Bildirim |
| `--layer-skip: 100` | 156 | Skip navigation |
| `--duration-fast: 120ms` | 157 | Hızlı etkileşim |
| `--duration-normal: 160ms` | 158 | Standart geçiş |
| `--duration-slow: 240ms` | 159 | Yavaş geçiş |
| `--duration-pulse: 1600ms` | 160 | Pulse |
| `--duration-pet-step: 650ms` | 161 | Pet adımı/tepki |
| `--duration-pet-roam: 22s` | 162 | Pet dolaşımı |
| `--ease-standard: cubic-bezier(.4, 0, .2, 1)` | 56 | Standart easing |
| `--ease-out: cubic-bezier(.16, 1, .3, 1)` | 57 | Çıkış easing’i |
| `--ease-spring: linear(0, .44 16%, .85 32%, 1.026 49%, 1.037 58%, 1.012 76%, 1)` | 58 | Spring karakteri |
| `--breakpoint-phone: 540px` | 59 | Telefon/dar yüzey |
| `--breakpoint-compact: 760px` | 60 | Compact |
| `--breakpoint-workspace: 1000px` | 61 | Workspace |
| `--breakpoint-inspector: 1280px` | 62 | Inspector |
| `--navigation-width: 240px` | 166 | Secondary navigation genişliği |
| `--navigation-padding: var(--space-12)` | 167 | Navigation inset |
| `--navigation-gap: var(--space-8)` | 168 | Navigation aralığı |
| `--navigation-row: 32px` | 169 | Navigation satırı |

Breakpoint’lerin `theme(--breakpoint-phone)` biçimindeki tüketimi normal `var()` aramasından farklıdır. Bunlar tanımsız veya kullanılmayan token olarak raporlanmadı.

### D.8. Foundation dışındaki 20 CSS custom property adı

| Token | Değer / kapsam | Kaynak | Amaç ve tüketim |
|---|---|---|---|
| `--switch-track` | Normal `--space-32`; küçük `--space-24` | `ui-controls.css:218,223` | Switch track ölçüsü |
| `--switch-thumb` | Normal `--space-16`; küçük `--space-12` | `ui-controls.css:218,223` | Switch thumb ölçüsü |
| `--chip-fg` | Label red/green/yellow/violet/blue/orange | `style.css:27–32` | Organization chip rengi |
| `--chat-inset` | `clamp(var(--space-10), 1.4vw, var(--space-20))` | `style.css:78` | Mesaj/composer hizası |
| `--patch-add` | `var(--color-success)` | `conversation-activity.css:63` | Patch ekleme |
| `--patch-delete` | `var(--color-error)` | Aynı satır | Patch silme |
| `--shell-outer` | `var(--color-background)` | `shell-surfaces.css:3` | Dış shell |
| `--shell-inner` | `var(--color-surface)` | Aynı satır | Inset navigation |
| `--stat-accent` | `var(--color-signal)` | `statistics.css:2` | Grafik vurgu |
| `--stat-ghost-grid` | Border %60 + surface | `statistics.css:3` | Grafik grid |
| `--stat-ghost-ink` | Muted foreground %27 + surface | `statistics.css:4` | Tanım var; doğrudan tüketici saptanmadı |
| `--stat-mid` | Muted foreground %58 + surface | `statistics.css:5` | Grafik serileri; `TokenCharts.tsx:13,22` |
| `--stat-tint` | Stat accent %48 + foreground | `statistics.css:6` | Grafik serileri; `TokenCharts.tsx:13` |
| `--day-fill` | Border, %38/%70 accent karışımı, accent veya surface | `statistics.css:49–53` | Heatmap seviye/durum rengi |
| `--text` | `var(--color-foreground)` | `skills-hub.css:2` | Hub-local alias |
| `--border` | `var(--color-border)` | Aynı satır | Hub-local alias |
| `--surface` | `var(--color-surface)` | Aynı satır | Hub-local alias |
| `--accent` | `var(--color-signal)` | Aynı satır | Hub-local alias |
| `--error` | `var(--color-error)` | Aynı satır | Hub-local alias |
| `--alert-tone` | Info; destructive/error; warning; success | `ui-states.css:17,23–25` | Feedback tonu |

Aynı property’nin farklı component durumlarında tekrar tanımlanması burada amaçlıdır. `--day-fill` veya `--switch-track` tekrarlarını duplicate-token hatası saymak yanlış olur.

### D.9. Runtime ve TSX değişkenleri

| Değişken | Üretim | Kaynak | Değerlendirme |
|---|---|---|---|
| Palette’ye ait yedi `--color-*` | Aktif palette değeri | `AppearanceEffects.tsx:18` | Tema uygulaması |
| `--chat-scale` | `chatScale / 100` | `AppearanceEffects.tsx:19` | Kullanıcı ölçeği |
| `--chat-font` | Seçim veya `var(--font-sans)` | Satır 20 | Font tercihi |
| `--terminal-font` | Seçim veya `var(--font-mono)` | Satır 21 | Font tercihi |
| `--message-fill` | `100 - messageTransparency` yüzdesi | Satır 22 | Mesaj yüzeyi |
| `--ui-scale` | `uiScale / 100` | Satır 24 | Zoom geometrisi |
| `--layout-columns` | Pane türüne bağlı grid template | `layout.ts:24–25` | Layout state’i |
| `--layout-rows` | Hesaplanan satır template’i | Satır 25 | Layout state’i |
| `--layout-${pane}-column` | Pane grid koordinatı | Satır 30 | Layout state’i |
| `--layout-${pane}-row` | Pane grid koordinatı | Satır 31 | Layout state’i |
| `--layout-chat-row` | Agent satırı | Satır 33 | Layout state’i |
| `--layout-composer-row` | Agent satırının devamı | Satır 34 | Layout state’i |
| `--${kind}-width` | Ölçülen panel genişliği, px | `PanelResize.tsx:33` | Runtime ölçümü |
| `--chat-gutter` | `offsetWidth - clientWidth`, px | `Workspace.tsx:49` | Scrollbar hizalama |
| `--gap` | ToggleGroup `spacing` prop’u | `toggle-group.tsx:42` | Component-local spacing |
| `--cell-radius` | `var(--radius-sm)` | `calendar.tsx:83` | Takvim hücresi |
| `--cell-size` | `--spacing(8)` | Aynı satır | Takvim hücresi |
| `--radix-accordion-content-height` | Radix collapsible height alias’ı | `trace.tsx:116` | Animasyon ölçüm köprüsü |

Bu değişkenlerin çoğu design token değil, **ölçüm veya sunum state’idir**.

### D.10. Tanımsız ve kullanılmayan referanslar

Kesin bir “tanımsız token yüzünden bozulan kontrol” doğrulanmadı.

Önemli yanlış-pozitif ayrımları:

- `--font-weight-*`: Tailwind tanımları ve CSS fallback’leri mevcut.
- `--radix-*`: Primitive tarafından runtime’da üretilen ölçüler olabilir.
- `--layout-*`, `--chat-gutter`, panel genişlikleri: TS/TSX üreticileri mevcut.
- Icon token’ları: TSX prop’larından tüketiliyor.
- Breakpoint’ler: `theme()` ile tüketiliyor.
- `--stat-mid`, `--stat-tint`: Grafik TSX’lerinden tüketiliyor.

`--space-0`, `--weight-bold`, `--layer-base` ve `--stat-ghost-ink` için incelenen kaynaklarda doğrudan tüketici saptanmadı. **Bu dört adı otomatik silme önerisine dönüştürmüyorum:** public styling sözleşmesi, utility üretimi ve amaçlı rezerv olup olmadıkları ayrıca değerlendirilmelidir.

---

## E. Hardcoded değer denetimi

Aşağıdaki kayıtlar bağlamı doğrulanmış bulgulardır. Bunlar bütün literal occurrence’ların eksiksiz dökümü değildir.

### DS-01 — Snapshot bildiriminde mevcut spacing token’larının tekrar edilmesi

| Alan | Değerlendirme |
|---|---|
| Dosya / satır | `desktop/src/snapshot-fork.css:26–29` |
| Selector | `.snapshot-outcome` |
| Mevcut kod | `right: 16px;` / `bottom: 16px;` / `width: min(360px, calc(100vw - 32px));` |
| Hardcoded değer | `16px`, `16px`, viewport inset toplamı olarak `32px` |
| Amaç | Bildirimin viewport kenarlarından uzaklığı |
| Mevcut token | `--space-16`, `--space-32` |
| Token kaynağı | `foundation.css:117,122` |
| Sınıflandırma | **HATA** |
| Önem / güven | Düşük / Doğrulanmış |
| Etki | Snapshot sonuç bildirimi |
| Gerekçe | Aynı bildirim yerleşimi `ui-states.css:47–48` içinde bu token’larla ifade ediliyor. Burada yalnız sayısal benzerlik değil, aynı kenar inset amacı doğrulanıyor. |
| En küçük çözüm | İki `16px` ve viewport inset’indeki `32px` için mevcut token’ları tüketmek. `360px` bildirim genişliğini sırf sabit diye değiştirmemek. |

### DS-02 — Heatmap focus katmanında layer token’ının atlanması

| Alan | Değerlendirme |
|---|---|
| Dosya / satır | `desktop/src/statistics.css:121` |
| Selector | `.stat-heatmap-days .stat-day:focus-visible` |
| Mevcut kod | `z-index: 1;` |
| Hardcoded değer | `1` |
| Amaç | Focus alan gün hücresini yerel komşularının üzerine çıkarmak |
| Mevcut token | `--layer-raised` |
| Token kaynağı | `foundation.css:149` → `1` |
| Sınıflandırma | **HATA** |
| Önem / güven | Düşük / Doğrulanmış |
| Etki | Statistics heatmap |
| Gerekçe | Mevcut token aynı yerel yükseltme rolünü taşıyor. Bu, doğrulanmış bir görsel bozulma değil; token sözleşmesi sapması. |
| En küçük çözüm | Değeri değiştirmeden `var(--layer-raised)` kullanmak. |

### DS-03 — İki ortak bileşende motion ölçeği dışında sabit süreler

| Alan | Değerlendirme |
|---|---|
| Dosyalar / satırlar | `components/ui/trace.tsx:116`; `components/ui/navigation-menu.tsx:110` |
| Bileşenler | `TraceCollapsibleContent`, `NavigationMenuPrimitive.Viewport` |
| Gerçek kod parçaları | `duration-200`; `duration-100` |
| Hardcoded değer | `200ms`, `100ms` |
| Amaç | Açılma/kapanma geçişleri |
| Mevcut token | `--duration-fast`, `--duration-normal`, `--duration-slow` |
| Token kaynağı | `foundation.css:157–159` → `120/160/240ms` |
| Sınıflandırma | **HATA — mevcut motion sözleşmesinden sapma** |
| Önem / güven | Düşük / Kaynak sapması doğrulanmış |
| Etki | Bu bileşenlerin render edildiği durumlar |
| Gerekçe | `desktop/design.md` ortak motion ölçeğini tanımlıyor. Burada süreler o ölçeği tüketmiyor. |
| En küçük çözüm | Her etkileşimin fast/normal/slow rolünü belirleyip mevcut süre token’ını kullanmak; yalnız en yakın sayıyı seçmemek. |

**Etki sınırı:** Trace kullanımı `components/ai-elements/conditional.tsx:15–17` içinde bulundu; aynı dosyanın 8. satırı bugün production producer olmadığını belirtiyor. NavigationMenu için aktif ekran tüketimi bu incelemede doğrulanmadı. Dolayısıyla bunları mevcut ekranda kullanıcıya görünen animasyon hataları olarak sunmuyorum.

### DS-04 — README’de semantic renklerin sahibi yanlış gösteriliyor

| Alan | Değerlendirme |
|---|---|
| Dosya / satır | `desktop/README.md:108` |
| Mevcut ifade | “map semantic colors to the active palette in `src/style.css`” |
| Gerçek kaynak | `desktop/src/foundation.css:79–96`; `appearance.ts:13–36`; `AppearanceEffects.tsx:14–24`; `appearance.css:3–8` |
| Hardcoded değer / mevcut token | Uygulanamaz |
| Sınıflandırma | **TUTARSIZLIK — dokümantasyon/kod** |
| Önem / güven | Düşük / Doğrulanmış |
| Etki | Yeni bileşen geliştirme ve stil sahipliği |
| Gerekçe | `style.css` giriş dosyasıdır; semantic alias tanımlarının doğrudan sahibi değildir. |
| En küçük çözüm | Dokümanda semantic alias, palette ve runtime uygulama sahiplerini ayrı belirtmek. |

### DS-05 — Disabled opacity için ortaklaştırma fırsatı

| Alan | Değerlendirme |
|---|---|
| Konumlar | `foundation.css:184`; `ui-controls.css:69–71,169–170`; `components/ui/calendar.tsx:107,111` |
| Gerçek değerler | Button `.45`; input `.55`; menu `.5`; calendar navigation `aria-disabled:opacity-50` |
| Amaç | Disabled durumunu görünür kılmak |
| Mevcut token | Ortak disabled-opacity token’ı saptanmadı |
| Sınıflandırma | **TOKEN ADAYI** |
| Önem / güven | Düşük / Tekrar doğrulanmış; ortaklaştırma kararı bağlama bağlı |
| Etki | Form, menu ve calendar |
| Gerekçe | Aynı durum ailesinin değerleri birkaç yerde tanımlanıyor. Ancak bütün kontrol türlerinin aynı opacity’ye sahip olması gerektiği kanıtlanmış değil. |
| En küçük çözüm | Önce bu farkların amaçlı olup olmadığını belgelemek. Ortak politika istenirse yalnız gerçekten ortak rolü tokenlaştırmak. |

Bu kayıt `.45`, `.5`, `.55` değerlerinin otomatik olarak tutarsız olduğu iddiası değildir.

### DS-06 — Portal katmanlarının dialog içindeki davranışı

| Alan | Değerlendirme |
|---|---|
| Kaynaklar | `foundation.css:151–154`; `components/ui/popover.tsx:19–32`; `components/ui/dropdown-menu.tsx:22–39`; `components/ui/dialog.tsx:28–38` |
| Gerçek kod | Popover: `z-(--layer-popover)`; `--layer-popover:10`; overlay `40`; dialog `41`; DropdownMenu portal `container={container}` |
| Hardcoded değer | Token tanımlarındaki katman değerleri; bunlar tek başına ihlal değil |
| Amaç | Floating content ve modal katmanları |
| Sınıflandırma | **BELİRSİZ — runtime doğrulaması gerekli** |
| Önem / güven | Potansiyel orta / Belirsiz |
| Etki | Dialog içinden açılan floating içerik varsa |
| Gerekçe | Body’ye portal edilen bir popover, farklı stacking context koşullarında modalın gerisinde kalabilir. Ancak gerçek nested kullanım ve computed stacking bu denetimde doğrulanmadı. |
| En küçük çözüm | İlgili dialog + menu/popover senaryosunu runtime’da doğrulamak. Doğrulama olmadan bütün popover z-index’lerini yükseltmemek. |

---

## F. Dosyalar arası çakışmalar

### F.1. Shell yüzey override’ları — amaçlı

`desktop/src/shell-surfaces.css:3–14`:

- `.window-titlebar`
- `.navigation-rail`
- `.workspace .status-bar`
- `.workspace-sidebar`
- `.library-sidebar`
- `.settings-sidebar`

üzerinde background, border, radius ve margin kurallarını yeniden tanımlıyor.

Bu, yalnız dosyaların ayrı olması nedeniyle mimari hata değildir:

- Dosya başındaki yorum, shell chrome’un sürekli; secondary navigation’ın inset kalacağını açıkça belirtiyor.
- `:root .desktop-app ...` selector’ları daha özel.
- `main.tsx:6` dosyayı açıkça ana girişten import ediyor.

**Risk:** Yüzey görünümünü değiştiren geliştirici yalnız ekran CSS’ini okursa bu override katmanını kaçırabilir. Mevcut koddan yanlış cascade sonucu doğrulanmadı.

### F.2. Foundation → ortak kontrol override’ları — beklenen

`foundation.css:181–187` native elementler için temel button/input/focus kuralları sağlıyor.

`ui-controls.css` bunları `data-slot`, variant ve size düzeyinde özelleştiriyor.

Örneğin input-group:

- Dış grup focus outline’ı: `ui-controls.css:65–67`
- İç kontrolün outline’ının kaldırılması: `ui-controls.css:213`

Bu iki kural birbirini bozan bağımsız kararlar değil; focus ring’in bütün grubu çevrelemesi için birlikte çalışıyor.

### F.3. On-signal tekrarları — amaçlı tema eşlemesi

- Startup: `foundation.css:9`
- Genel hydrated tema: `appearance.css:3–4`
- Dragon dark: `appearance.css:7`
- Dragon light: `appearance.css:8`

Aynı adın farklı değerleri var, ancak selector kapsamı ve kullanım amacı açık. Bunları dört çelişkili yetkili kaynak olarak saymak doğru değil.

### F.4. Yerel alias’lar — global token çakışması değil

`skills-hub.css:2` içindeki `--text`, `--border`, `--surface`, `--accent`, `--error` yalnız `.hub-panel, .hub-dialog` kapsamında.

Benzer şekilde `--stat-*` değerleri `.statistics-page` altında.

Bu adlar global semantic token’larla aynı namespace’i paylaşmıyor. Yerel alias sayısını azaltmak isteğe bağlı olabilir; mevcut hali için doğrulanmış işlevsel hata yok.

### F.5. `!important`

Doğrulanan kullanımlar:

- `[hidden]`: `foundation.css:199`
- Reduced motion: `foundation.css:201–203`
- Forced-colors focus: `foundation.css:204–206`

Bunlar erişilebilirlik/visibility invariant’larını korumak için kullanılıyor. Bu konumlarda `!important` kaldırılması önerilmiyor.

### F.6. Üretilmiş CSS tekrarları

`desktop/style.css` ve iki popup CSS’inin aynı standalone kaynaktan üretilmesi kod kopyası bulgusu değildir. Bunlar ayrı dağıtım hedefleridir.

**Güncellik ayrı konudur:** Üretim ilişkisi doğrulandı; üretilmiş bytes’ın mevcut kaynaklarla aynı olduğu doğrulanmadı.

---

## G. Tema ve pencere tutarlılığı

### G.1. Tema modeli

`appearance.ts:19–32` içinde 13 tema var:

- Dragon
- Dragons Blue
- Nous
- GitHub
- Catppuccin
- Everforest
- Solarized
- Classic
- Midnight
- Ember
- Mono
- Slate
- Cyberpunk

Her temanın dark/light palette’si bulunuyor: **26 palette varyantı**.

Her palette yedi rol sağlıyor:

1. background
2. surface
3. raised
4. foreground
5. muted-foreground
6. signal
7. accent-ink

`resolvedPalette()` system modunu çözüyor; `AppearanceEffects` ilgili dataset ve inline custom property’leri uyguluyor.

### G.2. Tema tanımlarındaki ham renkler

`appearance.ts` içindeki HEX değerler yetkili palette tanımlarıdır; ihlal değildir.

Aynı şekilde:

- Foundation startup palette’si.
- Light status/label renkleri.
- Dragon on-signal contrast çifti.

meşru tanım katmanlarıdır.

### G.3. Sınırlı statik kontrast kontrolü

Palette değerlerinden primary fill / primary foreground çifti hesaplandı.

- 26 varyantın bu çiftlerinde en düşük oran yaklaşık **4,79:1**.
- En düşük çift: Catppuccin light.
- Bu sonuç yalnız opak, tanımlı primary renk çiftini kapsar.

Bu hesap:

- Bütün metinleri,
- hover/disabled durumlarını,
- transparan yüzeyleri,
- gerçek computed style’ı,
- overlay ve dekorasyon birleşimlerini

kapsamadığı için **genel WCAG uygunluk sonucu değildir**.

`tests/frontend/e2e/theme-contrast.spec.ts` ilgili runtime testini içeriyor; bu denetimde çalıştırılmadı.

### G.4. Ana pencere ve standalone belgeler

**Paylaşılan yapı doğrulandı:**

- Foundation
- Ortak kontrol CSS’i
- Ortak state CSS’i
- Seçilmiş ortak React bileşenleri

**Farklı olan yapı da doğrulandı:**

- Ana pencere `AppearanceEffects` üzerinden kullanıcı temasını uygular.
- Standalone üretim yolu React renderer runtime’ı olmadan çalışacak şekilde tasarlanmıştır.
- `standalone.css` `appearance.css` import etmez.
- Dolayısıyla aynı token sistemi paylaşılırken, seçili kullanıcı temasının bütün bağımsız belgelere otomatik taşındığı söylenemez.

Bu durum **doğrulanmış bir davranış farkıdır**, ancak tüm bağımsız belgelerin aktif kullanıcı temasını izlemek zorunda olduğuna ilişkin bir sözleşme bulunmadığından kesin hata sayılmadı.

### G.5. Native pencere başlangıcı

`desktop/main.mjs:107–114`:

- Başlangıç boyutları work area ile sınırlandırılıyor.
- `backgroundColor: '#111111'` başlangıç foundation rengine eşit.
- Native traffic light konumu `{ x:12, y:11 }`.

Bu host değerleri CSS custom property tüketemez. Başlangıç background’unun CSS’teki startup renkle aynı tutulması burada teknik bir köprüdür.

Açık tema kullanıcılarında ilk boyama anındaki olası koyu parıltı runtime incelemesi gerektirir; gözlenmiş hata olarak raporlanmadı.

---

## H. Dokümantasyon uyumu

| Konu | Sonuç |
|---|---|
| Ortak kontrol görünümünün `components/ui/` tarafından sahiplenilmesi | Genel olarak kaynak yapısıyla uyumlu |
| Ekranların copy/data/handler/layout sahibi olması | İncelenen composition yapısıyla uyumlu |
| Typography ölçeği | Foundation ile uyumlu |
| Small/default/large kontrol yükseklikleri | `24/28/36px` token’larıyla uyumlu |
| Icon ölçüleri ve `1.65` stroke | Foundation ve TSX tüketimleriyle uyumlu |
| Motion ölçeği | İki kaynak sapması var: DS-03 |
| Standalone belgelerin ortak kaynaklardan üretilmesi | Build script ile doğrulandı |
| Ana pencerenin built `ui/` asset’lerini yüklemesi | README/build/host yapısıyla uyumlu |
| Semantic renk mapping’inin `style.css` sahibi olduğu ifadesi | Güncel kaynakla uyumsuz: DS-04 |
| Pixel motion tercihlerinin dekorasyonla sınırlı olması | Mimari olarak ayrı canvas lifecycle mevcut; runtime sonucu test edilmedi |

Dokümanda bulunan test/acceptance ifadeleri bu denetimde yeniden çalıştırılmış kanıt olarak kullanılmadı.

---

## I. Kabul edilebilir istisnalar

### DS-07 — Yetkili palette ve token tanımlarındaki literal değerler

- **Kaynak:** `foundation.css:2–62`, `appearance.ts:15–32`, `appearance.css:7–8`
- **Kod örnekleri:** `--color-background: #111111`, `palette("#111111", ...)`, `--color-on-signal: #ffffff`
- **Sınıf:** KABUL EDİLEBİLİR
- **Önem:** Yok
- **Güven:** Doğrulanmış
- **Gerekçe:** Değerlerin tanımlandığı yetkili katmandır.
- **Öneri:** Sırf literal içerdikleri için değiştirmemek.

### DS-08 — Pet SVG renkleri ve geometrisi

- **Kaynak:** `AppearanceEffects.tsx:57–65`
- **Gerçek değerler:** `#d15b47`, `#9c92c7`, `#d4843c`, `#000`, `#352b39`, `strokeWidth="2.3"`, SVG koordinatları.
- **Sınıf:** KABUL EDİLEBİLİR
- **Önem:** Yok
- **Güven:** Doğrulanmış
- **Gerekçe:** Kaynak, bunları özgün bundled artwork olarak tanımlıyor. Bunlar form kontrolünün theme dışı metin renkleri değil.
- **Öneri:** Pet artwork’ünü primary/error token’larına zorla bağlamamak.

### DS-09 — Teknik ve ekrana özel geometry

| Kaynak | Değer | Neden kabul edilebilir? |
|---|---|---|
| `layout.ts:24` | `180px`, `280px`, `220px`, `.55fr`, `1.7fr` | Farklı pane türlerinin grid minimumları/oranları |
| `PanelResize.tsx:33` | Ölçülen `${width}px` | Kullanıcı resize sonucu |
| `Workspace.tsx:49` | Scrollbar ölçümünden `${...}px` | Chat/composer hizalama |
| `standalone.css:32` | `26rem`, `22rem` | Extension popup ölçü sınırı |
| `standalone.css:38–41` | `96rem`, `24rem`, `40vh` | Bağımsız belge yerleşimi |
| `main.mjs:107–113` | Pencere boyutları ve traffic-light koordinatları | Electron/native geometry |
| `secret-prompt.mjs:35` | `520 × 300` | Ayrı modal pencere boyutu |
| `ui-states.css:41–43` | `1turn`, `.55`, `185%` | Spinner/pulse/progress animasyon geometrisi |

- **Sınıf:** KABUL EDİLEBİLİR
- **Önem:** Yok
- **Güven:** Kaynak amacı doğrulanmış
- **Öneri:** Aynı sayıyı taşıyor diye ilgisiz spacing/icon token’larıyla birleştirmemek.

### DS-10 — Reset ve erişilebilirlik sabitleri

- **Kaynak:** `foundation.css:186–206`, `ui-controls.css:77`
- **Gerçek kullanımlar:** `opacity:1`, `margin:0`, `[hidden]`, reduced-motion `!important`, `Highlight`, `Canvas`, `CanvasText`.
- **Sınıf:** KABUL EDİLEBİLİR
- **Önem:** Yok
- **Güven:** Doğrulanmış
- **Gerekçe:** Reset ve platform erişilebilirlik davranışlarıdır.
- **Öneri:** Sistem renklerini HEX değerlerle değiştirmemek; reduced-motion kurallarını normal cascade’e zayıflatmamak.

---

## J. Sayısal denetim özeti

### J.1. Kapsam sayıları

| Ölçüm | Sonuç |
|---|---:|
| İlk `desktop` keşfindeki öğe sayısı | 245 |
| Bu sayının anlamı | Dosya ve dizin karışımı; **245 ilgili dosya değildir** |
| Uzantı filtresinden geçen, `desktop/ui/` hariç aday dosya | 211 |
| Bu adaylardan içeriği okunan/taranan | 201 |
| Aday listesi dışından ayrıca okunan | 7 |
| Toplam içerik okuması/taraması yapılan dosya | 208 |
| `desktop/src/` içinde okunan/taranan dosya | 150 |
| Bunların CSS olanları | 30 |
| Foundation içindeki benzersiz CSS custom property adı | 143 |
| 30 CSS kaynağındaki benzersiz custom property adı | 163 |
| Aynı kaynaklardaki bildirim sayısı | 190 |
| Tema sayısı | 13 |
| Dark/light palette varyantı | 26 |

**Önemli:** “İçeriği okunan/taranan” ile “her satırındaki bütün tasarım kararları bağlamsal olarak denetlenmiş” aynı şey değildir. 208 sayısını tam denetim kapsamı olarak sunmuyorum.

### J.2. Tam kaynak tarama listesi

`desktop/src/` altındaki 150 dosya:

**CSS — 30**

`appearance.css`, `bot-editor.css`, `composer-attachments.css`, `conversation-activity.css`, `desktop-home.css`, `foundation.css`, `imported-history.css`, `knowledge.css`, `layout.css`, `library.css`, `management.css`, `navigation-rail.css`, `pixel-background.css`, `plugins.css`, `provider-settings.css`, `right-sidebar.css`, `schedules.css`, `settings.css`, `shell-surfaces.css`, `sidebar-sessions.css`, `skills-hub.css`, `snapshot-fork.css`, `standalone.css`, `statistics.css`, `style.css`, `tools-gallery.css`, `ui-controls.css`, `ui-states.css`, `window-titlebar.css`, `workspace-navigation.css`.

**Üst düzey TS/TSX ve yardımcı kaynaklar — 61**

`AccountModels.tsx`, `App.tsx`, `AppearanceEffects.tsx`, `AppearanceSettings.tsx`, `Bots.tsx`, `Chat.tsx`, `ComposerAttachmentDialog.tsx`, `ComposerContext.tsx`, `ConversationActivity.tsx`, `ConversationChrome.tsx`, `DesktopEntry.tsx`, `FallbackSettings.tsx`, `ImportedHistory.tsx`, `InspectorPanels.tsx`, `KnowledgePanels.tsx`, `LayoutEditor.tsx`, `LayoutTerminal.tsx`, `Library.tsx`, `NavigationRail.tsx`, `PanelResize.tsx`, `PixelBackground.tsx`, `PluginsPanel.tsx`, `ProfileDialog.tsx`, `ProviderSettings.tsx`, `RightSidebar.tsx`, `SchedulesPanel.tsx`, `SelectedTextImport.tsx`, `SessionConfiguration.tsx`, `SessionDetails.tsx`, `Settings.tsx`, `Shell.tsx`, `ShellPanels.tsx`, `SidebarSessions.tsx`, `SkillsHubPanel.tsx`, `SkillsLearningPanel.tsx`, `SnapshotFork.tsx`, `Statistics.tsx`, `SubagentSettings.tsx`, `ToastNotifications.tsx`, `ToolsGallery.tsx`, `VoiceControl.tsx`, `WindowTitlebar.tsx`, `Workspace.tsx`, `WorkspaceCollections.tsx`, `appearance.ts`, `bot-editor.tsx`, `bridge.d.ts`, `dragon-flight.ts`, `editor-draft.ts`, `layout.ts`, `lib/utils.ts`, `main.tsx`, `message-markdown.tsx`, `metadata.ts`, `pixel-background.ts`, `preferences.ts`, `presentation.ts`, `provider-connections.ts`, `statistics-read.ts`, `workspace-route.ts`, `workspace-view.ts`.

**`components/ui/` — 47**

`PROVENANCE.md`, `alert-dialog.tsx`, `alert.tsx`, `attachment.tsx`, `avatar.tsx`, `badge.tsx`, `breadcrumb.tsx`, `bubble.tsx`, `button.tsx`, `calendar.tsx`, `card.tsx`, `chart.tsx`, `checkbox.tsx`, `code-block.tsx`, `collapsible.tsx`, `command.tsx`, `context-menu.tsx`, `dialog.tsx`, `dropdown-menu.tsx`, `empty.tsx`, `field.tsx`, `hover-card.tsx`, `input-group.tsx`, `input.tsx`, `item.tsx`, `label.tsx`, `marker.tsx`, `message-scroller.tsx`, `message.tsx`, `native-select.tsx`, `navigation-menu.tsx`, `popover.tsx`, `progress.tsx`, `resizable.tsx`, `separator.tsx`, `skeleton.tsx`, `slider.tsx`, `spinner.tsx`, `switch.tsx`, `table.tsx`, `tabs.tsx`, `textarea.tsx`, `toast.tsx`, `toggle-group.tsx`, `toggle.tsx`, `tooltip.tsx`, `trace.tsx`.

**`components/ai-elements/` — 6**

`composer.tsx`, `conditional.tsx`, `conversation.tsx`, `detail-hint.tsx`, `operations.tsx`, `plan.tsx`.

**`statistics/` — 6**

`CalendarHeatmap.tsx`, `ComparisonBars.tsx`, `Dashboard.tsx`, `Indicators.tsx`, `TokenCharts.tsx`, `model.ts`.

**`desktop/src/` dışındaki okunan/taranan 58 dosya**

- Kök: `components.json`, `package.json`.
- `src/desktop-appearance.ts`.
- `scripts/build-ui-documents.mjs`.
- `desktop/`: `README.md`, `design.md`, `index.html`, `main.mjs`, `renderer.js`, `renderer.d.ts`, `preload.cjs`, `secret-preload.cjs`, `secret-prompt.mjs`, `secret.js`, `style.css`, `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `browser-container-bridge.mjs`, `chrome-pairing.mjs`, `chrome-read-broker.mjs`, `chrome-session-link.mjs`, `chrome-session-menu.mjs`, `mac-tab-control.mjs`.
- `desktop/browser-image/README.md`.
- `desktop/chrome-session-extension/`: `link.mjs`, `popup.css`, `popup.mjs`, `selected-document.mjs`, `session-worker.mjs`, `worker.mjs`.
- `desktop/native-browser/`: `launch-contract.md`, `read-review-host.mjs`, `review-local-channel.mjs`, `selection-port.mjs`.
- `desktop/personal-browser/`: `README.md`, `extension-adapter.mjs`, `extension-core.mjs`, `page-operations.mjs`, `popup-pairing.mjs`, `popup.mjs`, `review-background.mjs`, `review-entry.mjs`, `review-page.mjs`, `review-popup.mjs`, `review-session.mjs`, `tab-events.mjs`.
- `desktop/personal-browser/chrome-pair/`: `pair.mjs`, `popup.css`, `read-worker.mjs`, `site-policy.mjs`, `site-popup.mjs`.
- `desktop/surfaces/`: `documents.tsx`, `pair-client.tsx`, `pair-diagnostic.tsx`.
- `tests/frontend/appearance-regressions.test.tsx`.
- `tests/frontend/design-states.test.tsx`.
- `tests/frontend/e2e/theme-contrast.spec.ts`.

### J.3. İncelenmeyen adaylar ve hariç tutulanlar

211 aday içinden içeriği okunmayan 10 dosya:

| Dosya | Durum / neden |
|---|---|
| `desktop/browser-image/seccomp_profile.json` | UI tasarım kaynağı değil; ayrıntılı inceleme yapılmadı |
| `desktop/chrome-session-extension/manifest.json` | İçerik incelemesi tamamlanmadı |
| `desktop/personal-browser/chrome-pair/manifest.json` | İçerik incelemesi tamamlanmadı |
| `desktop/tsconfig.json` | Ayrıntılı inceleme tamamlanmadı |
| `desktop/chrome-session-extension/popup.html` | Üretim ilişkisi doğrulandı; çıktı içeriği ayrı denetlenmedi |
| `desktop/personal-browser/chrome-pair/pair-controls.js` | Üretilmiş bundle |
| `desktop/personal-browser/chrome-pair/pair.html` | Üretilmiş belge |
| `desktop/personal-browser/popup.html` | Üretilmiş belge |
| `desktop/personal-browser/review-popup.html` | Üretilmiş belge |
| `desktop/secret.html` | Üretilmiş belge |

Ayrıca kaynak ihlali sayımından çıkarılanlar:

- `desktop/ui/` bundle’ları.
- `dist/`, `.test-build/`, `desktop-artifacts/`.
- `node_modules` ve üçüncü taraf dağıtımları.
- Minified çıktılar, source map ve cache dosyaları.
- Binary icon/image dosyaları; görsel içerikleri değerlendirilmedi.
- Native Objective-C kaynaklarının olası görsel etkileri bu denetimde kapsamlı incelenmedi.

### J.4. Bulgu sayıları

Aşağıdaki sayılar yalnız **DS-01–DS-10 kayıtlarını** sayar:

| Sınıf | Kayıt sayısı |
|---|---:|
| Doğrulanmış hata | 3 |
| Tutarsızlık | 1 |
| Token adayı | 1 |
| Kabul edilebilir kullanım grubu | 4 |
| Belirsiz bulgu | 1 |
| **Toplam** | **10** |

- DS-01 üç literal kullanımını kapsar.
- DS-02 bir literal kullanımını kapsar.
- DS-03 iki utility kullanımını kapsar.
- Böylece doğrulanmış üç hata kaydında **altı kullanım konumu** vardır.
- Dokümantasyon tutarsızlığı hardcoded kullanım sayısına eklenmedi.
- Generated CSS tekrarları sayılmadı.

**Toplam hardcoded kullanım sayısı:** Doğrulanmış tam sayı üretilemedi.  
**Benzersiz hardcoded değer sayısı:** Doğrulanmış tam sayı üretilemedi.  
**Bütün kabul edilebilir occurrence’ların sayısı:** Üretilmedi; yukarıdaki dört sayı occurrence değil kayıt grubudur.

Regex eşleşmelerini bu eksik sayıların yerine koymak; SVG koordinatlarını, veri sınırlarını, tema tanımlarını ve gerçek ihlalleri aynı sepete atacağı için yapılmadı.

### J.5. Sorun kayıtlarının dosya dağılımı

| Dosya | Kayıt |
|---|---|
| `snapshot-fork.css` | DS-01 |
| `statistics.css` | DS-02 |
| `components/ui/trace.tsx` | DS-03 |
| `components/ui/navigation-menu.tsx` | DS-03 |
| `desktop/README.md` | DS-04 |
| `foundation.css` | DS-05; DS-06 için katman kaynağı |
| `ui-controls.css` | DS-05 |
| `components/ui/calendar.tsx` | DS-05 |
| `components/ui/popover.tsx` | DS-06 |
| `components/ui/dropdown-menu.tsx` | DS-06 |
| `components/ui/dialog.tsx` | DS-06 |

Birden fazla dosyaya yayılan DS-03/05/06 kayıtları toplamda tekrar sayılmadı.

---

## K. Önceliklendirilmiş iyileştirme önerileri

### Yüksek öncelik

**Doğrulanmış yüksek öncelikli sorun yok.**

Bu denetimden hareketle theme engine, ortak UI katmanı veya CSS mimarisini yeniden yazmak gerekçelendirilmez.

### Orta öncelik

Doğrulanmış orta öncelikli düzeltme yok.

**Doğrulama önceliği orta:** Gerçek bir dialog içindeki menu/popover portal senaryolarını incelemek. DS-06 doğrulanmadan layer değerlerini topluca değiştirmemek.

### Düşük öncelik

1. **DS-01:** Snapshot bildirimindeki viewport spacing değerlerini mevcut token’lara bağlamak.
2. **DS-02:** Heatmap focus yükseltmesini mevcut `--layer-raised` ile ifade etmek.
3. **DS-03:** İki bileşendeki süreyi mevcut motion rollerinden biriyle eşlemek; dormant/conditional kullanım durumunu korumak.
4. **DS-04:** README’de semantic renk ve tema sahipliğini doğru dosyalara yönlendirmek.

### İsteğe bağlı iyileştirmeler

- Disabled opacity politikasını belgelemek; ortaklaştırma gerekiyorsa kontrol türleri arasındaki amaçlı farkları korumak.
- `shell-surfaces.css` override sahipliğini geliştirme dokümanında daha görünür kılmak.
- Doğrudan tüketicisi saptanmayan dört alias/token için amaçlı rezerv veya kullanılmayan tanım ayrımını yapmak.
- Token kullanım envanterini yalnız `var()` değil TSX prop’ları, Tailwind utility’leri, `theme()` ve runtime üreticileriyle birlikte doğrulayan bir yöntem kullanmak.

### Değiştirilmemesi gereken yapılar

- Yetkili palette/token kaynaklarındaki ham değerler.
- Foundation ile semantic alias katmanının ayrımı.
- Ortak UI primitive’leri ile ekran composition’ının ayrımı.
- Standalone çıktıları aynı kaynaklardan üretme yaklaşımı.
- Runtime ölçümlerinin global design token yapılmaması.
- SVG artwork’ünün UI semantic renklerine zorlanmaması.
- Reduced-motion, forced-colors ve `[hidden]` korumaları.
- Teknik layout sabitlerinin sırf `px` içeriyor diye ortaklaştırılmaması.

### Ek doğrulama gerektiren konular

- Dialog içi portal stacking.
- Light/dark temalarda gerçek computed contrast ve translucent yüzeyler.
- UI zoom ile native titlebar/viewport geometrisi.
- Standalone belgelerin aktif kullanıcı temasını izleme beklentisi.
- Mevcut generated dosyaların kaynaklarla güncelliği.
- Nihai bundle’daki bütün stylesheet sırası.
- Eksiksiz hardcoded occurrence sınıflandırması ve token tüketici matrisi.

**Sonuç:** İncelenen mimari tutarlı bir çekirdeğe sahip. Kanıtlar, küçük ve yerel düzeltmeleri destekliyor; kapsamlı refactoring’i desteklemiyor. Buna karşılık bu rapor, bütün görsel kaynakların ve bütün literal kullanımların eksiksiz kapatıldığı bir denetim sertifikası olarak değerlendirilmemelidir.