# Statistics — kompakt ekran

## Context

Hedef: Referanstaki okuma sırasını koru: önce üç sayı, sonra iki grafik, ardından sıralamalar ve açılır envanter. Ekranı doldurmak için yeni sayı üretme. Başarı oranı, token türleri, MCP çağrıları ve proje trendi mevcut sözleşmede yok; gösterilmeyecek. Sayfalı envanterden toplam oturum sayısı veya ortalama bağlam çıkarılmayacak.

- Electron renderer: React 19, TypeScript, Vite, Recharts ve yerel SVG. `desktop/src/App.tsx` ve `Workspace.tsx` gezinmeyi ve çalışma alanını yönetiyor; değişiklik Statistics görünümüyle sınırlı.
- `desktop/src/Statistics.tsx` bugün üç KPI, takvim, sıralamalar, dönem karşılaştırması ve açık proje/oturum listelerini alt alta gösteriyor. `desktop/src/statistics.css` içerik genişliğini 960 px ile sınırlıyor.
- `desktop/src/statistics/{model.ts,CalendarHeatmap.tsx,ComparisonBars.tsx,Indicators.tsx}` mevcut hesapları, grafik etiketlerini ve klavye etkileşimlerini sağlıyor. `statistics-read.ts` ve `src/desktop/statistics-contracts.ts` salt okunur veri sınırı; API, host, telemetri, bağımlılık veya demo profili değişmeyecek.

## Work items

- **W1** — Başlığı ve KPI şeridini sadeleştir `[frontend]` `[ ]`
  Rationale: Geri düğmesi, Statistics başlığı ve tek kapsam/tarih satırı yeterli. «Reported tokens / Recorded runs / Active days» kartlarında ad ve değer kalsın; kısmi kapsamı kısa işaretle belirt. Tekrarlanan paragrafları kaldır; ölçüm başlangıcı, ölçülen gün sayısı ve token toplamının fatura olmadığı bilgisi klavyeyle açılan ölçüm ayrıntısında erişilebilir kalsın.
- **W2** — İki ana grafiği aynı satıra, dört sıralamayı altına yerleştir `[frontend]` `[ ]`
  Rationale: Solda günlük çalıştırmaların SVG ısı haritası, sağda aynı verinin 30/60/90 günlük örtüşen pencereleri (Recharts, kesin sayı ve ölçülen gün paydası) olacak. Alt sırada Models/runs, Skills/inclusions, Bots/starts ve Projects/reported tokens: en çok beş satır, ortak başlangıç çizgisi, sıra–ad–değer hizası. İlk üçünde mevcut liderle orantılı segmentleri, projelerde mevcut yatay Recharts çubuklarını kullan; uzun adlar çubuğu başka satırın değeriyle eşleştirmesin.
- **W3** — Envanteri iki kısa açılır satıra indir `[frontend]` `[ ]`
  Rationale: «Known projects» ve «Session context» başlangıçta kapalı olsun. Açılınca aktif profilin tüm mevcut sayfalarına First/Next ile ulaşılabilsin; satıra bakmak oturumu açmasın. İki liste ayrı yükleme/hata/yeniden deneme ve süresi dolan sayfa durumlarını korusun. Bağlamda birim, kullanılan/azami, ölçüm zamanı ve gerçek yüzde (>100 dahil) kaybolmasın. Boş liste, ölçüm yok ve ölçülen `0` ayrı durumlar; hiçbirinde sahte seri çizme.
- **W4** — Yerleşimi pencereye değil kullanılabilir alana bağla `[ui]` `[ ]`
  Rationale: `statistics.css` içinde kapsayıcı sorguları kullan. İçerik ≥800 CSS px: 3 KPI / 2 grafik / 4 sıralama; 600–799 px: 3 / 2 / 2; <600 px: grafik ve sıralamalar tek sütuna, KPI’lar okunabildiği kadar yan yana. İnce tema sınırı, tek vurgu, tabular rakamlar, yaklaşık 8 px aralık ve 10–12 px panel dolgusu kullan. Isı haritasında küçük kareler, görünür odak ve renkten bağımsız bilinmeyen işareti kalsın. Yükseklik kazanmak için yazı küçültme, etiket kesme veya içeriği gizleme.
- **W5** — Yoğunluğu ve davranışı gerçek Electron alanında doğrula `[ui]` `[ ]`
  Rationale: İzole geçici HOME ile 1280×800, 960×800 ve 640×800 CSS px pencere iç boyutlarında, varsayılan gezinme açıkken boş/dolu profili incele. Her çekimde pencere iç ölçüsünü, Statistics kapsayıcısının **ölçülen genişliğini** ve kaydırma alanının **görünür yüksekliğini** kaydet; PNG fiziksel pikselini yerleşim ölçüsü sayma. 1280×800’de başlangıçta 3 KPI ve iki grafiğin tamamı ile sıralamaların ilk satırı kaydırmadan görünmeli. Diğer boyutlarda W4’teki gerçek genişliğe uygun sütunlar, sayfa düzeyinde yatay taşma ve etiket çakışması olmaması şart. Açık/koyu tema ekran görüntülerini ve kutu ölçülerini karşılaştır.

  Uygulama sonrası: `pnpm desktop:typecheck`, `TZ=America/New_York pnpm test:frontend tests/frontend/statistics.test.tsx` ve `pnpm test:desktop-e2e statistics.spec.ts`. `tests/frontend/e2e/statistics.spec.ts` içinde sayfalamadan önce ilgili ayrıntıyı klavyeyle aç; iki listenin son sayfasını, takvim ok/Home/End odağını, azaltılmış hareketi, kontrastı ve Escape/Geri ile aynı taslağa odak dönüşünü doğrula. Kullanıcı demo verisini kabul testi için okuma veya değiştirme.

## API contracts

## Backend

## Frontend

## UI/UX

## Review
