# Platform test planı — CLI/TUI öncelikli sınırlı hedefler

## Güncel ürün ve CI sözleşmesi — 2026-12-03

Tek aktif ürün platformu **macOS Apple Silicon (ARM64)**. Windows, Linux ve macOS Intel geliştirme/destek aşamaları, kararlaştırılan macOS kapsamı tamamlanıp **ilk kararlı tam sürüm yayımlandıktan sonra** başlayacak. Sürüm adayı veya geçen CI bu geçişi başlatmaz. Aşağıdaki eski platform matrisleri ve sonuçlar korunur; güncel destek, main entegrasyonu veya macOS release önkoşulu değildir.

- Otomatik `ci.yml` terminal/runtime ve Desktop işlerini yalnız `macos-15` üzerinde çalıştırır. Her iş kurulum/testlerden önce gerçek OS, Node mimarisi, makine mimarisi, runner mimarisi ve tam Node `v22.22.2` sürümünü doğrular; OS/kernel ve image sürümünü kaydeder. Etiket değişirse doğrulama başarısız olur.
- Unit/integration ve güvenlik regresyonlarını içeren `test:terminal`/`test:desktop`, frontend, Electron E2E, POSIX PTY, typecheck/derleme ve kurulu paket kontrolleri korunur. Node hosted profili aşağıdaki altı native üst testi; Electron hosted profili aşağıdaki dört fiziksel geometri senaryosunu ayrı fiziksel kabul grubuna yönlendirir. Diğer testler ve assertion'lar korunur. Varsayılan `pnpm test` ve `pnpm test:desktop-e2e` filtresizdir.
- Mevcut manuel `desktop.yml` varsayılan `macos-15` ARM64 kullanır; Windows, Ubuntu ve macOS Intel yalnız açık seçimle isteğe bağlı tanıdır. Manuel Windows `job-stability.yml` korunur. Yeni workflow veya zorunlu ertelenmiş platform işi yoktur.
- Main branch API incelemesinde protection kapalı, gerekli status check listesi boştu; uzak branch ayarları değiştirilmedi. Buradaki “zorunlu CI” otomatik workflow kapsamıdır, branch protection kurulmuş olduğu iddiası değildir.
- Önceki 21 açık bağımlılık güvenlik kaydı [ayrı kayıtta](integration-dependency-security-2026-12-03.md) korunur. Yeni audit, bağımlılık güncellemesi, Windows/Linux hata incelemesi yapılmadı. Her yeni commit için uzak CI ve fiziksel kabul ayrıca raporlanır; bu prosedür kendi başına kabul sonucu değildir.
- **Önceki platform hizalama doğrulaması (`711baa6`):** YAML parse, otomatik/manüel hedef seçimi, doğrulamanın kurulumdan önce gelmesi ve mevcut test/paket/güvenlik adımlarının korunması PASS. Gerçek Node `v22.22.2`/macOS ARM64 üzerinde üç başlangıç kontrolü geçti; OS, CPU, Node, makine mimarisi ve runner/hedef uyuşmazlıklarını içeren 18 negatif fixture reddedildi. Bu tarihsel sonuç yeni routing değişikliğinin kabulü sayılmaz.

## Fiziksel ekran geometrisi ve birleşik macOS kabulü

`39cadea0e3f52fe50dcfa06095bfd863c0c4cee4` için [PR CI](https://github.com/frknaykc/dragons-agent/actions/runs/47058933461) ve [push CI](https://github.com/frknaykc/dragons-agent/actions/runs/47058925410) Electron testlerinden önce ekran önkoşulunda durdu: CoreGraphics bounds 1920×1080 iken AppKit kullanılabilir alanı 1024×681 kaldı. Testler çalışmadı; bu sonuç ürün hatası veya 29 testin başarısızlığı değildir. Hosted çözünürlük değiştirme adımı kaldırılmıştır; yeni ekran çözümü veya self-hosted runner yoktur.

Hosted `DRAGONS_E2E_ENVIRONMENT=hosted pnpm test:desktop-e2e` **25 senaryoyu** çalıştırır. Manifest dosya + tam test adı ile yalnız aşağıdaki dört senaryoyu ayırır; aynı dosyalardaki komşu testleri dışlamaz. Test kaynakları/assertion'lar/timeouts değişmez. İsim silinmesi/değişmesi fail-closed hatadır. Ayrılan testler PASS veya skip diye sayılmaz; log ve CI özeti `ELECTRON_GEOMETRY_NOT_VALIDATED` sorumluluğunu belirtir.

| Senaryo | Fiziksel geometri gereği |
| --- | --- |
| `chat-reference.spec.ts` — six chat references… | 720/1100/1680px genişliklerde tam 720px content yüksekliği |
| `plugin-management.spec.ts` — Plugins real host… | Tam 720px native outer yüksekliği ve dialog containment |
| `inspector.spec.ts` — reference inspector… | 1680×900 content, gerçek viewport >=1280px ve aktif inspector split |
| `desktop.spec.ts` — local React Desktop preserves… | Geniş aktif inspector senaryosu ve sonraki dar pencere assertion'ları |

Sidebar'ın 240/225 farkı yanlış iç/dış ölçümden kaynaklanmış ve önceki commit'te düzeltilmiştir; fiziksel gruba taşınmaz. Diğer iki Desktop, panel-resize ve Statistics senaryoları dahil kalan 25 test hosted kapsamındadır. Yalnız resize çağrısı olması fiziksel gruba ayırma nedeni değildir.

**Nihai commit kabul komutu:** gerçek Node **22.22.2** ile `node scripts/verify-macos-acceptance.mjs /absolute/new-evidence-directory`. Dizin repo dışında ve yeni olmalıdır. Bu komut mevcut `verify-native-security.mjs` kapısını değiştirmeden çağırır; native build çıktısını kullanır, frontend'i derler ve mevcut Playwright tam suite'ini filtresiz çalıştırır. Hosted ortam değişkeni miras alınmış olsa bile `full` zorlanır. CLI filtre/shard/retry parametresi kabul edilmez. Kabul koşulları:

- Başlangıç, native kabul ve Electron bitişinde aynı commit/tree, temiz çalışma ağacı; native kapının fiziksel ARM64/SIP/AMFI önkoşulları ve **36/36, 0 skip** sonucu.
- Geometri içeren fiziksel tam-suite grubu öncesi/sonrası salt okunur `--check`: kullanılabilir alan en az **1680×900**. Bu önkoşul hosted gruba uygulanmaz; ekran ayarı değiştirilmez. Tekil testlerde mevcut gerçek pencere/viewport/aktif panel kontrolleri korunur.
- Playwright inventory ve sonuç JSON'unda gerçek Node 22.22.2, `full` profil, aynı **29 benzersiz test**, **29 pass, 0 fail, 0 skip, 0 flaky**, her testte bir başarılı deneme. Kısmi/tekrarlı/skip veya eski commit native raporu kabul değildir.
- Dış kanıt dizininde birleşik `report.json`, native alt raporu, ekran ölçümleri, Electron JSON/process çıktıları. Yalnız iki kapı birlikte geçtiğinde `accepted: true`; eksik önkoşul veya test hatasında nonzero ve `accepted: false`.

Hosted yeşil, tam fiziksel kabulün yerini almaz. Her iki kanıt GitHub'a gönderilen **aynı nihai SHA** için incelenmeden main/release kabulü verilmez. Bu prosedür başarılı koşu iddiası değildir; gerçek SHA ve sonuç teslimatta ayrıca kaydedilir. Mevcut 21 bağımlılık güvenlik kaydı açık kalır, AMFI olayları alınamazsa bu sınır ayrıca belirtilir. Genel release, notarizasyon ve kurulu uygulama kapıları değişmez.

## Manuel Native Security Acceptance

**İki ayrı zorunlu sorumluluk:** hosted CI genel doğrulamaları yapar; fiziksel Mac kapısı OS launch enforcement'ı doğrular. Main entegrasyonu ve release öncesinde **aynı commit** için ikisi de başarılı olmalıdır. GitHub branch protection kurulmuş değildir; bu koşul reviewer/release sahibinin ayrıca kontrol edeceği kabul sözleşmesidir. Hosted yeşil sonuç, `release:check`, SIP veya imza tek başına native kabul değildir. Self-hosted runner kurulmaz; kişisel Mac GitHub Actions'a kaydedilmez.

- Hosted komutlar: `pnpm test:terminal --environment=hosted` ve `pnpm test:desktop --environment=hosted`. Manuel macOS paket workflow'u da bu profili kullanır. `scripts/native-enforcement-suite.mjs` aşağıdaki tabloda belirtilen altı **tam üst test adını** beş dosyaya bağlar; dosyaların tamamı dışlanmaz. Diğer native testler filtresiz veya dosya-içi seçili olarak çalışır, hata kodları korunur. Manifest/test adı kayması fail-closed hatadır. Hosted çıktı `NATIVE_ENFORCEMENT_NOT_VALIDATED` uyarısı içerir.
- Yerel varsayılan `--environment=full` hiçbir testi ayırmaz. Routing regresyonları tam/hosted partition'ını, aynı dosyalardaki komşu native testlerin çalışmasını ve hatalarının aktarılmasını doğrular. Mevcut güvenlik assertion'ları/skip koşulları değiştirilmez.

**Çalıştırma:** Node **22.22.2**, pnpm 11.17.0, mevcut frozen bağımlılıklar ve Xcode Command Line Tools bulunan fiziksel ARM64 Mac'te, normal oturum açmış kullanıcı olarak `node --version` ardından `pnpm acceptance:native-security /absolute/new-evidence-directory` çalıştırılır. Dizin repo dışında ve henüz mevcut olmamalıdır. Yol verilmezse `TMPDIR` altında yeni dizin açılır; kalıcı kabul için kanıtları saklayın. Kaynak temiz olmalıdır; dirty ağaçta kabul başarısızdır. Precommit geliştirme için `--candidate` kullanılabilir ancak yalnız `CANDIDATE_VERIFIED`, `accepted: false` üretir; main/release kabulü değildir.

Kapı şu kanıtları toplar ve eksik zorunlu kanıtta nonzero sonuç üretir:

1. Commit/tree SHA, temiz çalışma ağacı, Node executable/sürümü, macOS sürümü/build/kernel/model; ARM64, fiziksel makine (`kern.hv_vmm_present=0`), SIP enabled, AMFI enforced/third-party `1/1`. Başlangıç ve bitiş koşulları kontrol edilir.
2. `pnpm build:tests` ardından manifestteki beş mevcut regresyon dosyası, tam olarak **36 pass / 0 fail / 0 skip / 0 cancelled / 0 todo**. Altı üst testin TAP başarısı ayrıca aranır. Testler mevcut izole worker-home preload'u ile çalışır.
3. Yalnız disposable fixture'ın derlenmesi ve unconstrained baseline çalışması; mevcut `launcher-parent.plist` ile ad-hoc hardened-runtime imza. `codesign --verify --strict`, verbose imza ve signed `-9` parent slot hash'i kaydedilir. Ürün binary veya güvenlik politikası değiştirilmez.
4. **Aynı imzalı, byte-hash'i değişmeyen binary** normal Node parent'tan doğrudan başlatıldığında `SIGKILL` veya `EPERM/EACCES` ve boş stdout; sıradan hata/timeout kabul edilmez. Ardından geçici `launchctl submit` job'ı ile launchd parent'tan nonce içeren `main` çıktısı, parent PID 1 ve exit 0. Job `finally` içinde kaldırılır; imza tekrar doğrulanır.
5. Mümkünse fixture'a daraltılmış kernel/AMFI olayları. Log erişimi veya olay yokluğu `amfiEvents.available: false` olarak kalır; sysctl, olay kaydı diye sunulmaz. Olaylar yoksa bağımsız gerçek launch kontrolleri yine zorunludur.

`report.json` yalnız temiz commit ve bütün zorunlu kontroller geçtiğinde `status: PASS`, `accepted: true` içerir. Build/TAP, komut sonuçları, imza, constraint plist'i, binary SHA-256, launchctl sonuçları ve hedefli log sorgusu aynı dizinde saklanır. Kaynak/commit değişirse yeni kabul gerekir. Yerel yollar içeren ham kanıtları herkese açık PR'a yüklemeden önce inceleyin; PR'a SHA, ortam, sayılar, launch sonuçları ve kanıt hash'lerinin credential-free özetini ekleyin. Bu kapı notarizasyon, kurulu uygulama, canlı provider veya bütün browser entegrasyonları için kabul değildir.

## Hosted ortam farkı — `711baa6` takip kanıtı

[PR 47031237898](https://github.com/frknaykc/dragons-agent/actions/runs/47031237898) ve [push 47031232595](https://github.com/frknaykc/dragons-agent/actions/runs/47031232595) Desktop loglarında `macos-15-arm64`, Node `v22.22.2`, SIP disabled, `launch_constraints_enforced=0`, third-party allowed `1` ölçüldü. Desktop sonucu 861 pass / 1 fail / 2 mevcut skip; kalan hata aynı native parent-denial assertion'ıydı. CLI işleri runner kapasitesi nedeniyle başlamadan cancelled; tekrar beş hata üretmiş gibi sunulamaz. PR sentetik merge ağacı head ağacıyla aynıydı.

Aynı head fiziksel Mac'te (macOS 27.0/26A428, ARM64, SIP enabled, AMFI `1/1`, Node `v22.22.2`) ilgili 36 regresyonu 0 skip ile geçti. Bu fark hosted ortamın native enforcement kabulüne uygun olmadığını gösterir; SIP'in tek başına nedensel açıklama olduğu iddiası değildir. Yeni kapının dirty aday denemesinde ayrıca aynı imzalı binary için launchd exit 0 / doğrudan SIGKILL doğrulandı; AMFI olay kaydı alınamadı. Bu aday sonucu nihai commit kabulü değildir.

## macOS CI hataları — 2026-12-03

**Tarihsel ilk teşhis:** aşağıdaki bölüm `f73b2af` koşularında o anda bilinenleri korur. Sonraki ortam ölçümleri ve güncel iki-sorumluluk sözleşmesi yukarıdadır.

Kaynak `f73b2af9ff88d223af135c4b6c7457b009442245`; [push 47023741226](https://github.com/frknaykc/dragons-agent/actions/runs/47023741226), [PR 47023749100](https://github.com/frknaykc/dragons-agent/actions/runs/47023749100). Her koşuda **beş terminal + bir Desktop hatası** var. CLI başlangıç JSON'u `darwin/arm64/v22.22.2`; iki macOS işinin image'i `macos-15-arm64`, sürümü `20261130.0572.1`. Yanlış Intel runner hipotezi logla elenir; Desktop için bağımsız runtime assertion bu değişiklikte eklendi.

| Grup | Başarısız test ve kesin durma noktası | Kanıt |
| --- | --- | --- |
| Launcher parent constraint (2 terminal) | `chrome-launch-authority.test.mjs`: “release gate requires an unambiguous archive-integrity/inspector wire and keeps worker mode enabled”; “local sidecar authenticates a sealed ad-hoc build, not its name, current path contents or ambient pin” | İkisi de `constrainLauncher()` satır 126'da durur. Öncesinde codesign parent slot `-9` hash doğrulaması geçer; doğrudan başlatma `SIGKILL`/`EPERM`/`EACCES` ile reddedilmez. Test adları archive/identity kusurunun kanıtı değildir. |
| Browser parent constraint (3 terminal) | `chrome-read-broker.test.mjs:147` “native identity: wrong extension origin, copied helper, copied Desktop, legacy ticket”; `personal-browser-package.test.mjs:127` “macOS stages browser-specific parent-constrained native helpers without granting native access”; `personal-browser-parent-probe.test.mjs:46` “parent probe stages one exact extension, no page permissions, no host registration” | Ortak `stageReviewHelper()` browser-specific parent kısıtını imzalar ve doğrular. Doğrudan launch reddi gerçekleşmez; paket testinde stdout açıkça `fixture entered main` içerir. Bu, yalnız farklı exit code değil, fixture'ın `main` fonksiyonuna girdiğinin kanıtıdır. |
| Tab-agent parent constraint (1 Desktop) | `native-tab-agent.test.mjs`: “one attested GUI, one bounded frame and a revocable lease, without live automation”; `build():97` | Parent constraint imzalandıktan sonraki doğrudan launch reddi assertion'ı başarısızdır. Hata fixture kuruluşundadır; GUI/lease senaryosunun tamamlandığını göstermez. |

**Kanıtlanan ortak başarısızlık:** imzalanmış native parent constraint ile beklenen işletim sistemi launch reddi arasında boşluk var. `codesign --verify`/signed-slot kontrolünün geçmesi, kernel/AMFI enforcement kabulünün yerine geçmez. Üç ayrı test grubu aynı sınırda durur; bunları altı bağımsız ürün kusuru diye saymak veya güvenlik açısından etkisiz kabul etmek doğru değildir. Diğer application-level ret kontrollerinin geçmesi bu eksik güvenlik katmanını kapatmaz.

**Henüz kanıtlanmayan alt neden:** eski runner loglarında SIP ve AMFI launch-enforcement durumu yok. Runner güvenlik yapılandırması veya OS sürümüne özgü enforcement davranışı araştırılacak hipotezdir; kesin kök neden ya da “yalnız CI sorunu” değildir. `stage-review-helper.mjs` içindeki Darwin `27.0.0` istisnası yalnız optional signing-time `--enforce-constraint-validity` seçeneğini atlar; `--launch-constraint-parent` ve imza doğrulaması korunur. Bu istisna başka bir signing yolundaki launcher/tab-agent hatalarını tek başına açıklamaz.

Bir sonraki otomatik macOS koşusu mevcut testleri değiştirmeden `csrutil status` ve AMFI launch-constraint sysctl sonuçlarını salt okunur kaydedecek. Tanı komutu yoksa/başarısızsa durum ve stderr görünür kalır; bu sonuç PASS veya test atlama gerekçesi değildir. **Altı hata açık kalır**; yeni uzak koşu yapılmadan giderildi denemez. Yerel geçmiş PASS uzak güvenlik bulgusunu geçersiz kılmaz. Main merge, güvenlik kontrolü kapatma veya assertion gevşetme yapılmadı.

Tanı komutlarının yerel kontrolünde SIP `enabled`, `security.mac.amfi.launch_constraints_enforced: 1` ve `security.mac.amfi.launch_constraints_3rd_party_allowed: 1` alındı. Bu yalnız yerel Mac'in durumudur; GitHub runner'ın ayarını veya altı hatanın alt nedenini kanıtlamaz.

## Tarihsel CT05 ayrı aday — 2026-10-26

Bu sonuçlar yalnız aşağıdaki kaynak commit'ine aittir; güncel birleşmiş sürümün veya macOS yayın kapısının kabulü değildir.

`ci/terminal-ct05` dalının kapsamı, güvenlik bağımlılık düzeltmesi ve kaynak kimliği [aday kabul kaydındadır](terminal-delivery-scope.md). İlk 24 yola Windows paket lisansı CRLF doğrulama onarımı ve regresyon dosyası eklendi: toplam **26 yol**. Son `pnpm release:check` **1523 toplam / 1517 başarılı / 0 hata / 6 skip**, typecheck/build/kurulu paket PASS; izole Mac PTY **10/10 + shared 10/10**, production audit temiz.

**Aynı kaynak commit üç hedef CI kabulü PASS:** `458b73ad64bdc13791ce9dd9918d7a176e73336e`, [koşu 40287586759](https://github.com/frknaykc/dragons-agent/actions/runs/40287586759). macOS arm64, Windows x64 ve Ubuntu 24.04 x64 terminal işlerinin her biri **1147 PASS / 0 FAIL / 4 skip**; frozen install/global typecheck/kurulu paket PASS. macOS/Ubuntu POSIX PTY **10/10**, Windows'ta PTY koşullu skip. Ayrı Desktop/Web üç işi PASS; platforma göre sayılar ve atlamalar kabul kaydında. İlk koşunun Windows CRLF hatası bu kaynakta giderildi. Windows ConPTY, gerçek kullanıcı terminali, canlı provider/native store ve üretim yayını kabul edilmedi. Önceki daha büyük dirty ağaç kayıtları tarihsel kalır; main merge/yayın yok.

## Tarihsel takvim ve kaynak sınırı — 2026-10-23 kararı

- **Tarihsel kullanıcı kararı (2026-10-23; güncel sözleşme yukarıdadır):** Önce kullanılabilir CLI ve mevcut TUI, sonra Desktop/Web geliştirmesi. İlk hedef Node.js paketiyle macOS arm64, Windows x64 ve Ubuntu LTS/glibc x64; bütün mimariler/dağıtımlar/OS sürümleri veya bütün roadmap fazları ilk teslimat şartı değildir. Bu karar 2026-10-15 tarihli “önce tüm fazlar Mac CLI/Desktop, Windows/Linux Mac yayınından sonra” sırasının yerine geçer; tarihsel test sonuçlarını değiştirmez.
- **Altyapı:** GitHub Actions'ta `macos-15` (arm64), `windows-2022` (x64), `ubuntu-24.04` (x64); güncel yapılandırma Node 22.22.2/pnpm 11.17.0 kullanır. Bu pin, yukarıdaki tarihsel CT05 koşularının runtime sürümünü veya güncel kaynak için platform kabulünü değiştirmez. OS ve mimari runtime'da doğrulanır. Etiketler GitHub'ın [runner tanımları](https://github.com/actions/runner-images#available-images) ile eşlenmiştir; `-latest` kaymasına dayanılmaz. CLI/TUI + ortak runtime ve Desktop/Web ayrı işlerde çalışır; `pnpm test` tüm testleri korur. Terminal işi ayrıca global typecheck ve izole kurulu Node paket kontrolü çalıştırır. Derleme/tip denetimi henüz ürünlere bölünmüş değildir.
- **Kanıt sınırı:** CI runner'ı gerçek kullanıcı terminali, tüketici Windows sürümleri, canlı provider veya native credential store kabulü değildir. Elde bulunan Mac'teki izinli terminal deneyimi ayrıca kaydedilir. Windows/Linux gerçek terminal veya cihaz kanıtı yoksa açıkça belirtilir; yeni bir laboratuvar kurulması ilk hedefin önkoşulu değildir. Intel Mac, Windows/Linux ARM64, Alpine/musl ve diğer dağıtımlar sonraki kapsamdır. Uzak CI henüz bu değişiklikle çalıştırılmadı.
- **Ayrı teslimatlar:** Desktop installer/imza/notarizasyon/M78 üretim aktivasyonu ve kişisel browser, ses, Computer Use kabulleri ilk terminal teslimatına dahil değildir. Bu alanların testleri ve güvenlik kapıları korunur; başarısız Desktop işi görünür kalır, `continue-on-error` ile gizlenmez. Ortak runtime/güvenlik/paket kusuru terminal kapısını da engeller. Tam `release:check` sonucu, scoped terminal sonucu ve gerçek cihaz kabulü ayrı raporlanır.
- Aşağıdaki erken keşif/VM kayıtları tarihsel kanıttır; eski gelecek hedefleri yeni laboratuvar kurma veya durdurulmuş uzak testleri yeniden başlatma talimatı değildir.
- Bu turun erken keşif anı: `a58cdd6`. Gelecekteki Mac nihai turu **yeni son commit** ve temiz çalışma ağacıyla yeniden başlayacak; önceki kayıtlardaki sayılar yeni kaynağa aktarılmayacak.
- Windows: Ayrı `%USERPROFILE%\dragons-test-a58cdd6` test kopyası kullanıldı; başka proje deposuna dokunulmadı. Son turda da ayrı, tek kullanımlık dizin kullanılacak.
- Linux: M4 Docker Desktop üzerinde `--platform linux/amd64` ile **emüle x64**; yerel x64 fiziksel makine kanıtı değildir. Ayrıca ayrı kabul dizinleriyle Debian 13 x64 VM ve Ubuntu 26.04 ARM64 makine test hedefidir. Docker'a yalnız Git kaynak arşivi bağlandı; `.env`, credential, yerel `.hermes` ve geliştirme deposu bağlanmadı.
- macOS: M4 üzerinde kaynak testleri yapılabilir; **son Mac turunda** ARM'a özgü native/paket/mimari ve kurulu uygulama kabulü zorunludur. Mac'teki kaynak sonucu Intel macOS kabulü olarak gösterilmez.
- Canlı sağlayıcı, gerçek credential ve normal kullanıcı profili yerine fixture/izole test profili kullanılır. Gerçek oturum çıkış/giriş, installer kaldırma ve üretim güncellemesi ayrı izin, geri alma planı ve uygun atılabilir ortam gerektirir.

## 2026-09-30 erken keşif bulguları — `a58cdd6`

| Ortam | Kaynak/build | Desktop/paket | Açık bulgu |
| --- | --- | --- | --- |
| macOS arm64 / Node 22.22.3 | `pnpm release:check`: 1.472 test; 1.466 geçti, 6 atlandı, 0 hata; typecheck/build/npm paket kontrolü geçti | Bu turda ARM'a özgü paket kabulü yapılmadı | Bu Mac sonucu Windows/Linux veya Intel macOS kabulü değildir. |
| Windows 10 x64 / Node 24.19.0 | `pnpm build` ve `pnpm typecheck` geçti; C++/Node-API binding Visual Studio 2019 BuildTools ile derlendi. `pnpm test` başarısız. | `pnpm desktop:pack` ve unpacked ASAR denetimi (3.978 giriş), paketli checkpoint capture→rollback ve paketli Desktop READ/continuation smoke geçti. | `release:check` başlangıçta `spawn EINVAL` (`pnpm.cmd`); tam testte beş başarısız senaryo. Bunlardan macOS-only cron testi Windows'ta geçersiz `<` dizin adı kullanıyor; cron timeout, Desktop diff ve M60 ayrı sınırlı koşumda geçti, dolayısıyla toplu koşumda zamanlama/yoğunluk etkisi olabilir. Goal kilit kurtarma testi ayrı koşumda da başarısız: mevcut lock bağlantısında `busy` beklentisi gerçekleşmedi. `verify:package` Windows kapısı doğrulanmadı; NSIS kurulumu yapılmadı. |
| Docker Linux/amd64 emülasyon / Node 22.23.3 | İlk `pnpm test`: 1.472 test; 1.464 geçti, 7 atlandı, 1 hata. Ayrı `pnpm typecheck` ve `pnpm verify:package` geçti. | `pnpm desktop:pack` ile `linux-x64` unpacked Electron paketi üretildi; ASAR denetimi geçti (3.973 giriş). Gerçek GUI/kurulum/oturum kabulü yapılmadı. | Tek başarısız test gerçek Electron secret layout testiydi: ilk konteynerde `libnspr4.so` yoktu; kütüphaneler + Xvfb + setuid `chrome-sandbox` eklendikten sonra Docker Desktop içinde Electron namespace oluşturamadı (`Operation not permitted`). Sandbox'ı kapatarak testi geçmiş saymayacağız. |

## 2026-10-01 düzeltme denemesi — tek kaynak arşivi

Bu **nihai geliştirme commit'i değil**: `a58cdd6` üstüne yalnız o andaki çalışma ağacındaki kod, test ve belgeler eklendi. Üç ortamın test ettiği arşiv `source-verified.tar`, SHA-256 `7e746ff6a685d535c0756058ad9362324597595f724bef62d37226cae40ed656`; Windows aktarımında hash doğrulandı. Bu kayıt için yapılan belge güncellemesi testten sonradır, test edilmiş uygulama kodunu değiştirmez. Arşivin sonucu sonraki commit'lerin testi sayılmaz.

| Ortam | Aynı kaynak üzerindeki sonuç | Kanıt sınırı |
| --- | --- | --- |
| macOS M4 / Node 22.22.3 / pnpm 11.17.0 | `pnpm release:check` exit 0: **1.479 test, 1.473 başarılı, 6 atlanan, 0 hata**; typecheck, build ve kurulu npm paket denetimi geçti. | ARM'a özgü native/paket/kurulum veya Intel macOS kabulü yapılmadı. |
| Windows 10 x64 / Node 24.19.0 / pnpm 11.17.0 | Ayrı test kopyasında `pnpm install --frozen-lockfile` ve `pnpm release:check` exit 0 (`RELEASE_CHECK_OK`); tam test, typecheck, build ve kurulu npm paket denetimi geçti. `pnpm desktop:pack`, `verify-desktop-package.mjs`: `win32-x64`, 3.978 arşiv girişi, native sidecar; paketli checkpoint capture→mutation→rollback ve unpacked Electron sandbox renderer/READ/continuation smoke geçti. | Unpacked yürütülebilir: NSIS kurulum/kaldırma, gerçek Credential Manager/login ve updater doğrulanmadı. |
| Docker Desktop üzerinde emüle Linux/amd64 / Node 22.23.3 / pnpm 11.17.0 | `pnpm test` exit 1: **1.479 test, 1.471 başarılı, 7 atlanan, 1 hata**; tek hata gerçek Electron secret-layout testidir. Ayrı `pnpm typecheck` ve `pnpm verify:package` geçti. `pnpm desktop:pack` ve `verify-desktop-package.mjs`: `linux-x64`, 3.973 arşiv girişi, native sidecar. | Xvfb ve bağımlılıklar kuruldu. Önce setuid helper düzgün yapılandırılmadığından Electron durdu; geçici konteynerde root sahibi/mod 4755 olarak düzeltildikten sonra da namespace oluşturma `Operation not permitted` ile durdu. Sandbox kapatılmadı. GUI, gerçek x64 donanım/VM, AppImage/DEB kurulum ve kullanıcı oturumu kabulü **açık**. |

Kapatılan erken kusurlar: Windows'ta `.cmd` kabuksuz başlatma ve kurulu paket testinin `APPDATA`/`USERPROFILE` izolasyonu; goal/batch/Kanban kilitlerinde symlink ve dosya kimliği denetimi; cron, diff, M60, Kanban, persistent-job ve TUI test düzeneklerinde yoğunluk/başlama sinyalleri. Bunlar Faz 4 veya yayın kapılarını kapatmaz; geliştirme sonu gerçek commit üzerinde toplu matris hâlâ gereklidir.

## 2026-10-01 gerçek Linux VM denemeleri

Debian x64 ve Ubuntu ARM64 ayrı kullanıcı kabul dizinlerinde aynı `source-verified.tar` temel arşiviyle çalıştırıldı. Arşivden **sonra** güncellenen `tests/tui/tui-api-key.test.ts`, `scripts/verify-desktop-installed.mjs` ve `tests/desktop/desktop-secret-layout.test.mjs` her iki VM'ye ayrıca aktarıldı; üç dosyanın yerel/uzak SHA-256 değerleri eşleşti. Bu yüzden bu iki VM'nin kaynak anı arşivin tek başına temsil ettiği macOS/Windows anıyla aynı değildir. Hiçbir sonuç nihai sabit commit üzerindeki toplu kabulün yerine geçmez.

**Test süreci kullanıcı isteğiyle askıya alındı.** Debian'daki son tam `release:check` koşusu 1.340. testte hatasız ilerliyordu; uzak bağlantı kayboldu, nihai sonuç alınamadı. Yerel SSH işinin sonlandırılması uzak makinede çocuk sürecin kapandığını kanıtlamaz; yeniden bağlanıp durum doğrulaması yapmak da testlere dönülene kadar ertelendi. Bu koşu PASS olarak kaydedilmez. Önceki Debian odaklı sandbox GUI testi, unpacked uygulama, AppImage (izole FUSE kütüphanesiyle) ve çıkarılmış DEB smoke testleri geçti; sistem çapında DEB kurulumu ve logout/login yapılmadı.

| Ortam | Doğrulanan sonuç | Sınır |
| --- | --- | --- |
| Ubuntu 26.04 ARM64 / Node 22.22.1 / pnpm 11.17.0 | `pnpm build:tests`, `pnpm typecheck`, `pnpm verify:package` geçti. Gerçek GUI gerektiren secret-layout senaryosu dışlanarak kaynak testleri: 1.479 kayıt, 1.472 başarılı, 7 platform atlaması, 0 hata. `pnpm desktop:dist` ARM64 AppImage ve DEB üretti; ASAR, çıkarılmış DEB ve çıkarılmış AppImage için paket/native sidecar denetimi geçti (3.973 giriş). DEB metadata `arm64`. | Bu **tam `release:check` PASS değildir**: gerçek Electron sandbox'lı GUI senaryosu başarısız; `unshare -Ur true` kullanıcı izolasyonu izni alamıyor ve AppArmor kullanıcı namespace kısıtı etkin. Filtrelenmiş test sayısındaki dosya-wrapper kaydı, çalıştırılmamış GUI senaryosu olarak yorumlanmalıdır. Sandbox kapatılmadı; gerçek DEB kurulumu, AppImage GUI, Secret Service ve logout/login doğrulanmadı. Parolasız sudo yok; sistem güvenlik ayarları değiştirilmedi. |

## CT02 yerel doğrulama — 2026-10-23

Kaynak: `main`, `470aa97` tabanlı **commit edilmemiş çalışma ağacı**; tarihsel commit'in CI sonucu değildir. Ortam: macOS arm64, Node v22.22.3, pnpm 11.17.0. Bu adım runtime davranışını değiştirmeden test seçimi/CI ve kapsam belgelerini düzenledi.

| Kontrol | Sonuç | Sınır |
|---|---|---|
| Gerçek test dosyası ayrımı (`--list`) | **255 = 209 terminal + 46 Desktop**, kesişim ve kayıp yok | Terminal: 205 derlenmiş + 4 script; Desktop: 37 derlenmiş + 9 script. |
| `pnpm test:terminal` | **1.259 toplam, 1.255 başarılı, 0 hata, 4 atlama**, exit 0 | Sekiz yeni runner regresyonu dahil; canlı provider/gerçek cihaz kabulü değil. |
| `node scripts/run-tests.mjs --suite=desktop` | **451 toplam, 448 başarılı, 1 hata, 2 atlama**, exit 1 | Önceden açık R01: `dashboard MCP status is bounded, inert and cleared across reconnects` → `Dashboard state did not settle`. Test ayrımı bunu çözmedi veya gizlemedi. |
| `pnpm typecheck` | **PASS**, exit 0 | Üretim ve test TypeScript; Desktop dahil global kapsam. |
| `pnpm verify:package` | **PASS**, `PACKAGE_ACCEPTANCE_OK dragons-agent-0.1.0.tgz` | Geçici dizine kurulu paket, izole profil, CLI help/version/config/session/start-exit ve API smoke; gerçek PTY/TUI/provider akışı değil. |
| YAML matris/komut tutarlılığı, runner syntax, `git diff --check` | **PASS** | Yerel parse/assert ve syntax; GitHub Actions çalıştı anlamına gelmez. |

Terminal atlamaları: `unsupported checkpoint platform refuses capture without changing the file or claiming recovery` (bu desteklenen Mac platformunda uygulanmaz) ve üç Windows checkpoint testi (`captures, changes, and restores disposable files`, `refuses junctions and replacement before write`, `pins ancestors and retains exact file IDs while a handle is open`). Desktop atlamaları Linux'a özgü iki AppImage worker testi (`re-verifies, activates, probes and confirms without reading user data`, `an unhealthy AppImage is rolled back before the worker returns failure`). Atlamalar başarılı native kabul olarak sayılmaz.

**Açık:** Yeni workflow için üç uzak hedefin sonucu, gerçek terminal akışı ve nihai tam `release:check` henüz yok. CT02 uzaktaki kanıt gelmeden kapanmaz; CT01'de `AGENTS.md` yazma onayı alınamadığından eski öncelik metni korunuyor. Commit/push yapılmadı, branch protection değiştirilmedi. Bu kayıt yeni snapshot'lar için otomatik PASS değildir.

## Güncel kabul sırası — sınırlı CLI/TUI teslimatı

CT03 yerel coding akışı ve R02 bağımlılık onarımı için güncel kaynak/test/eksik matrisi: [`terminal-coding-acceptance.md`](terminal-coding-acceptance.md). Son yerel tam regresyon 1728 kayıtta **1721 başarılı / 1 mevcut Web Dashboard hatası / 6 atlama**; typecheck, build/kurulu paket ve audit ayrıca geçti. Mac izole POSIX PTY **10/10**; CI terminal işinde macOS/Linux PTY adımı tanımlandı, uzak koşu henüz yok. CT02'nin yukarıdaki 255 dosya ve test sayıları tarihsel snapshot'a aittir; yeni composition testi o kayda geriye dönük eklenmez.

1. **CI temeli (CT02):** Üç hedefte aynı kaynak için `pnpm install --frozen-lockfile`, `pnpm test:terminal`, `pnpm typecheck`, `pnpm verify:package`. Son komut paketler, geçici bir dizine kurar ve izole profilde CLI/API smoke çalıştırır; üretim yayını yapmaz. Desktop/Web regresyon işi bağımsızdır. Eski required-check adları varsa GitHub repo yöneticisi ayrıca eşlemelidir; workflow düzenlemek branch protection'ı değiştirmez.
2. **Temel kullanıcı akışı (CT03):** CLI/TUI giriş, provider/model seçimi, stream/hata, dosya okuma, WRITE/EXECUTE onayı ve reddi, iptal/çocuk süreç temizliği, terminal restorasyonu ve session resume. Önce deterministik gerçek composition testleri; PTY desteğinin bulunduğu koşullar ve Windows'taki gerçek terminal/ConPTY kanıt açığı ayrıca yazılır. Non-TTY davranışı korunur.
3. **Hazır yetenekler (CT04):** MCP, skills, context, session search, checkpoint ve Git/worktree'nin seçilen CLI/TUI yolları, kullanıcı tarafından erişilebilirlik ve ret/iptal/hata testleriyle doğrulanır. Canlı servis izni olmayan alan yalnız fixture kanıtı olarak raporlanır. Ücretli provider/ses/mikrofon/pano veya kişisel profiller yeniden açılmaz.
4. **Son kaynak (CT05):** Kapsam tamamlanınca commit veya dirty kaynak kimliği, lockfile, OS/mimari, Node/pnpm, komut/exit code, test ve skip sayıları kaydedilir. `pnpm release:check` geliştirme sonundaki tam regresyon kapısı olarak bir kez çalışır; Desktop'a özel başarısızlık tam PASS diye sunulmaz, scoped terminal sonucu ayrıca raporlanır. Ortak runtime/güvenlik/paket kusurları düzeltilmeden terminal kabulü kapanmaz. Yayın/push ayrıca yetki ister.
5. **Gerçek terminal kanıtı:** Mevcut Mac'te izinli, izole profil/workspace ile temel terminal akışı; erişilebilir Windows/Linux kullanıcı ortamı yoksa CI kanıtı ve bu sınır birlikte gösterilir. Her terminal uygulaması, OS store veya sağlayıcı desteklendi diye genellenmez. Kaynak testleri cihaz kabulü yerine geçmez.
6. **Sonraki Desktop/platform dalgası (CT06):** Desktop/Web geliştirmesi, native/paket/installer/credential/updater, imza ve güvenilir dağıtım kapıları kendi kayıtlarıyla sürer. Ek mimari/dağıtım desteği ayrı kapsamdır. Eski VM erişimleri yeniden kullanılmaz; sandbox kapatılmaz; daha önce durdurulan testler veya izin verilmeyen sistem işlemleri kendiliğinden yeniden başlamaz.

## CT04 sonrası yerel kaynak — 2026-10-23

[`terminal-extension-acceptance.md`](terminal-extension-acceptance.md) yeni kaynak kimliğini ve skills/MCP/context/session search/checkpoint/Git/worktree erişim matrisini kaydeder. Son tam `release:check`: **1734 toplam / 1727 başarılı / 1 mevcut Web R01 hatası / 6 atlama**, exit 1. Typecheck ve build/kurulu paket ayrı PASS; audit temiz. Provider başlangıcını beklemeyen PTY fixture yarışı düzeltildi; Mac izole PTY yerel **10/10**, shared runtime **10/10** geçti. Önceki sayılar kendi snapshot'larına aittir. Bu sonuç uzak CI, Windows/Linux terminal, canlı provider veya native credential kabulü değildir; CT02/CT05 için üç hedefin aynı kaynak kanıtı açık kalır.
