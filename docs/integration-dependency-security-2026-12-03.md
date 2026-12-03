# Integration bağımlılık güvenliği — 2026-12-03

## Durum ve kapsam

**Tam audit başarısız: 21 advisory kaydı (18 high, 3 moderate).** Bunlar 21 bağımsız uygulama istismarı olarak yorumlanmaz; birden fazla kayıt aynı arşiv işleme sınıfını ve bağımlılık yollarını kapsar. Draft PR inceleme içindir; güvenlik kapısı, main merge ve yayın onayı değildir.

Önceki onaylı düzeltmeler: Electron `44.2.0 → 44.9.1`, React Router `8.5.0 → 8.5.3`, uyumlu üst bağımlılık ASAR `4.3.0 → 4.3.4`; ilgili zincirde glob `13.0.6 → 14.0.7` ve minimatch `11.0.10`. brace-expansion `1.1.22 / 2.1.8 / 5.1.2`, fast-uri `3.1.9`, tar `7.5.24`; cross-spawn `7.1.2` korunur. Eski minimatch zincirleri aşağıdaki gibi kalır. Dört mevcut dar override yalnız üst bağımlılıkların izin verdiği patch sürümlerini seçer. Son doğrulama turunda yeni bağımlılık/override değişikliği veya advisory bastırması yapılmadı.

Başarılı Node `22.22.2` frozen kurulum ve `pnpm audit --prod` sonucu yeniden kullanıldı; yeni audit döngüsü başlatılmadı. Kaynak lockfile ile frozen kurulumun `node_modules/.pnpm/lock.yaml` kopyası byte olarak aynı; önceki bağımlılık kanıtı da aynı (955 paket, 535 engine koşulu). Lockfile SHA-256: `67428ccff57ced1203fde131039269a2564d7640c85b8fcda7cd84e820fcc62d`.

## Kalan risklerin sınıflandırılması

| Paket / kayıt | Gerçek zincir ve ortam | Neden burada kapatılmadı? |
| --- | --- | --- |
| tar `7.5.24`: 19 (18 high, 1 moderate) | `electron-builder@26.15.3 → app-builder-lib@26.15.3 → tar`; ayrıca `app-builder-lib → @electron/rebuild@4.2.0 → node-gyp@12.4.0 → tar` ve doğrudan geliştirme bağımlılığı `node-gyp → tar`. Build, CI, arşiv/paketleme ve native derleme araç zinciri. | app-builder-lib `^7.5.7`, node-gyp `^7.5.4` ister. Düzeltmeler 8.x gerektirir (bir kayıt en az `8.0.2`). İncelenen uyumlu app-builder-lib `26.18.0` da tar 7.x ister. 8.x override bu sözleşmeleri aşar; uyumluluk kanıtı olmadan uygulanmadı. |
| minimatch `9.0.9 / 10.2.6`: 2 moderate | `electron-builder → app-builder-lib → @electron/universal@2.0.3 → minimatch@9.0.9`; ayrıca `app-builder-lib → minimatch@10.2.6`. Paket dosyası eşleştirme ve universal paketleme araç zinciri. | universal `^9.0.3`, app-builder-lib `^10.2.5` ister. İki düzeltme sırasıyla `>=11.0.1` ve `>=11.0.8` gerektirir. İncelenen app-builder-lib `26.18.0` eski aralıkları korur. 11.x'i zorlamak uyumsuz major override olur. |

- **Dağıtılan uygulama:** Mevcut production audit bu iki paket için bulgu göstermiyor. Bu, bütün uygulamanın güvenli olduğunun veya build çıktısının etkilenemeyeceğinin kanıtı değildir; build ortamının ele geçirilmesi dağıtılan çıktıyı etkileyebilir.
- **Build/CI/paketleme:** tar kayıtları saldırgan kontrollü arşivlerde symlink/path containment ihlali, PAX/başlık ayrıştırma farklılıkları, süreç çökmesi, kilitlenme ve kaynak tüketimi riskleri içerir. minimatch kayıtları saldırgan kontrollü pattern'lerde amplifikasyon/DoS ve `escape()` literal eşleşme sözleşmesi ihlalidir. Etki, ilgili API ve girdinin kullanılmasına bağlıdır; bu projede her kayıt için exploit yeniden üretilmedi.
- **İlişkisizliği kanıtlanmış bildirim:** Bu kategoride topluca kapatılan kayıt yok. `devDependency` etiketi güvenlik kanıtı sayılmadı. `scripts/build-checkpoint-native.mjs` node-gyp'ı Windows'ta çağırır; macOS turunda bu yolun çalışmaması diğer build/CI ortamlarını güvenli yapmaz. `scripts/verify-package.mjs` içindeki sistem `tar` komutu npm `tar` paketiyle aynı bileşen değildir.
- **Uyumsuzluk nedeniyle uygulanamayan düzeltme:** Güvenli sürümler mevcut fakat ilgili parent aralıklarının dışındadır. Riskler kabul edilmiş veya çözülmüş sayılmadı; ayrı onaylı uyumluluk çalışması gerektirir.

## Mevcut audit kayıtları

Bağlantılar mevcut audit ve daha önce okunmuş resmî GHSA kayıtlarından alınmıştır; yeni tarama değildir. Seviyeler upstream advisory seviyeleridir, doğrulanmış uygulama istismarı derecelendirmesi değildir.

| Advisory | Paket | Seviye | Düzeltilmiş sürüm aralığı |
| --- | --- | --- | --- |
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | minimatch | moderate | `>=11.0.1` |
| [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) | minimatch | moderate | `>=11.0.8` |
| [GHSA-25mm-r35j-6hgm](https://github.com/advisories/GHSA-25mm-r35j-6hgm) | tar | high | `>=8.0.0` |
| [GHSA-mhqm-9wj8-w7r4](https://github.com/advisories/GHSA-mhqm-9wj8-w7r4) | tar | high | `>=8.0.0` |
| [GHSA-jmj2-9c5q-vw73](https://github.com/advisories/GHSA-jmj2-9c5q-vw73) | tar | high | `>=8.0.0` |
| [GHSA-hqgx-p3r3-2cfg](https://github.com/advisories/GHSA-hqgx-p3r3-2cfg) | tar | high | `>=8.0.0` |
| [GHSA-gvrf-jx37-rjv5](https://github.com/advisories/GHSA-gvrf-jx37-rjv5) | tar | high | `>=8.0.0` |
| [GHSA-6wwr-g865-f46r](https://github.com/advisories/GHSA-6wwr-g865-f46r) | tar | high | `>=8.0.0` |
| [GHSA-4pf9-5fpx-xmr6](https://github.com/advisories/GHSA-4pf9-5fpx-xmr6) | tar | high | `>=8.0.0` |
| [GHSA-3wwj-8j6r-q339](https://github.com/advisories/GHSA-3wwj-8j6r-q339) | tar | high | `>=8.0.0` |
| [GHSA-98v3-7xjr-fg83](https://github.com/advisories/GHSA-98v3-7xjr-fg83) | tar | high | `>=8.0.0` |
| [GHSA-wpwg-r92p-fjjh](https://github.com/advisories/GHSA-wpwg-r92p-fjjh) | tar | high | `>=8.0.0` |
| [GHSA-rgjp-p5j7-w36x](https://github.com/advisories/GHSA-rgjp-p5j7-w36x) | tar | high | `>=8.0.0` |
| [GHSA-qv2w-fc3h-pm27](https://github.com/advisories/GHSA-qv2w-fc3h-pm27) | tar | high | `>=8.0.0` |
| [GHSA-p96f-8xj2-g85p](https://github.com/advisories/GHSA-p96f-8xj2-g85p) | tar | moderate | `>=8.0.0` |
| [GHSA-mpg7-vg3p-wc3m](https://github.com/advisories/GHSA-mpg7-vg3p-wc3m) | tar | high | `>=8.0.0` |
| [GHSA-ffhw-4r4q-5cwv](https://github.com/advisories/GHSA-ffhw-4r4q-5cwv) | tar | high | `>=8.0.0` |
| [GHSA-7c32-79xj-j3jp](https://github.com/advisories/GHSA-7c32-79xj-j3jp) | tar | high | `>=8.0.2` |
| [GHSA-72fp-85cc-g945](https://github.com/advisories/GHSA-72fp-85cc-g945) | tar | high | `>=8.0.0` |
| [GHSA-xm6h-2993-3ch9](https://github.com/advisories/GHSA-xm6h-2993-3ch9) | tar | high | `>=8.0.0` |
| [GHSA-9hmx-4f52-v64x](https://github.com/advisories/GHSA-9hmx-4f52-v64x) | tar | high | `>=8.0.0` |
