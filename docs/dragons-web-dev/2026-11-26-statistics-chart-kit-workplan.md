# Desktop Statistics: altı panel için grafik kiti

## Context

**Öneri:** Referansların görsel düzenini kullanalım; gösterdikleri sayıları değil. İlk sürüm yalnız mevcut ölçümleri çizsin. Bu bir onay planıdır: uygulama, bağımlılık kurulumu ve yeniden başlatma yapılmayacak. Yeni telemetri veya IPC ayrı bir karar gerektirir.

- `desktop/src/Statistics.tsx` ve `statistics.css`: React 19 / Electron görünümü. Vite 8, Tailwind 4 ve Motion mevcut; Recharts 3 yalnız Desktop arayüzünde kullanılacak.
- `src/desktop/statistics-contracts.ts`: kapsam **etkin profilin tüm çalışma alanlarıdır**, tüm profiller değil. Özet, sayfalı proje envanteri ve sayfalı oturum bağlamı ayrı kalır. `statistics-read.ts` okuma, yeniden deneme ve geçersizleşmeyi yönetmeye devam eder.
- Her sayı birimi ve dönemiyle okunur: `partial` elde kalan kanıt, `null` ölçülmedi, `0` ölçülmüş sıfırdır. Demo verisi yalnız açıkça etiketlenmiş örnek veya test içindir; gerçek görünümün boşluklarını doldurmaz.

| Panel | Gösterilecek veri ve çizim kararı |
|---|---|
| Etkinlik takvimi | `activity.days`: gün başına tamamlanan çalışma. Yerel SVG’de satırlar Pzt–Paz, sütunlar hafta; ay başlıkları host’un takvim tarihine göre hizalanır. Sabit lejant: **0 / 1–7 / 8–15 / 16+ / ölçülmedi**. Aralık dışı hizalama hücresi ölçülmemiş gün değildir. |
| Numaralı sıralamalar | İlk beş model **çalışma**, skill **bağlama dahil edilme**, bot **başlatma** sayısıyla listelenir. Her listede sıra ve kesin sayı yazılır; SVG segmentleri yalnız o listenin liderine göre ölçeklenir, pazar payı göstermez. |
| MCP / proje çubukları | Üretimde **bildirilen tokena göre ilk beş proje**: `projectTokens` için Recharts 3 `ResponsiveContainer` + yatay çubuklar (`BarChart layout="vertical"`), sıfır tabanlı token ekseni ve metinsel değerler. Sayfalı `projects` listesi korunur. MCP çağrı sayısı yok; proje çubuğuna MCP etiketi verilmez. |
| Bağlam kadranı | Sayfalı oturum satırında turuncu segmentli yerel SVG; yanında `used / maximum`, birim ve `measuredAt`. Karakter uygulama bütçesidir; token model kapasitesidir. Payda geçersizse veya ölçüm yoksa doluluk oranı çizilmez. |
| Temel ölçüm kartları | `totalTokens` → bildirilen token (fatura değil); `activity.days` → gösterilen aralıkta kaydedilmiş çalışmalar ve çalışma kaydı olan günler. Kısmi kapsam ve dönem kartta kalır; ilk beşten veya tek envanter sayfasından profil toplamı çıkarılmaz. |
| Son 30 / 60 / 90 gün | `asOf` gününde biten, iç içe üç takvim penceresinde **kaydedilmiş çalışma adedi**. Recharts 3 ortak eksenli üç çubuk; her değerde ölçülen gün/pencere uzunluğu yazılır. Bilinen gün yoksa çubuk yoktur. Bunlar ardışık dönemler, büyüme yüzdesi veya token toplamı değildir. Dönemsel **token** karşılaştırması için tarihli token serisi gerekir; mevcut özette yoktur. |

## Work items

- **W1** — Veri eşlemesini ekran kodundan ayır `[frontend]` `[x]`
  Rationale: `desktop/src/statistics/` altında salt sunum modeli günleri, kapsamı, birimleri ve üç pencereyi bir kez hesaplasın. Bilinmeyeni sıfıra çevirme; tarih anahtarlarını tarayıcı saat dilimine kaydırma.
- **W2** — Tekrar kullanılabilir çizim bileşenlerini oluştur `[frontend]` `[x]`
  Rationale: `CalendarHeatmap`, `SegmentedRank`, `ComparisonBars`, `ContextDial` ve `MetricTile` veri alsın, IPC çağırmasın. İki çubuk paneli aynı Recharts bileşenini kullansın; Recharts 3 onaydan sonra yalnız paketlenen Desktop geliştirme bağımlılığı olarak eklensin.
- **W3** — Altı paneli mevcut gezinmeye bağla `[frontend][ui]` `[x]`
  Rationale: Dar pencerede tek sütun, görünür klavye odağı, takvimde ok tuşları ve renk dışında okunabilen değerler sun. Motion yalnız kısa panel geçişinde kullanılsın; azaltılmış hareket tercihinde Motion ve grafik animasyonları kapansın. Yükleme, boş, ölçülmedi ve hata/tekrar dene ayrı kalsın.
- **W4** — Kabulü sahte kayıtlarla doğrula `[frontend][ui]` `[x]`
  Rationale: `tests/frontend/statistics.test.tsx` (Vitest): eşik sınırları, ay/hafta geçişi, kesişen pencereler, kısmi kapsam, `null`/`0`, birim ve zaman. `tests/frontend/e2e/statistics.spec.ts` (Playwright/Electron): iki çalışma alanı dahil, yabancı profil hariç; sayfalama, açık/koyu tema, dar pencere, azaltılmış hareket ve Escape ile taslağa odak dönüşü. Testler uygulama onayından sonra çalıştırılır.

## API contracts

## Backend

## Frontend

- **W1:** `desktop/src/statistics/model.ts` host’un tarih anahtarlarını yerel saat dilimine dönüştürmeden hafta/satır, ay başlığı, sabit yoğunluk seviyesi, ölçülen gün sayısı ve 30/60/90 gün pencerelerini hesaplar. `asOf` anı yalnız pencere sonunu bulmak için host’un saat dilimine çevrilir. `desktop/src/statistics-read.ts` geçersiz bölgeyi, tarihi veya 90 günü aşan aralığı mevcut hata/yeniden dene yoluna gönderir.
- **W2:** `desktop/src/statistics/CalendarHeatmap.tsx` yerel SVG ve tek sekme durağı kullanır; odaklı gün ok tuşları, Home ve End ile değişir. `desktop/src/statistics/Indicators.tsx` içindeki `SegmentedRank`, `ContextDial` ve `MetricTile` kesin değerleri metin olarak verir. `desktop/src/statistics/ComparisonBars.tsx` iki karşılaştırmayı gerçek Recharts 3 `ResponsiveContainer` ve `BarChart layout="vertical"` ile çizer. Bu beş React renderer bileşeni yalnız prop alır; HTTP, IPC ve oturum yetkisi yoktur.
- **W3:** `desktop/src/Statistics.tsx` ve `desktop/src/statistics.css` altı paneli mevcut ekran, renk temaları ve geri dönüş odağına bağlar. Proje grafiğinin altındaki **Known projects** tüm envanteri sayfalar; oturum kadranı ayrı sayfalanır. Yeni uç nokta yok: `useStatisticsRead` aynı `statistics_read → DesktopStatisticsSummary`, `statistics_projects {cursor?} → DesktopStatisticsProjects`, `statistics_contexts {cursor?} → DesktopStatisticsContexts` okumalarını ve eski yanıtların geçersizleştirilmesini korur. Sunum durumu React’te yereldir. Grafik animasyonu kapalıdır; kısa ekran giriş geçişi azaltılmış harekette uygulanmaz.
- **W4 – ön yüz kanıtı:** `tests/frontend/statistics.test.tsx` için `TZ=America/New_York pnpm test:frontend tests/frontend/statistics.test.tsx`: **21/21 geçti**. Gerçek Recharts SVG geometrisi, ay/hafta/DST sınırları, 30/60/90 günün ilk ve son günü, `0` / `null`, geçersiz payda, biçim, zaman, klavye odağı, sayfalama ve eski yanıtların reddi doğrulandı. `pnpm desktop:typecheck` ve `pnpm build:desktop-ui` geçti. Renderer 1.670,98 kB (gzip 505,70 kB); Vite büyük parça uyarısı verdi. Host’un üç yerel varlık sınırı değişmedi.

### Notes/risks for next role:
- **W3/W4 `[~]`:** Ön yüz uygulaması ve odaklı testleri tamam; gerçek Electron penceresi kabulü bekliyor. `tests/frontend/e2e/statistics.spec.ts` SVG odak/renk/hafta dizilimi, çubuklar, dar pencere, azaltılmış hareket, açık/koyu tema, iki çalışma alanı, yabancı profil, sayfalama ve Escape/geri düğmesiyle taslağa dönüş için güncellendi. Bu rolde E2E çalıştırılmadı; UI/UX rolü yalıtılmış test profiliyle çalıştırmalı, demo profili kullanılmamalı.

## UI/UX

- **W3 — Altı panel:** Takvim noktaları, lejant ve seçili gün aynı grupta; yakın ay başlıkları farklı satırlarda kalıyor. Proje ve 30/60/90 grafiklerinde kesilen eksen adları ve tekrar listesi yerine tam etiket, kesin değer ve varsa gün kapsamı doğrudan çubukla hizalandı. Sayfalı envanter korundu; boş KPI kartlarında birbirini tekrar eden yokluk açıklamaları kaldırıldı.
- **W3 — Kadran:** Yüzde, kullanılan/maksimumdan hesaplanıyor ve ekran okuyucuya metin olarak da veriliyor. `0 / 200` → `0%`, `17 / 200` → `8.5%`, `265 / 200` → `132.5%`; yalnız yay %100’de doyar. Ölçüm yoksa veya payda sıfırsa kadranda `—` görünür, dolu segment çizilmez. Birim ve ölçüm zamanı satırda kalır.
- **W4 — Kabul:** `TZ=America/New_York pnpm test:frontend tests/frontend/statistics.test.tsx` **30/30**; `pnpm desktop:typecheck` ve `pnpm build:desktop-ui` geçti. `node_modules/.bin/playwright test --config desktop/playwright.config.ts statistics.spec.ts --output "$TMPDIR/statistics-chart-ui"` gerçek macOS Electron penceresinde **2/2** geçti. Her senaryo geçici HOME, userData ve sentetik profil kullandı; kullanıcı demo verisine erişilmedi.
- **W4 — Görsel ve etkileşim kanıtı:** Açık Nous/koyu Dragon, boş/dolu profil, klavye odağı ve kontrast, azaltılmış hareket, Escape/geri ile korunmuş taslağa dönüş, iki çalışma alanı ve yabancı profilin dışlanması, proje/oturum sayfalaması doğrulandı. 640/960/1280 px’de ay yazılarının kutuları çakışmadı; uzun proje adları ile çubuklar hizalı kaldı. 720 px’de kartlar tek sütuna indi. Son koşumun yedi PNG’si repo dışında `$TMPDIR/statistics-chart-ui/` altında. Örnek: `statistics-Empty-and-measu-f0a70-gible-at-three-window-sizes/narrow-context.png` (1280×1600 fiziksel piksel, SHA-256 `14edd418b60965e34dbae22243efc57e6206ae40c336d594c28771ddbf366c15`).

### Notes/risks for next role:
- Bağımsız inceleme bekleniyor. VoiceOver ile manuel kullanım, imzalı/kurulu uygulama ve diğer işletim sistemleri sınanmadı. Vite’ın mevcut büyük parça uyarısı sürüyor (renderer gzip 505,80 kB).

## Review

### W1 — Takvim ve ölçüm modeli: NEEDS-FIX
- **Engel — geçersiz `asOf` sessizce başka güne taşınıyor.** `desktop/src/statistics-read.ts:9,24–28` biçimi ve `Date.parse` sonucunu kontrol ediyor; değerin aynı takvim anına geri yazılabildiğini kontrol etmiyor. Gerçek `valid("statistics_read", …)` işlevine bellekte `asOf: "2026-02-30T00:00:00.000Z"`, bölge `UTC` ve `day: "2026-03-02", count: 1` verildi: sonuç `true`, `activityModel(...).endDay` sonucu `2026-03-02`. Hata/yeniden dene yerine üç pencere Mart 2’de bitiyor. Aynı `stamp` denetimi `since` ve `measuredAt` için de kullanılıyor. Host normalde böyle bir `asOf` üretmiyor; kusur renderer’ın hatalı yanıtı kabul etmesinde. Kanonik ISO geri dönüş eşitliğiyle reddedilmeli (`src/profile-usage.ts:24` içindeki ölçüt gibi).
- **90 günlük üretici sınırı doğru.** `src/desktop/statistics-service.ts:102–111` yerel öğlenden `setDate` ile geri gidiyor. Sentetik kayıt ve sabit saatle gerçek `createStatisticsReader().summary()` → `validCalendar` zinciri `America/New_York` için denendi: ilkbahar geçişi sonrası `2025-12-10…2026-03-09`; sonbaharda tekrarlanan `01:30` saatinin iki örneğinde ve UTC ertesi güne geçtiğinde `2026-08-04…2026-11-01`. Dördünde de 90 benzersiz gün kabul edildi, bir gün daha eski anahtar reddedildi. `model.ts:43–53` ölçülmüş sıfırı kapsama alıyor, `null` günü toplamdan ve ölçülen gün sayısından çıkarıyor.

### W2 — Grafik bileşenleri: PASS
- İki karşılaştırma `ComparisonBars.tsx:13–21` içindeki ortak sıfır tabanlı Recharts grafiğini kullanıyor. `Indicators.tsx:14–49` sıralamayı kendi liderine oranlıyor; kadranda payda yoksa oran yok, kapasite aşımında yalnız yay doyuyor. Tam sayılar, birim ve ölçüm zamanı metinde korunuyor. `recharts@3.11.1` ve eş bağımlılığı `react-is@19.3.1` geliştirme bağımlılıkları; Recharts içe aktarımı yalnız Desktop çizicisinde.

### W3 — Ekran ve gezinme: PASS
- `Statistics.tsx:44–86` üç salt okunur komutu kullanıyor; `src/desktop/bridge.ts:431–439` bunları etkin profilin servisine yönlendiriyor. Proje ilk beşi sayfalı envanterden ayrı. Boş profilde sayı veya karşılaştırma çubuğu üretilmiyor. Takvimde tek sekme durağı, oklar/Home/End ve Escape ile taslağa dönüş var (`CalendarHeatmap.tsx:20–32`, `Statistics.tsx:61–80`).

### W4 — Kabul testleri: NEEDS-FIX
- Mevcut 30/30 ön yüz, 2/2 yalıtılmış Electron, `desktop:typecheck` ve Desktop derlemesi kanıtları geçerli; aynı koşumlar tekrarlanmadı. İki tema, dar pencere, çubuk hizası, sayfalama ve taslak odağı Electron testinde denetleniyor. Yedi PNG bulundu; `narrow-context.png` özeti kayıtla eşleşti.
- `tests/frontend/statistics.test.tsx:101–104` imkânsız **gün anahtarını** sınıyor; imkânsız **zaman damgasını** sınamıyor. W1 düzeltmesinin kabulü: yukarıdaki yanıt grafiği göstermeden `Try again` vermeli; yeniden denemede geçerli `asOf` ve geçerli artık gün kabul edilmeli.

### Güvenlik
- İncelenen değişikliklerde yeni IPC, dış ağ çağrısı, oturum açma yetkisi veya CLI çalışma zamanı bağımlılığı yok. Demo profiline erişilmedi.

### Genel karar: REJECTED
- Tek kabul engeli W1’deki zaman damgası doğrulaması ve onun W4 regresyon testi. İncelenen kapsam özeti: `ff11bc44ab52ca52bb2ae810680599d3f4a8e50254052fc446426e1820a20b51`.

### Notes/risks for next role:
- Düzeltme ve odaklı yeniden inceleme renderer okuma sınırıyla sınırlı; host takvim döngüsünde DST kusuru bulunmadı.

### Yeniden inceleme — W1/W4: PASS · Nihai karar: APPROVED

- `desktop/src/statistics-read.ts:9–13` ortak `stamp` denetiminde yalnızca sonlu ve `toISOString()` ile aynı dizgeye geri dönen zaman damgalarını kabul ediyor. Böylece `asOf`, `since` ve `measuredAt` için 30 Şubat sessizce 2 Mart’a dönüşmüyor.
- `tests/frontend/statistics.test.tsx:199–211` önceki bulgunun girdisini kullanıyor: geçersiz `asOf` için `Try again` görünüyor, etkinlik takvimi çizilmiyor; yeniden denemede `2028-02-29 · 1 completed run` gösteriliyor. Bildirilen RED koşumunda eski kod `Try again` üretemedi. Bağımsız odaklı tekrar (`-t 'rolled-over snapshot'`): **1/1 geçti**; diğer 30 test filtrelendi.
- Son sürüm için bildirilen kapılar: 43 dosyada **511/511** ön yüz testi, `desktop:typecheck`, `build:desktop-ui` ve **2/2** Electron geçti; bu incelemede tekrarlanmadı. Kapsam SHA-256: `3c2261be3fe4340791a32d083f2f73280210b0bcef09dda1ec77ee57f48d9c19`. Önceki ret kaydı korunmuştur; tek kabul engeli kapandı.
