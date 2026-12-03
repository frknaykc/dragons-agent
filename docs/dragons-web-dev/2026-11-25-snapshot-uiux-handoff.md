# Snapshot F1/F2 — UI/UX handoff (2026-11-25)

## Sonuç ve kapsam

İki sınırlı F2 UI kusuru düzeltildi; **bağımsız functional review `deleg_0dfc92a8` PASS, parent sonlu kapsam kabulünü kaydetti**. W8–W10 partial kalır; bu belge bütün milestone/release kabulü değildir. Mevcut TS/React/Nanostores/Vite/sandboxed Electron mimarisi korunmuştur.

Parent, review sonrası 9 source + 20 artifact + 3 bundle + 7 runtime input hash'ini yeniden doğruladı. Reviewer kaynak/harness incelemesi yaptı; test/build/launch tekrarlamadı. Aşağıdaki reviewer-bekliyor ifadeleri tarihsel checkpoint'tir; açık canlı/platform/release sınırları geçerlidir. Bu kabul notu manifest doğrulamasından sonra eklendiğinden manifestteki bu belgenin hash'i tarihsel snapshot'a aittir; kaynak, test, bundle ve kanıt dosyaları değiştirilmedi.

Başlangıç HEAD: `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c`; **478** önceden mevcut porcelain kayıt. Aggregate Git diff bu pass'e atfedilmez. Başlangıç kaynak SHA'ları ve durum kaydı ayrı evidence dizinindedir.

### Değişen kaynaklar

- `desktop/src/SnapshotFork.tsx`: outcome incelemesinin Escape sonrası focus'u yeniden mount edilen **Inspect snapshot outcome** düğmesine döner. **Dismiss result** sonrası outcome kaldırıldığı için önceki Import düğmesi fallback olarak korunur. Ref'ler yalnız focus hedefidir; private body, consent, commit state, invalidation ve host çağrıları değiştirilmez.
- `desktop/src/snapshot-fork.css`: `.snapshot-dialog` → `.profile-dialog.snapshot-dialog`. Geç yüklenen genel profile-dialog kuralının snapshot genişlik/yükseklik sınırını ezmesi giderilir; mevcut 760px ve viewport-bounded tasarım etkinleşir. Yeni renk/animasyon veya başka dialog değişikliği yok.
- `tests/frontend/snapshot-fork.test.tsx`: iki outcome yeniden-aç/kapat döngüsü ve Dismiss fallback regression'ı. Yeni test düzeltmeden önce yanlış Import focus'u nedeniyle başarısız oldu.
- Ortak workplan'ın yalnız **UI/UX** bölümüne scoped kanıt/sınırlar eklendi; bu handoff oluşturuldu.

`ImportedHistory.tsx`, `imported-history.css`, `SidebarSessions.tsx`, `App.tsx` aynı kaldı. Backend/runtime/protocol/learning değişmedi. Vite üç `desktop/ui/` çıktısını araçla yeniden üretti; generated dosyalar elle düzenlenmedi.

## Gerçek Electron bulguları

Scratch `electron-check.mjs`, mevcut `tests/fixtures/desktop-real-host-app.mjs` üzerinden gerçek host/bridge/preload/sandbox ve mevcut production bundle'ı kullanır. Disposable HOME/USERPROFILE/XDG/TMP, ayrı profile/config/session/workspace; whitelist Electron environment; credential-free literal-loopback endpoint (model turu başlatılmaz). Fixture initialization marker, ilgisiz `.env` fixture probe'larını atlar. Yalnız oluşturduğu Electron process/root kapanır/silinir. Gerçek kullanıcı uygulaması/verisi kullanılmaz; screenshot alınmadı.

- Baseline'da modal üç genişlikte de **480px** idi; outcome yeniden açılıp Escape ile kapatılınca focus Import'a dönüyordu. `electron-baseline.json` bu iki gözlemi saklar (exit 0 gözlemsel baseline'dır, bütün acceptance pass değildir).
- Final native BrowserWindow boyutları **640×480 / 960×720 / 1440×900**; modal rect'leri sırasıyla `(16,24,608,432)`, `(100,24,760,672)`, `(340,24,760,852)`. Ortalanmış ve viewport içinde. Minimum genişlikte mevcut **Toggle sidebar** ile giriş erişilir.
- İlk focus source select; Tab/Shift+Tab wrap, Escape ve entry/outcome focus dönüşü geçti. Consent'e focus ile modal scroll olur; preview/retained history `<pre>` klavye focus + End alır. Gerçek scroll boyutları kaydedildi; bütün content'in screen-reader tarafından okunması iddia edilmez.
- 160 karakterlik başlık eki, gerçek UUID, 9000 karakterlik kesintisiz literal ve 300 satır sentetik kaynak; gerçek bounded snapshot display/retention yolundan geçer. Dialog/pre yatay overflow yok. Workspace F1 paneli üç boyutta viewport içinde ve yatay overflow yok; panel ve pre dikey scroll içerir. Keyfi uzun geçersiz ID veya bütün native select popup metinlerinin görünürlüğü iddia edilmez.
- Literal `<img ...>`, `@file(...)` text olarak kalır; preview altında link/img/script/iframe oluşmaz. Retention/cost/source-untouched facts, omissions, authority non-inheritance açıklamaları ve fresh consent korunur; ek gizleme yok.
- Gerçek preview → consent → fork → ayrı Open başarılı; kaynak dosya byte-for-byte aynı, hedef canlı `messages` boş, snapshot source identity doğru. Command trace'te `send` yok; renderer HTTP(S) ve pageerror sıfır. Provider gönderimi/token maliyeti bu run'da ölçülmedi.
- Computed backdrop `blur(5px)`, surface `rgb(27,27,27)`, foreground `rgb(232,232,232)`, focus `rgb(196,162,84)` ve 2px outline. OS reduced-motion emülasyonunda animation none. No purple override/new motion.
- `contrast-samples.json`: yalnız default Dragon-dark F1 opak CSS çiftleri için text/surface **14.057594:1**, secondary/surface **6.828280:1**, focus/surface **7.089313:1**. All-theme/state, ancestor-opacity/raster composition veya WCAG certification değildir.

İlk Electron denemesi 640px'te kapalı sidebar'ı açmadan Import beklediği için timeout oldu: **harness hatası**, ürün RED değil. Final script mevcut sidebar toggle'ını kullanır. `electron-final.json` içinde tarihsel olarak `initialFocus` adlı alan preview click sonrası active text'tir; gerçek initial-source-focus ayrı assertion ile doğrulanır.

## Çalıştırılan doğrulamalar

CWD `<home>/Desktop/DragonsAgent`. Tüm komutlarda HOME/USERPROFILE=`$E/home`, XDG_CONFIG_HOME=`$E/config`, TMPDIR=`$E/tmp`; `$E` aşağıdaki evidence köküdür. Tam argv/env/exit/süre: `commands.json`.

```sh
./node_modules/.bin/vitest run --config desktop/vitest.config.ts tests/frontend/snapshot-fork.test.tsx -t 'returns focus to the outcome entry'
# RED: 1 failed / 40 skipped (yanlış focus); focus-red.log
./node_modules/.bin/tsc -p desktop/tsconfig.json --pretty false
# exit 0; kaynak ve tests/frontend kapsamlı noEmit static check
./node_modules/.bin/vitest run --config desktop/vitest.config.ts tests/frontend/snapshot-fork.test.tsx tests/frontend/snapshot-fork-bridge.test.tsx tests/frontend/imported-history.test.tsx tests/frontend/imported-history-routing.test.tsx
# 75 passed / 4 files; snapshot 41, bridge 1, history 27, routing 6
./node_modules/.bin/vite build --config desktop/vite.config.ts
# exit 0; 237ms; mevcut >500kB chunk advisory
node "$E/electron-check.mjs" final
# exit 0; completed:true, issues:[], pageErrors:[], network:[]
```

Yeni kaynak sonrası broad frontend/renderer/backend/release gate tekrarlanmadı. Önceki 121/121 frontend ve 87/87 renderer sonuçları önceki F2 snapshot'ın tarihsel kanıtıdır; bu pass'in sonucu diye sunulmaz. Etkilenen 75 frontend testi final kaynakta yeniden çalıştı.

## Evidence ve reviewer girişi

Evidence kökü: `<home>/.hermes/profiles/naxoziwus/cache/scratch/snapshot-uiux-20261125/`.

- `before.json`, `before-test.json`, `before-status.txt`: değişiklik öncesi scoped hash/status.
- `scoped-uiux.patch`: baseline'dan bu pass'in TS/CSS/test/plan farkı; aggregate HEAD diff değildir.
- `commands.json`, `*-final.log`, `desktop-tsc.log`, `focus-red.log`, `electron-{initial,baseline,final}.json`: gerçek komut/sonuç/ara-deneme kayıtları.
- `electron-check.mjs`: tekrar çalıştırılabilir scratch harness; repo fixture/dependency değiştirilmedi. Eski initial/baseline denemelerindeki harness sürümleri ayrıca snapshot edilmedi; sonuçları tarihsel kayıt, final script final acceptance içindir.
- `verified-manifest.json`: final source, kullanılan fixture/runtime girdileri, evidence ve üç bundle artifact'ının SHA-256'ları; önce/sonra scope ve plan-section sınırı doğrulaması.
- Eski F2 manifesti değiştirilmedi: SHA `f25dfcc053fe0dd0c2069c459c29bd481b0a9874439944efc4c71fc97a60acf1`. Yeni bundle hash'leri yalnız yeni manifestte bulunur.

## Açık sınırlar

- Functional reviewer F1 route-key/null-context invalidation, pending/unknown/committed sonuçları ve ayrı Open semantiğini bağımsız değerlendirmeli. Bilinen durability-unconfirmed commit commit olarak kalır; COMMIT_UNKNOWN/lost reply blind retry yok. Window-lifetime body-free unknown uyarısı korunur, restart reconciliation/recovery eklenmedi.
- Error/loading/empty/busy/uncertain ve omission disclosure durumları deterministic testlerde korunur; her biri için gerçek Electron screenshot/geometry/contrast matrisi **UNRUN**.
- All-palette light/dark kontrast, VoiceOver/manual accessibility, uygulama motion tercih kombinasyonları, SessionDetails F1 reader'ın gerçek Electron boyut matrisi, arbitrary long-ID sınırları **UNRUN**. Workspace F1 gerçek geometry ile iki-reader deterministic lifecycle kanıtları karıştırılmamalı.
- Gerçek provider, installed-app/restart recovery, macOS signing/notarization, Windows/Linux ve release kabulü **UNRUN**. Stage/commit/push/dependency kurulumu yapılmadı.
