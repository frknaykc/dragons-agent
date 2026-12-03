# Dragons Agent — macOS Apple Silicon durum raporu

**Tarih:** 15 Ekim 2026  
**Hedef:** Önce macOS Apple Silicon üzerinde kullanılabilir CLI ve Desktop; Windows ve Ubuntu tamamlaması Mac çıkışından sonra.  
**Okuma kuralı:** `[x]` geliştirme maddesi ile test edilmiş, kurulmuş ve yayıma hazır ürün aynı şey değildir. Bu rapor mevcut çalışma ağacını ve `ROADMAP.md` durumunu özetler; eski CI/paket başarılarını son yerel değişikliklerin kabulü saymaz.

## Faz 1 — Güvenilirlik ve çalışma güvenliği: geliştirme kapalı, yayın kapısı açık

1.1–1.5 CLI/Desktop geliştirme kabulü, checkpoint/rollback, fallback ve provider yönetimi işaretli. **Üretim yayını için ayrı açık kapılar:** M78 native güncelleme/geri alma, üretim imzası ve güvenilir kaynak, gerçek Mac kurulum/güncelleme kabulü ve son güvenlik incelemesi; Windows/Linux kabulü Mac önceliğinden sonra ayrılmalı. (`ROADMAP.md:57–112`; `docs/m78-secure-auto-update.md`)

## Faz 2 — Geliştirici deneyimi ve bağlam: geliştirme kapalı

2.1–2.6 LSP, inline context, session search, worktree, dinamik tool search ve programatik araç çalıştırma geliştirme kapsamında kabul edilmiş. Canlı sağlayıcı, gerçek GUI/PTY ve son kurulu Mac paket akışlarının önceki kaynak kabullerine genellenmemesi gerekir. (`ROADMAP.md:114–129`)

## Faz 3 — Genişletilebilirlik ve öğrenme: programatik geliştirme kapalı

3.1–3.6 Plugin SDK, hooks, incelenmiş katalog, Skills Hub, skill yönetimi ve curator için programatik kapsam işaretli. Otomatik CLI/Desktop katalog/hub deneyimi bu kabulün parçası değil; haricî Memory Provider kullanıcı tercihiyle **isteğe bağlı sonraki işe** taşınmış, Faz 3 kapanış koşulu değildir. (`ROADMAP.md:131–143`; `ROADMAP.md:309–311`)

## Faz 4 — Otonom çalışmalar: geliştirme kapalı, genel kabul açık

4.1–4.7 (cron, loop, hedefler, Kanban, worker, MoA, batch) geliştirme işaretli; bazı macOS arm64 paketli akışların geçmiş kabulü de var. **Bekleyen:** son değişikliklerle davranış/regresyon kapısı, macOS kurulu uygulama ve canlı sağlayıcı/lifecycle senaryoları; önceki paketli kabuller güncel çalışma ağacını onaylamaz. (`ROADMAP.md`, Faz 4 ve “Faz 4 sonrası toplu kabul”; `docs/platform-test-plan.md`)

## Faz 5 — Yürütme ve host ağı: geliştirme kapalı, gerçek ortam kabulü açık

5.1–5.5 için Docker, SSH, Linux Singularity/Apptainer ve güvenilir host HTTPS servis bileşenleri yazıldı; araç yetkilendirmesi korunuyor. **Mac ilk sürüm engeli:** macOS Docker/SSH ve host egress gerçek ortam kabulü, Mac'ten erişilebilen güvenilir uzak Linux HPC yolu ve son kaynak davranış kanıtı açık; yerel Linux Desktop kabulü ikinci dalgadır. (`ROADMAP.md`, Faz 5; `src/execution-backend-factory.ts`; `SECURITY.md`, yürütme sınırları)

## Faz 6 — Web ve UI: kısmi, kapalı değil

6.1 web arama/çıkarma ve 6.4 resmi X araması için isteğe bağlı bileşenler var; gerçek servis kabulü açık. 6.2'de Mac Apple Silicon için ağsız sandbox'lı Chromium, çok akışlı stdio/CDP köprüsü, izin listeli Unix CONNECT egress, gerçek sürücü ve CLI/TUI/Desktop opt-in yaşam döngüsü var. Önceki aralıklı `Browser request failed.` çapraz kapanan egress kanalına gecikmiş `END`/`DATA` çerçevelerinden kaynaklandı; iki köprü ucunda sınırlı tolerans ve regresyonlar eklendi. Güvenilir test opt-in'iyle maskesiz viewport PNG alınabilir; varsayılan kapalı, izinli origin/EXECUTE onayı ve 128 KiB sınırı korunur. Güncel Mac arm64 paketinde geçici izole profilde renderer→model→onay→gerçek `navigate`/`click`/`fill`/`screenshot` akışı art arda beş kez geçti; tanı kaldırıldıktan sonra PNG imzası/boyutuyla bir kez daha doğrulandı. Paket doğrulaması ve genel kurulu smoke geçti. Google ana sayfası kurulu pakette gezildi ve okundu; arama sonuç URL'si Google'ın `/sorry/index` robot kontrolüne yönlendi, sonuç okunamadı ve bu kontrol aşılmayacak. Farklı izinli sitelerde normal akış ve toplu Mac kabulü açık; üçüncü taraf cloud browser isteğe bağlı gelecekteki genişlemedir, 6.2 kapanış engeli değildir. 6.3'te yalnız Kanban **Refresh board** için koşullu IPC var, kendi pencere eylem sözleşmesinin tamamı ve kurulu uygulama/hassas görüntü kabulü açık. Dış uygulamalarda eylem kapalı kalır. (`ROADMAP.md`, Faz 6; `src/isolated-browser-launcher.ts`; `src/isolated-browser-driver.ts`; `SECURITY.md`)

**Yeni 6.2 ilk sürüm engeli:** Kullanıcının mevcut kişisel profil/oturumu ile kurulu Chrome/Firefox veya seçtiği sistem varsayılan tarayıcısı (Safari dahil) kullanılabilmeli. Şu anki Docker Chromium'u bunu yapmıyor. Bu kullanım, genel Desktop Computer Use yetkisi değil, yalnız seçilen tarayıcı/sekme ve izinli origin'lerle sınırlı ayrı bir tarayıcı yetkisi olacak. Gerçek kişisel profilde eylem ve kurulu uygulama kabulü henüz yapılmadı. (`ROADMAP.md`, 6.2 yerel kullanıcı tarayıcısı)

## Faz 7 — Belgeler, multimodal ve teslimatlar: başlanmadı

7.1–7.6 belge çıkarımı, OCR, görsel girdi/üretim, artifact teslimi ve sesli kullanımın tamamı açık. **Hepsi Mac ilk sürümün geliştirme ve kabul engelidir**; gerçek zamanlı ses/wake-word gibi alt işler de roadmap kapsamından sessizce çıkarılamaz. (`ROADMAP.md:246–253`)

## Faz 8 — Desktop çalışma alanı ve Web Dashboard: başlanmadı

8.1–8.7 çok panelli Desktop, preview/dosya gezgini, gömülü terminal/Git review, yönetim panelleri, Web Dashboard, çoklu instance ve UI genişletmeleri açık. **Mac ilk sürüm için tamamlanıp kabul edilmeleri gerekiyor**; Web Dashboard da kapsam dışına alınmıyor. (`ROADMAP.md:255–263`)

## Faz 9 — Mesajlaşma ve olay entegrasyonları: başlanmadı

9.1–9.6 gateway, Telegram/Discord/Slack ve genişletilmiş kanallar, webhook, alan entegrasyonları ve relay açık. **Mac ilk sürümde Mac hostundan çalışan kanallar ve bağlantıları doğrulanmadan faz kapanmaz**; üçüncü taraf hesap/izin eksikliği ertelenmiş başarı değil açık blokajdır. (`ROADMAP.md:265–272`)

## Faz 10 — Standart API ve agent birlikte çalışabilirliği: başlanmadı

10.1–10.5 OpenAI uyumlu API, Open WebUI, ACP, A2A ve izinli subscription proxy açık. **Mac'ten erişilen API/haricî istemci işlevleri ilk sürüm engelidir**; abonelik proxy'si yalnız sağlayıcı koşulları gerçekten izin verirse açılır, aksi koşul karar/engel olarak belgelenir, sahte destek sunulmaz. (`ROADMAP.md:274–280`)

## Faz 11 — Profiller, botlar ve taşınabilirlik: başlanmadı

11.1–11.7 profil clone/export/import, dağıtılabilir agent, import, botlar, persona/tema ve görsel kişiselleştirme açık. **Mac'te tamamı ilk sürüm geliştirme ve kabul engeli**; mevcut temel profil akışı bu kapsamın yerine geçmez. (`ROADMAP.md:282–290`)

## Faz 12 — Kurumsal yönetim ve dağıtım: başlanmadı

12.1–12.4 managed configuration, haricî secret source, denetim görünürlüğü ve genişletilmiş dağıtım seçenekleri açık. **Mac'te uygulanabilir bütün kapsam ilk sürüm engeli**; ek olarak normal Mac dağıtımının imza/güncelleme/yayın kapıları Faz 1'in ayrı “Yayın öncesi kapılar” bölümünde açık. (`ROADMAP.md:105–112`; `ROADMAP.md:292–297`)

## Mac çıkış kararı ve sıradaki kapılar

1. **Kapsam kesin:** Faz 1–12'nin planlı işlevleri Mac Apple Silicon üzerinde çalışacak; Faz 7–12, 6.2 veya 6.3 ertelenmez. Geliştirme ve yayın kabulü bitmeden ilk sürüm çıkmaz. Önceki dar kapsamlı sürüm önerisi geçersizdir.
2. **Şimdi yapılacak teknik iş:** Faz 6.2'de kurulu Chrome/Firefox ve sistem varsayılanı Safari'nin mevcut kişisel profiline bağlanacak, kullanıcı onaylı sekme kapsamını koruyan ayrı yerel tarayıcı adaptörlerini geliştir; izole Chromium'u bu yeteneğin yerine sayma. Ardından robot kontrolü olmayan ikinci izinli sitede normal gezinme/okuma akışını ve seçili tarayıcıda kişisel profil eylemlerini toplu Mac kabulünde doğrula. Cloud browser hizmeti ilk Mac tarayıcı kabulünün ön koşulu değildir. Test screenshot'ı izole yolda güvenilir opt-in ile maskesiz çalışır; genel kullanımda varsayılan kapalıdır. Docker Desktop'ta host Unix soketi bind-mount'u `ENOTSUP`; ağsız Chromium için stdio ↔ host Unix CONNECT köprüsü kullanılır, TCP geçişi yok. 6.3 kendi pencere eylem kapsamı ve kurulu uygulama davranış kabulü açık kalır.
3. **Kalan geliştirme sırası:** Faz 7 belge/OCR/görsel/artifact/ses → Faz 8 Desktop ve Web Dashboard → Faz 9 mesajlaşma/webhook → Faz 10 API/ACP/A2A → Faz 11 profil/bot/kişiselleştirme → Faz 12 yönetim/dağıtım. Bağımlılıklara göre paralel çalışılabilir; dış servis erişimi, güvenlik sınırı veya imza yetkisi yoksa madde bitmiş sayılmaz.
4. **Son toplu Mac kabulü:** Son kaynak sabitlenince ertelenen davranış testleri ve `release:check`, Mac CLI/Desktop/API gerçek kullanımı, izinli canlı sağlayıcılar, güvenli tarayıcı, Mac üzerinden uzak HPC, paket/native/Keychain ve M78 güvenli güncelleme–geri alma, imza/notarizasyon, güvenilir kaynak ve son güvenlik incelemesiyle kapatılır. Geçmiş statik kontroller, CI ve kaynak paketi yayımlanmış ürün kanıtı değildir.
5. **İkinci platform dalgası:** Windows/Ubuntu yerel geliştirmesi, paket/installer ve gerçek kabul Mac sürümünden sonra yapılır. Önceki platform kanıtları korunur; `docs/platform-test-plan.md` artık Mac toplu kapısını ilk sıraya koyar.
