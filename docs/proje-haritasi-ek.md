# Dragons Agent · kök ve destek dosyaları

**1 Aralık 2026 · 629 dosya.** [Teknoloji, bileşen, stil ve 427 ana dosyanın açıklaması](proje-haritasi.md) ana rapordadır. Bu ek proje kökündeki dosyaları, yapılandırmaları, testleri, betikleri, belgeleri ve diğer proje kaynaklarını kapsar. Test satırları dosyanın içerdiği denetimler veya örnek bir senaryo üzerinden görevini açıklar. Test sonuçları bu incelemede yeniden ölçülmedi. İki yeni rapor envanterin sayımından hariçtir.

## Proje kökü · 22 dosya

| Dosya | Görevi |
|---|---|
| [.DS_Store](../.DS_Store) | Finder’ın proje kökündeki klasör görünümü için yazdığı ikili üstveri. |
| [.gitattributes](../.gitattributes) | İçerik özeti doğrulanan katalog manifestlerinin ve beceri belgelerinin Git’te LF satır sonlarıyla saklanmasını sağlar. |
| [.gitignore](../.gitignore) | Derleme çıktıları, bağımlılıklar, paketler, yerel durum ve ortam dosyaları için Git’in dışlama kurallarını tutar. |
| [AGENTS.md](../AGENTS.md) | Projede çalışacak ajanlara dizinlerin sorumluluklarını, yetkilendirme sınırını, geliştirme ve doğrulama komutlarını anlatır. |
| [CHANGELOG.md](../CHANGELOG.md) | 0.1.0 sürümünde kullanıma sunulan terminal, sağlayıcı, oturum, araç ve yerel genişletme özelliklerini özetler. |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Katkı akışını, kurulumu, test ve fixture düzenini, paketleme ve değişiklik gönderme beklentilerini açıklar. |
| [dragons-agent-0.1.0.tgz](../dragons-agent-0.1.0.tgz) | 0.1.0 için yerel npm paket arşividir. İçinde paket dizini altında derlenmiş CLI ve çalışma zamanı dosyaları bulunur. |
| [electron-builder.chrome-session.cjs](../electron-builder.chrome-session.cjs) | Temel paket ayarlarını genişletip yerel Chrome oturum denemesine ait menü ve bağlantı modüllerini pakete ekler. |
| [electron-builder.json](../electron-builder.json) | Electron dağıtımının ASAR içeriğini, uygulama ikonlarını, paketleme kancalarını ve macOS, Windows ve Linux çıktı hedeflerini tanımlar. |
| [electron-builder.native-tabs.cjs](../electron-builder.native-tabs.cjs) | Yerel macOS sekme sürümü için özel modülü, macOS 14 alt sınırını, entitlements dosyasını ve imza sonrası işlemi seçer. |
| [IDEA.md](../IDEA.md) | Terminal merkezli kodlama ajanının ilk ürün fikrini, çalışma döngüsünü ve uzun vadeli arayüz hedeflerini kaydeder. |
| [LICENSE](../LICENSE) | Proje için MIT lisansının izinlerini, telif bildirimi koşulunu ve garanti hükümlerini içerir. |
| [MACOS_DURUM_RAPORU.md](../MACOS_DURUM_RAPORU.md) | Apple Silicon için faz bazında geliştirme durumunu, o tarihteki kabul kanıtlarını ve açık dağıtım kapılarını raporlar. |
| [MILESTONES.md](../MILESTONES.md) | İlk ürün yol haritasındaki kilometre taşlarını, kapsamlarını, doğrulama gereklerini ve geçmiş kabul kayıtlarını belgeler. |
| [package.json](../package.json) | CLI paketinin girişini, sürümünü, Node ve pnpm gereksinimlerini, bağımlılıkları ve geliştirme, test ve paketleme komutlarını tanımlar. |
| [pnpm-lock.yaml](../pnpm-lock.yaml) | Doğrudan ve dolaylı bağımlılıkların çözülen sürümlerini, eş bağımlılık eşleşmelerini ve paket bütünlük kayıtlarını sabitler. |
| [pnpm-workspace.yaml](../pnpm-workspace.yaml) | pnpm için electron-winstaller derleme iznini kapatır ve belirli OpenAI SDK sürümüne asgari yayın yaşı istisnasını tanımlar. |
| [README.md](../README.md) | Kurulum, CLI ve Desktop kullanımı, sağlayıcılar, araçlar ve desteklenen iş akışları için kullanıcı kılavuzudur. |
| [ROADMAP.md](../ROADMAP.md) | macOS arm64 tam sürüm hedefini, fazların kapsamlarını, gerçekleşen çalışmaları ve açık kalan kabul koşullarını izler. |
| [SECURITY.md](../SECURITY.md) | Güvenlik bildirim sürecini, güvenilen bileşenleri, araç yetkilerini ve sağlayıcı, oturum ve masaüstü sınırlarını belgeler. |
| [tsconfig.json](../tsconfig.json) | src altındaki üretim TypeScript kodunu sıkı tipleme, ES2022 ve NodeNext ile dist altında JavaScript ve tip bildirimlerine derler. |
| [tsconfig.test.json](../tsconfig.test.json) | Çekirdek testlerin TypeScript ayarını devralır, test çıktılarını .test-build altında üretir ve frontend testlerini ayrı altyapıya bırakır. |

## `.github/` · 2 dosya

| Dosya | Görevi |
|---|---|
| [.github/.DS_Store](../.github/.DS_Store) | Finder’ın .github klasörü için oluşturduğu görünüm üstverisi. |
| [.github/pull_request_template.md](../.github/pull_request_template.md) | Çekme isteği yazan kişiden değişikliği, gerekçeyi ve yapılan doğrulamayı kaydetmesini ister. |

## `.github/ISSUE_TEMPLATE/` · 2 dosya

| Dosya | Görevi |
|---|---|
| [.github/ISSUE_TEMPLATE/bug_report.yml](../.github/ISSUE_TEMPLATE/bug_report.yml) | Yeniden üretim adımları ve beklenen davranış gibi bilgileri toplayan GitHub hata bildirim formunu tanımlar. |
| [.github/ISSUE_TEMPLATE/feature_request.yml](../.github/ISSUE_TEMPLATE/feature_request.yml) | İstenen ürün değişikliğini ve gerekçesini toplayan GitHub özellik talebi formunu tanımlar. |

## `.github/workflows/` · 3 dosya

| Dosya | Görevi |
|---|---|
| [.github/workflows/ci.yml](../.github/workflows/ci.yml) | Push ve çekme isteklerinde CLI/TUI ve Desktop kontrollerini platform matrisinde çalıştıran CI işlerini tanımlar. |
| [.github/workflows/desktop.yml](../.github/workflows/desktop.yml) | Elle başlatılan Electron paketleme ve dağıtım doğrulamasında platform paketlerinin oluşturulmasını ve paketlenmiş uygulama kontrollerini düzenler. |
| [.github/workflows/job-stability.yml](../.github/workflows/job-stability.yml) | Yerel Windows işi için yinelenen kararlılık tanısını elle başlatan GitHub Actions işidir. |

## `catalog/` · 1 dosya

| Dosya | Görevi |
|---|---|
| [catalog/.DS_Store](../catalog/.DS_Store) | Finder’ın katalog klasörü için oluşturduğu görünüm üstverisi. |

## `catalog/plugins/hello/1.0.0/` · 1 dosya

| Dosya | Görevi |
|---|---|
| [catalog/plugins/hello/1.0.0/plugin.json](../catalog/plugins/hello/1.0.0/plugin.json) | İncelenmiş Hello örnek eklentisinin 1.0.0 kimliğini, API sürümünü ve araç sunma kabiliyetini bildirir. |

## `catalog/plugins/hello/1.1.0/` · 1 dosya

| Dosya | Görevi |
|---|---|
| [catalog/plugins/hello/1.1.0/plugin.json](../catalog/plugins/hello/1.1.0/plugin.json) | Hello örnek eklentisinin 1.1.0 sürümünü aynı araç kabiliyetiyle kaydeder, katalogdaki güncelleme hedefini sağlar. |

## `catalog/skills/quick-notes/1.0.0/` · 1 dosya

| Dosya | Görevi |
|---|---|
| [catalog/skills/quick-notes/1.0.0/SKILL.md](../catalog/skills/quick-notes/1.0.0/SKILL.md) | Quick Notes’un ilk sürümünde kısa metni maddelerle özetleme, alıntıyla özeti ayırma ve kaynağa bağlı kalma talimatını verir. |

## `catalog/skills/quick-notes/1.1.0/` · 1 dosya

| Dosya | Görevi |
|---|---|
| [catalog/skills/quick-notes/1.1.0/SKILL.md](../catalog/skills/quick-notes/1.1.0/SKILL.md) | Quick Notes’un 1.1.0 sürümünde metni özetlerken belirsizliği açıkça belirtme talimatını ekler. |

## `docs/` · 24 dosya

| Dosya | Görevi |
|---|---|
| [docs/.DS_Store](.DS_Store) | Finder’ın docs klasörünü görüntüleme tercihlerini sakladığı macOS metadata dosyasıdır. |
| [docs/advanced-usage.md](advanced-usage.md) | CLI ve runtime için ileri kullanım başvurusudur. Git çalışma ağaçları, oturum araması, araç keşfi, eklentiler, beceriler ve terminal girişini örnekler. |
| [docs/cli-desktop-user-acceptance.md](cli-desktop-user-acceptance.md) | CLI ve Desktop’ın 1.1 geliştirme kabulünü, gerçek terminal akışlarını, kimlik doğrulama denemelerini ve önceki kısmi bulguların nasıl kapatıldığını kaydeder. |
| [docs/desktop-visual-approval-acceptance.md](desktop-visual-approval-acceptance.md) | Gerçek Electron penceresindeki sentetik WRITE isteğine verilen ret ve tek seferlik izin seçimlerini, dosya sistemi sonuçlarıyla birlikte belgeler. |
| [docs/feature-ideas.md](feature-ideas.md) | Açılış ve hata akışları, kalıcı Desktop ayarları, bot yapılandırması ve Git işlemleri için önceliklendirilmiş ürün fikirlerini toplar. |
| [docs/inline-context-acceptance.md](inline-context-acceptance.md) | Dosya ve URL gibi satır içi bağlam referanslarının yetki ve zaman aşımı davranışlarını, düzeltmelerini ve sınırlı kabul testlerini belgeler. |
| [docs/live-mcp-acceptance.md](live-mcp-acceptance.md) | Harici dosya sistemi MCP sunucusunun keşfi, araç yetkilendirmesi ve okuma işlemi için yapılan sınırlı canlı kabul denemelerini kaydeder. |
| [docs/lsp-diagnostics-acceptance.md](lsp-diagnostics-acceptance.md) | LSP tanılama sürecini, tek belgeye verilen onayı, protokol ve çıktı sınırlarını ve farklı dil sunucularıyla yapılan denemeleri belgeler. |
| [docs/m76-live-provider-acceptance.md](m76-live-provider-acceptance.md) | M76 sağlayıcılarının canlı deneme matrisini, erişim koşullarını ve saptanan ürün kusuruna ilişkin regresyonu kaydeder. |
| [docs/m77-application-distribution.md](m77-application-distribution.md) | M77 kapsamında uygulamanın geliştirme amaçlı paketlenmesi ve dağıtımında kullanılan komutları, doğrulama düzeylerini ve kabul sınırını belgeler. |
| [docs/m78-secure-auto-update.md](m78-secure-auto-update.md) | İmzalı güncelleme, geri alma ve platform doğrulamasına ilişkin M78 tasarımını, uygulama durumunu ve üretime geçişte açık kalan koşulları içerir. |
| [docs/macos-browser-isolation-probe.md](macos-browser-isolation-probe.md) | Apple Silicon üzerinde Docker ile tarayıcı yalıtımına yönelik tek makinedeki fizibilite denemelerini ve açık kalan soruları kaydeder. |
| [docs/phase1-acceptance.md](phase1-acceptance.md) | Faz 1’in 1.1–1.5 maddeleri için CLI/Desktop, checkpoint ve ilgili runtime işlevlerinin kabul matrisini ve tarihsel düzeltmelerini tutar. |
| [docs/phase2-acceptance.md](phase2-acceptance.md) | Faz 2’nin 2.1–2.6 geliştirme kapsamını özetler ve ilgili özellik, canlı sağlayıcı ve MCP kabul kayıtlarına bağlar. |
| [docs/phase2-live-provider-acceptance.md](phase2-live-provider-acceptance.md) | Satır içi bağlam, oturum araması, araç kataloğu ve programlı araç kullanımı için bildirilen dört hedefli canlı ChatGPT denemesini kaydeder. |
| [docs/platform-test-plan.md](platform-test-plan.md) | İşletim sistemlerine göre CLI/TUI doğrulamasının sırasını, hedef ortamları, kaynak kapsamını ve önceki sanal makine denemelerini açıklar. |
| [docs/programmatic-tool-execution-acceptance.md](programmatic-tool-execution-acceptance.md) | Araçların bir program içinden çağrılmasında alt çağrı yetkileri, yürütme sınırları ve Faz 2.6 kabul bulgularını belgeler. |
| [docs/session-search-acceptance.md](session-search-acceptance.md) | Geçmiş oturumların aranmasında filtreleme, hassas içeriğin ayıklanması ve inceleme sonrası düzeltmelerin kabul kaydını tutar. |
| [docs/terminal-coding-acceptance.md](terminal-coding-acceptance.md) | Terminalde temel kodlama akışının çalışma zamanı, izin istemleri ve araçlarla uçtan uca eşlemesini, macOS PTY denemesi dahil, belgeler. |
| [docs/terminal-delivery-scope.md](terminal-delivery-scope.md) | Terminal teslimi için tümüyle veya kısmen alınması önerilen Git değişikliklerini, kapsam dışı farkları ve kabul kapılarını kaydeder. |
| [docs/terminal-extension-acceptance.md](terminal-extension-acceptance.md) | Terminalden uzantı ve beceri işlevlerine erişimi, yerel TUI öğrenme onayını ve beceri yazarlığı denemelerini servis ve testlerle eşler. |
| [docs/tool-search-acceptance.md](tool-search-acceptance.md) | Büyük araç kataloglarının sınırlı arama, şema gösterimi ve sonraki turda etkinleştirme akışı için kabul kaydıdır. |
| [docs/windows-test-acceptance.md](windows-test-acceptance.md) | Windows üzerinde kaynak testlerinin hangi koşullarda çalıştığını, checkpoint sonuçlarını ve pakete ilişkin sınırlı doğrulamaları kaydeder. |
| [docs/worktree-acceptance.md](worktree-acceptance.md) | CLI ve Desktop üzerinden ayrık kardeş Git worktree oluşturma veya seçmenin oturum ve çalışma alanı takibiyle birlikte kabul ölçütlerini açıklar. |

## `docs/assets/` · 3 dosya

| Dosya | Görevi |
|---|---|
| [docs/assets/banner.png](assets/banner.png) | README’nin üstünde kullanılan 2172 × 724 piksellik Dragons Agent proje görselidir. |
| [docs/assets/dragons-cli-composer.png](assets/dragons-cli-composer.png) | Gelişmiş kullanım kılavuzunda model ve etkinlik satırı ile kırmızı ayraçların çevrelediği CLI girişini gösteren 1432 × 122 piksellik görseldir. |
| [docs/assets/dragons-cli.png](assets/dragons-cli.png) | README’de etkileşimli Dragons terminalini tanıtan 1454 × 1066 piksellik ekran görüntüsüdür. |

## `docs/dragons-web-dev/` · 22 dosya

| Dosya | Görevi |
|---|---|
| [docs/dragons-web-dev/2026-10-23-web-dashboard-scoped-gaps-workplan.md](dragons-web-dev/2026-10-23-web-dashboard-scoped-gaps-workplan.md) | Mevcut loopback HTML arayüzünün eksik işlevlerini, oturum ve sağlayıcı bilgilerinin HTTP/SSE sözleşmesini ve buna yönelik kabul kapsamını tarif eder. |
| [docs/dragons-web-dev/2026-11-06-accounts-composer-polish.md](dragons-web-dev/2026-11-06-accounts-composer-polish.md) | ChatGPT hesap durumu, OAuth kod penceresi, sohbet ekleri, iç gezinti arka planı ve diyalog hizalaması için tasarım ve kabul beklentilerini tanımlar. |
| [docs/dragons-web-dev/2026-11-06-appearance-workplan.md](dragons-web-dev/2026-11-06-appearance-workplan.md) | Genel görünüm, tema, tipografi, pencere düzeni, sohbet ve evcil hayvan ayarlarının anlık önizleme ve kaydetme davranışını planlar. |
| [docs/dragons-web-dev/2026-11-06-providers-layout-workplan.md](dragons-web-dev/2026-11-06-providers-layout-workplan.md) | Sağlayıcı ayarlarıyla masaüstü yerleşim düzenleyicisinin sahipliğini, arayüz gereksinimlerini ve yapılan düzeltmelerin doğrulamasını kaydeder. |
| [docs/dragons-web-dev/2026-11-16-pixel-background-workplan.md](dragons-web-dev/2026-11-16-pixel-background-workplan.md) | Sohbet ve diğer sayfalardaki hareketli kareli arka planın tema rengini, boşta davranışını, işaretçi etkileşimlerini ve testlerini tarif eder. |
| [docs/dragons-web-dev/2026-11-24-extension-management-workplan.md](dragons-web-dev/2026-11-24-extension-management-workplan.md) | Eklentiler, Skills Hub ve beceri öğreniminin API, CLI/TUI, Desktop IPC ve React katmanlarındaki yönetim sözleşmelerini ve aşamalı geliştirme kayıtlarını toplar. |
| [docs/dragons-web-dev/2026-11-24-pixel-motion-workplan.md](dragons-web-dev/2026-11-24-pixel-motion-workplan.md) | Uygulamaya özgü piksel animasyonu tercihini, macOS’un azaltılmış hareket ayarıyla ilişkisini ve tercih değişikliklerinin kapsamını açıklar. |
| [docs/dragons-web-dev/2026-11-24-skills-hub-scoped-acceptance.md](dragons-web-dev/2026-11-24-skills-hub-scoped-acceptance.md) | Paketle gelen beceriler için CLI ve gerçek Electron akışlarını, ölçülen kontrast kusurunu ve düzeltme sonrasındaki sınırlı kabul sonuçlarını kaydeder. |
| [docs/dragons-web-dev/2026-11-25-snapshot-backend-a-handoff.md](dragons-web-dev/2026-11-25-snapshot-backend-a-handoff.md) | Oturum anlık görüntüsünden yeni kayıt üretirken kopyalanacak verileri, geçmişe uygulanan sınırları ve sonraki host entegrasyonunun sorumluluğunu açıklar. |
| [docs/dragons-web-dev/2026-11-25-snapshot-backend-b1-handoff.md](dragons-web-dev/2026-11-25-snapshot-backend-b1-handoff.md) | Aktarılmış sohbet geçmişinin değişmez ek bağlam olarak model isteklerine eklenmesini, bağlam bütçesini ve runtime testlerindeki düzeltmeleri belgeler. |
| [docs/dragons-web-dev/2026-11-25-snapshot-backend-b2-cli-handoff.md](dragons-web-dev/2026-11-25-snapshot-backend-b2-cli-handoff.md) | Anlık görüntünün CLI üzerinden önizlenmesi, onaylanması ve yeni oturuma dönüştürülmesi için uygulama ve test teslim kaydını içerir. |
| [docs/dragons-web-dev/2026-11-25-snapshot-backend-b3-desktop-handoff.md](dragons-web-dev/2026-11-25-snapshot-backend-b3-desktop-handoff.md) | Aynı oturum kopyalama işleminin güvenilen Desktop host’u ve IPC üzerinden gerçekleştirilmesine ilişkin kapsam, inceleme ve test kayıtlarını verir. |
| [docs/dragons-web-dev/2026-11-25-snapshot-display-api-handoff.md](dragons-web-dev/2026-11-25-snapshot-display-api-handoff.md) | İçe alınmış geçmişin session_transcript yanıtındaki snapshotDisplay alanında nasıl sunulacağını ve arayüzün okuma sonucu güncelliğini nasıl denetleyeceğini tanımlar. |
| [docs/dragons-web-dev/2026-11-25-snapshot-display-backend-handoff.md](dragons-web-dev/2026-11-25-snapshot-display-backend-handoff.md) | Host’un oturum sahibine aktarılmış geçmişi salt okunur gösterim verisine dönüştürerek sunmasını ve bu işlemin doğrulama bulgularını kaydeder. |
| [docs/dragons-web-dev/2026-11-25-snapshot-frontend-f1-history-handoff.md](dragons-web-dev/2026-11-25-snapshot-frontend-f1-history-handoff.md) | İçe alınan geçmişin Desktop görünümünde okunması ve rota değişince yaşam döngüsünün doğru sonlandırılması için F1 düzeltme ve kabul kaydıdır. |
| [docs/dragons-web-dev/2026-11-25-snapshot-frontend-f2-handoff.md](dragons-web-dev/2026-11-25-snapshot-frontend-f2-handoff.md) | F2 arayüzündeki önizleme, kullanıcı onayı, kopya oluşturma ve sonradan ayrı bir eylemle açma akışını ve doğrulama kayıtlarını içerir. |
| [docs/dragons-web-dev/2026-11-25-snapshot-uiux-handoff.md](dragons-web-dev/2026-11-25-snapshot-uiux-handoff.md) | Geçmiş görüntüleme ve sohbeti dallandırma pencerelerinde bulunan kullanılabilirlik sorunlarını, odak düzeltmelerini ve gerçek Electron doğrulamasını açıklar. |
| [docs/dragons-web-dev/2026-11-26-chat-presentation-workplan.md](dragons-web-dev/2026-11-26-chat-presentation-workplan.md) | Referans görselleri sohbet kabuğu, boş durum, mesaj sunumu ve gezinme davranışlarına eşler. Uygulama kararlarını ve aşamalı test bulgularını toplar. |
| [docs/dragons-web-dev/2026-11-26-desktop-statistics-polish-workplan.md](dragons-web-dev/2026-11-26-desktop-statistics-polish-workplan.md) | Desktop istatistikleri için profil kapsamını, salt okunur IPC üzerinden gelen ölçümleri ve sohbet düzeniyle birlikte ele alınan arayüz işlerini belgeler. |
| [docs/dragons-web-dev/2026-11-26-statistics-chart-kit-workplan.md](dragons-web-dev/2026-11-26-statistics-chart-kit-workplan.md) | Altı istatistik panelindeki veri modelini, zaman aralıklarını, takvim ısı haritasını, sıralamaları, karşılaştırma çubuklarını ve göstergeleri tarif eder. |
| [docs/dragons-web-dev/2026-11-27-chat-ai-elements-radix-workplan.md](dragons-web-dev/2026-11-27-chat-ai-elements-radix-workplan.md) | Sohbet, araç etkinliği ve mesaj girişinde kullanılan shadcn/Radix parçalarının kaynaklarını, yerel uyarlamalarını ve Electron ekran kanıtlarını eşler. |
| [docs/dragons-web-dev/2026-11-27-statistics-compact-workplan.md](dragons-web-dev/2026-11-27-statistics-compact-workplan.md) | Kompakt istatistik ekranındaki sayılar, grafikler, sıralamalar ve açılır envanterin okuma sırasını tarif eder. Eksik ölçümlerin gösterim kurallarını içerir. |

## `docs/dragons-web-dev/evidence/compact-chat/` · 3 dosya

| Dosya | Görevi |
|---|---|
| [docs/dragons-web-dev/evidence/compact-chat/electron-marked.png](dragons-web-dev/evidence/compact-chat/electron-marked.png) | 1100 × 720 piksellik kompakt sohbet ekranında mesaj, araç durumu ve giriş alanının ilgili bileşenlerini işaretleyen Electron görüntüsüdür. |
| [docs/dragons-web-dev/evidence/compact-chat/electron.json](dragons-web-dev/evidence/compact-chat/electron.json) | Aynı kompakt sohbet görüntüsünde balon, açılır araç düğmesi, rozet ve giriş grubunun ölçülmüş DOM konum ve boyutlarını saklar. |
| [docs/dragons-web-dev/evidence/compact-chat/electron.png](dragons-web-dev/evidence/compact-chat/electron.png) | Yalıtılmış örnek konuşmayı Dragon/Dark görünümünde, açıklama işaretleri olmadan gösteren özgün 1100 × 720 piksellik Electron görüntüsüdür. |

## `docs/dragons-web-dev/evidence/dragon-flight/` · 2 dosya

| Dosya | Görevi |
|---|---|
| [docs/dragons-web-dev/evidence/dragon-flight/chat-dark.png](dragons-web-dev/evidence/dragon-flight/chat-dark.png) | Ejderha uçuş efektinin koyu sohbet yüzeyindeki piksel ızgarasında görünümünü gösteren Electron test görüntüsüdür. |
| [docs/dragons-web-dev/evidence/dragon-flight/settings-light.png](dragons-web-dev/evidence/dragon-flight/settings-light.png) | Ejderha uçuş efektinin açık temalı ayarlar sayfasındaki görünümünü gösteren Electron test görüntüsüdür. |

## `experiments/macos-native/` · 6 dosya

| Dosya | Görevi |
|---|---|
| [experiments/macos-native/macos-native-auth-lab.c](../experiments/macos-native/macos-native-auth-lab.c) | Mach IPC’nin sağladığı denetim bilgisini ve Security framework’ünü kullanarak göndericinin kimliğini doğrulayan deney alıcısıdır. |
| [experiments/macos-native/macos-native-auth-lab.test.c](../experiments/macos-native/macos-native-auth-lab.test.c) | Farklı geçici kod imzalarıyla derlenen gönderici görevi görür ve deney alıcısının bunları ayırt etmesini sınar. |
| [experiments/macos-native/macos-native-helper-lab.c](../experiments/macos-native/macos-native-helper-lab.c) | Kalıtılan dosya tanıtıcıları üzerinden ana süreçle haberleşen yardımcı sürecin yaşam süresini araştıran C programıdır. |
| [experiments/macos-native/macos-native-helper-lab.test.c](../experiments/macos-native/macos-native-helper-lab.test.c) | Geçici ana süreç ve yardımcı süreçler başlatarak iletişim kanalı, kapanış ve hata durumlarını dışarıdan denetler. |
| [experiments/macos-native/test-macos-native-auth.sh](../experiments/macos-native/test-macos-native-auth.sh) | Kimlik doğrulama deneyindeki C programlarını derleyip geçici olarak imzalar ve kabul veya ret senaryolarını çalıştırır. |
| [experiments/macos-native/test-macos-native-helper.sh](../experiments/macos-native/test-macos-native-helper.sh) | macOS yardımcı süreç deneyini geçici dizinde derler ve yerel C test programını çağırır. |

## `extensions/vscode-selected-text/` · 4 dosya

| Dosya | Görevi |
|---|---|
| [extensions/vscode-selected-text/document.mjs](../extensions/vscode-selected-text/document.mjs) | VS Code dışa aktarıcısı ve Desktop içe aktarıcısının paylaştığı seçim belgesi biçimini ve içerik sınırlarını doğrular. |
| [extensions/vscode-selected-text/extension.cjs](../extensions/vscode-selected-text/extension.cjs) | Kullanıcının seçili metni yeni bir .dragonsrequest dosyasına kaydettiği VS Code komutunu uygular. |
| [extensions/vscode-selected-text/package.json](../extensions/vscode-selected-text/package.json) | VS Code eklentisinin kimliğini, sürüm gereksinimini, giriş noktasını ve komut ile menü katkısını bildirir. |
| [extensions/vscode-selected-text/README.md](../extensions/vscode-selected-text/README.md) | VS Code’da seçili metnin yerel belgeye aktarılmasını ve Dragons Desktop sohbet taslağına önizlemeyle eklenmesini açıklar. |

## `native/` · 1 dosya

| Dosya | Görevi |
|---|---|
| [native/.DS_Store](../native/.DS_Store) | Finder’ın yerel modüller klasörü için oluşturduğu görünüm üstverisi. |

## `native/checkpoint-win32/` · 2 dosya

| Dosya | Görevi |
|---|---|
| [native/checkpoint-win32/binding.gyp](../native/checkpoint-win32/binding.gyp) | Windows geri alma eklentisinin C++ kaynağını ve node-gyp derleme hedefini tanımlar. |
| [native/checkpoint-win32/open.cc](../native/checkpoint-win32/open.cc) | Windows dosya tutamaçlarıyla çalışan Node yerel eklentisidir. Geri alma sistemi için dosya açma, kimlik denetimi, okuma, değiştirme ve silme işlemlerini sunar. |

## `scripts/` · 48 dosya

| Dosya | Görevi |
|---|---|
| [scripts/build-browser-parent-probe.mjs](../scripts/build-browser-parent-probe.mjs) | macOS arm64 üzerinde Chrome veya Firefox için ana süreç kimliği testinde kullanılacak geçici yerel yardımcıyı ve geliştirme uzantısını hazırlar. |
| [scripts/build-checkpoint-native.mjs](../scripts/build-checkpoint-native.mjs) | Windows’ta node-gyp ile yerel checkpoint modülünü derleyen platforma özel giriş betiğidir. |
| [scripts/build-personal-browser.mjs](../scripts/build-personal-browser.mjs) | Kişisel tarayıcı geliştirme ve inceleme senaryoları için yüklenmemiş uzantı paketlerini seçilen yeni dizinde oluşturur. |
| [scripts/clean-build.mjs](../scripts/clean-build.mjs) | İstenen hedefe göre yalnızca derleyicinin dist veya .test-build çıktı dizinini temizler. |
| [scripts/desktop-nsis-cleanup.ps1](../scripts/desktop-nsis-cleanup.ps1) | Windows NSIS kabul testinden kalan kurulum dizinini ve kaldırıcıyı doğruladıktan sonra temizler. |
| [scripts/dragons-ci.apparmor](../scripts/dragons-ci.apparmor) | Ubuntu CI ortamındaki sabit Chromium/Electron yürütücüsüne kullanıcı ad alanı kullanımı için AppArmor profili sağlar. |
| [scripts/drive-desktop-picker.ps1](../scripts/drive-desktop-picker.ps1) | Windows’un gerçek yerel dosya veya çalışma dizini seçim penceresini kabul testinde sürer. |
| [scripts/finalize-build.mjs](../scripts/finalize-build.mjs) | TypeScript derlemesi sonrası POSIX sistemlerde CLI giriş dosyasına yürütme iznini geri verir. |
| [scripts/fixture-installed-mixture-child.mjs](../scripts/fixture-installed-mixture-child.mjs) | Paketlenmiş Electron’u Node modunda kullanan çoklu model testinde alt sürecin girdi, köprü ve sonuç akışını yürütür. |
| [scripts/launch-desktop.mjs](../scripts/launch-desktop.mjs) | Geliştirme masaüstü uygulamasını başlatır. macOS’ta ayrı geliştirme paketiyle uygulamanın doğru Dock kimliğini kullanmasını sağlar. |
| [scripts/native-tab-libraries.mjs](../scripts/native-tab-libraries.mjs) | Yerel macOS sekme paketinde izin verilen Electron ve yerel modül kütüphanelerinin imza özetlerini denetler ve yükleme kısıtını uygular. |
| [scripts/package-native-tabs.mjs](../scripts/package-native-tabs.mjs) | macOS arm64 sekme sürümünün sabit konumlu yerel .pkg yükleyicisini üretir, içeriği ve izinleri paketi açarak doğrular. |
| [scripts/package-vscode-selection.mjs](../scripts/package-vscode-selection.mjs) | Seçili metin aktaran VS Code eklentisini çevrimdışı yüklenebilir VSIX arşivi olarak paketler. |
| [scripts/preview-cli.mjs](../scripts/preview-cli.mjs) | Dokümantasyon ekran görüntüleri için gerçek terminalde kimlik bilgisi içermeyen örnek bir CLI görünümü üretir. |
| [scripts/release-check.mjs](../scripts/release-check.mjs) | Test, tip denetimi, frontend testleri, derleme ve CLI paket doğrulamasını sırasıyla çalıştırır, hata alınan aşamada durur. |
| [scripts/run-tests.mjs](../scripts/run-tests.mjs) | Derlenmiş Node testleriyle kaynak .test.mjs dosyalarını alt dizinlerden bulur ve platformlar arasında aynı keşif kurallarıyla çalıştırır. |
| [scripts/serve-remote.mjs](../scripts/serve-remote.mjs) | Kaynak depodan ortak çalışma zamanını yerel geri döngü adresinde, bearer doğrulamalı bir sunucu olarak başlatır. |
| [scripts/stage-desktop-chrome.mjs](../scripts/stage-desktop-chrome.mjs) | macOS arm64 paketlenirken Electron özellik anahtarlarını ayarlar ve Chrome eşleme yardımcılarıyla eşleme uzantısını pakete yerleştirir. |
| [scripts/stage-mac-tab-control.mjs](../scripts/stage-mac-tab-control.mjs) | Ayrı macOS sekme kontrol uygulamasının yerel test dağıtımını hazırlar, imzalı bileşenler ile kimlik eşleşmelerini denetler. |
| [scripts/stage-review-helper.mjs](../scripts/stage-review-helper.mjs) | Tarayıcıya ait beklenen üst süreç koşuluyla yerel inceleme yardımcısını hazırlar ve imzadaki koşulu doğrular. |
| [scripts/test-worker-home.mjs](../scripts/test-worker-home.mjs) | Node test işçisi başına geçici kullanıcı ve yapılandırma klasörü oluşturarak test profillerini birbirinden ayırır. |
| [scripts/verify-cli-model-picker-pty.py](../scripts/verify-cli-model-picker-pty.py) | Model seçicinin klavye ve terminal davranışını gerçek derlenmiş CLI’yi bir POSIX sözde terminalinde çalıştırarak sınar. |
| [scripts/verify-computer-use-hidden.mjs](../scripts/verify-computer-use-hidden.mjs) | Gizli Electron test penceresiyle paketlenmiş bilgisayar kullanım araçlarında onayı, güncel hedefi ve işlemin etkisini denetler. |
| [scripts/verify-desktop-credentials.mjs](../scripts/verify-desktop-credentials.mjs) | Paketlenmiş yürütücüyle, teste özel hesaplarda işletim sisteminin yerel kimlik bilgisi deposu entegrasyonunu sınar. |
| [scripts/verify-desktop-dmg.mjs](../scripts/verify-desktop-dmg.mjs) | macOS DMG’yi salt okunur bağlar, uygulamayı geçici bir konuma kopyalar ve ASAR ile çalıştırma kontrollerini uygular. |
| [scripts/verify-desktop-installed-batch.mjs](../scripts/verify-desktop-installed-batch.mjs) | Paketlenmiş Desktop’ta toplu kuyruğun ardışık çalışmasını, kalıcı ilerlemeyi, kapanış sonrası durumu ve sahipsiz iş kurtarmasını sınar. |
| [scripts/verify-desktop-installed-chatgpt-preflight.mjs](../scripts/verify-desktop-installed-chatgpt-preflight.mjs) | Paketlenmiş uygulamada ChatGPT kimlik bilgisinin hazır oluşunu, model görevi göndermeden ve ağda yenileme yapmadan denetler. |
| [scripts/verify-desktop-installed-cron.mjs](../scripts/verify-desktop-installed-cron.mjs) | Seçilen moda göre paketlenmiş uygulamadaki zamanlanmış görev, oturum döngüsü, kalıcı hedef ve otomasyon hata durumlarını sınar. |
| [scripts/verify-desktop-installed-kanban-worker.mjs](../scripts/verify-desktop-installed-kanban-worker.mjs) | Paketlenmiş Desktop’ta iki profil arasında Kanban devrini, ayrı salt okunur işçileri ve bağımlı görev sırasını sınar. |
| [scripts/verify-desktop-installed-mixture-live.mjs](../scripts/verify-desktop-installed-mixture-live.mjs) | Açıkça seçilen canlı senaryoda paketlenmiş arayüzden yerel model ve ChatGPT yanıtlarını alıp yerel modelde sentezlenmesini denetler. |
| [scripts/verify-desktop-installed-mixture-synthesis.mjs](../scripts/verify-desktop-installed-mixture-synthesis.mjs) | Yalıtılmış profil ve geri döngü model servisleriyle paketlenmiş uygulamanın aday yanıtlarını birleştirmesini ve aday hatasını ele alışını sınar. |
| [scripts/verify-desktop-installed-mixture.mjs](../scripts/verify-desktop-installed-mixture.mjs) | Çoklu model isteğinin paylaşım onayı, kesin sağlayıcı ve model önizlemesi ve seçim değiştiğinde reddedilmesi davranışlarını sınar. |
| [scripts/verify-desktop-installed.mjs](../scripts/verify-desktop-installed.mjs) | Paketlenmiş gerçek Desktop girişini çalıştırır, sandbox, oturum sürdürme, okuma yetkisi ve kapanış akışını denetler. |
| [scripts/verify-desktop-linux.mjs](../scripts/verify-desktop-linux.mjs) | Tek kullanımlık Linux CI ortamında AppImage veya Debian dağıtımını ve çalıştırma, arşiv ve kaldırma kontrollerini yürütür. |
| [scripts/verify-desktop-mac-boundary.mjs](../scripts/verify-desktop-mac-boundary.mjs) | İmzalı macOS paketinde Electron özellik anahtarlarını, ASAR bütünlüğünü ve yürütülebilir bileşenlerin yetkilerini statik olarak inceler. |
| [scripts/verify-desktop-nsis.ps1](../scripts/verify-desktop-nsis.ps1) | Geçici Windows CI ortamında NSIS yükleyicisiyle gerçek kurulum, paketlenmiş uygulamayı başlatma ve kaldırma döngüsünü doğrular. |
| [scripts/verify-desktop-package.mjs](../scripts/verify-desktop-package.mjs) | Electron ASAR arşivini açarak içerdiği dosyaları dağıtım için tanımlanmış izinli dosya listesiyle karşılaştırır. |
| [scripts/verify-desktop-picker.mjs](../scripts/verify-desktop-picker.mjs) | Yalıtılmış profilde gerçek işletim sistemi seçim penceresinden yapılan seçim veya iptalin Desktop’a dönüşünü doğrular. |
| [scripts/verify-desktop-smoke.mjs](../scripts/verify-desktop-smoke.mjs) | Gerçek Electron penceresi ve üretim preload’u ile yerel test modelini kullanarak IPC, oturum, onay, iptal ve çeşitli panel akışlarını sınar. |
| [scripts/verify-execution-docker-live.mjs](../scripts/verify-execution-docker-live.mjs) | Yerel Docker motoru ve önceden alınmış imajla komut onayı, ağ ve dosya sınırları ve iptalde konteyner temizliğini doğrular. |
| [scripts/verify-execution-hpc-live.mjs](../scripts/verify-execution-hpc-live.mjs) | Geçici Linux ortamında gerçek Apptainer/Singularity ve güvenilen SIF imajıyla yürütme, yalıtım ve kaynak davranışlarını sınar. |
| [scripts/verify-execution-ssh-live.mjs](../scripts/verify-execution-ssh-live.mjs) | macOS arm64 üzerinde geçici yerel SSH ortamı kurarak SSH komut yürütücüsünün gerçek süreçlerle davranışını doğrular. |
| [scripts/verify-host-egress-live.mjs](../scripts/verify-host-egress-live.mjs) | Yerel HTTPS test hizmetiyle ana uygulama üzerinden gönderilen onaylı isteklerin ve kimlik bilgisi sınırlarının davranışını denetler. |
| [scripts/verify-job-stability.mjs](../scripts/verify-job-stability.mjs) | Belirli arka plan işi regresyon testini tekrar tekrar paralel çalıştırıp Windows CI’daki aralıklı hataları türlerine göre sayar. |
| [scripts/verify-package.mjs](../scripts/verify-package.mjs) | CLI paket arşivini denetler, yalıtılmış konuma kurar ve kurulu giriş noktasıyla örnek çalışma alanında işlev kontrolleri yapar. |
| [scripts/verify-tui-pty.py](../scripts/verify-tui-pty.py) | Derlenmiş CLI’nin terminal arayüzünü POSIX sözde terminalinde kontrollü girdiler ve yerel test verileriyle sınar. |
| [scripts/verify-web-research-live.mjs](../scripts/verify-web-research-live.mjs) | Seçildiğinde sabit genel sayfalardan metin çıkarma veya Brave, Tavily ve X arama sağlayıcılarına canlı sorgu kabulünü sınar. |
| [scripts/verify-windows-packaged-checkpoint.mjs](../scripts/verify-windows-packaged-checkpoint.mjs) | Paketlenmiş Windows Electron yürütücüsünden yerel checkpoint bağını yükler ve dosya kaydı, değişiklik ve geri alma döngüsünü sınar. |

## `scripts/desktop-chrome-pair/` · 2 dosya

| Dosya | Görevi |
|---|---|
| [scripts/desktop-chrome-pair/manifest.json](../scripts/desktop-chrome-pair/manifest.json) | Dağıtım paketindeki Chrome eşleme uzantısının Manifest V3 kaydını, nativeMessaging iznini ve açılır penceresini tanımlar. |
| [scripts/desktop-chrome-pair/pair.html](../scripts/desktop-chrome-pair/pair.html) | Paketlenen Chrome uzantısında Desktop’ın verdiği tek kullanımlık kodun girildiği eşleme formunu sunar. |

## `spikes/` · 1 dosya

| Dosya | Görevi |
|---|---|
| [spikes/.DS_Store](../spikes/.DS_Store) | Finder’ın spikes klasörünün görünüm bilgilerini tutan macOS metadata dosyasıdır. |

## `tests/` · 1 dosya

| Dosya | Görevi |
|---|---|
| [tests/.DS_Store](../tests/.DS_Store) | Finder’ın test dizini görünümüne ait macOS üstverisidir. |

## `tests/acceptance/` · 25 dosya

| Dosya | Görevi |
|---|---|
| [tests/acceptance/acceptance-chatgpt.ts](../tests/acceptance/acceptance-chatgpt.ts) | Gerçek ChatGPT sağlayıcısı için kabul programını çağırır ve bağımsız örnek proje doğrulamasını çıktıya dönüştürür. |
| [tests/acceptance/acceptance-live.test.ts](../tests/acceptance/acceptance-live.test.ts) | READ onay zincirinin örnek dosyanın gerçek okumasına ulaştığını denetler. |
| [tests/acceptance/acceptance-live.ts](../tests/acceptance/acceptance-live.ts) | Seçili sağlayıcıyla gerçek çalışma zamanından dosya okuma kabulünü yürütür, deterministik deneme ile canlı kanıtı ayırır. |
| [tests/acceptance/acceptance-openai.ts](../tests/acceptance/acceptance-openai.ts) | OpenAI sağlayıcısının kabul programını komut satırından çağırır ve dosya/test doğrulamasının sonucunu bildirir. |
| [tests/acceptance/chatgpt-stream-trace.test.ts](../tests/acceptance/chatgpt-stream-trace.test.ts) | Akış uyumsuzluğu tanısının yanıt gövdesini sızdırmadığını sınar. |
| [tests/acceptance/chatgpt-stream-trace.ts](../tests/acceptance/chatgpt-stream-trace.ts) | ChatGPT akışında araç çağrısının ulaştığı aşamaları, ham yanıtları kaydetmeden sınıflandırır. |
| [tests/acceptance/chrome-tab-link.mjs](../tests/acceptance/chrome-tab-link.mjs) | Chrome for Testing ve geçici profille uzantı işçisine bağlanır, sabit seçimin ve örnek metnin okunmasını denetler. |
| [tests/acceptance/desktop-acceptance.mjs](../tests/acceptance/desktop-acceptance.mjs) | Paketli Desktop kabulü için çalışma sonucunun kesinleşmesini ve platforma uygun temiz kapanışı denetler. |
| [tests/acceptance/desktop-linux-acceptance.mjs](../tests/acceptance/desktop-linux-acceptance.mjs) | Linux paketi kaldırıldıktan sonra masaüstü bütünleşmesi ve artık bağlantıların bulunmadığını doğrulamaya yarar. |
| [tests/acceptance/desktop-picker-acceptance.mjs](../tests/acceptance/desktop-picker-acceptance.mjs) | Oturumun seçilen klasöre bağlılığını doğrular ve klasör seçici kabulündeki süreç grubunu temizler. |
| [tests/acceptance/live-smoke.test.ts](../tests/acceptance/live-smoke.test.ts) | Canlı sağlayıcı denemesinin ağ isteğinden önce açık seçim ve anahtar gerektirdiğini sınar. |
| [tests/acceptance/live-smoke.ts](../tests/acceptance/live-smoke.ts) | Geçici hata içeren projeyi kurar, canlı model ve CLI ile onarım sonrası kaynak dosyayı ve test sonucunu denetler. |
| [tests/acceptance/lsp-real-server.mjs](../tests/acceptance/lsp-real-server.mjs) | Açıkça istenirse geçici projede önceden kurulu gerçek dil sunucusuyla LSP tanı kabulünü çalıştırır. |
| [tests/acceptance/m32-mcp-acceptance.test.ts](../tests/acceptance/m32-mcp-acceptance.test.ts) | Resmî SDK ile çalışan stdio MCP sunucusunun keşiften temiz kapanışa kadar yaşam döngüsünü sınar. |
| [tests/acceptance/mcp-chatgpt.test.ts](../tests/acceptance/mcp-chatgpt.test.ts) | Harici MCP yoklamasının yalnızca seçili geçici dosyayı okuyabildiğini denetler. |
| [tests/acceptance/mcp-chatgpt.ts](../tests/acceptance/mcp-chatgpt.ts) | Gerçek ChatGPT ile harici stdio MCP sunucusunu geçici projede belirlenmiş bir dosya okumasına izin vererek dener. |
| [tests/acceptance/packaged-api-key-fixture.mjs](../tests/acceptance/packaged-api-key-fixture.mjs) | Paketli sürecin kendi geçici yerel anahtarını üretmesi, okuması ve kaldırması için kabul yardımcısıdır. |
| [tests/acceptance/packaged-automation-live-errors.mjs](../tests/acceptance/packaged-automation-live-errors.mjs) | Paketli uygulamadaki otomasyon komutlarına gerçek sağlayıcı hatası döndüğünde arayüzdeki hata durumunu denetler. |
| [tests/acceptance/packaged-chatgpt-diagnostics.mjs](../tests/acceptance/packaged-chatgpt-diagnostics.mjs) | Paketli uygulamanın ChatGPT kimlik hazırlığını model çağrısı yapmadan denetler ve güvenli gözlem özeti çıkarır. |
| [tests/acceptance/packaged-chatgpt-task-diagnostics.mjs](../tests/acceptance/packaged-chatgpt-task-diagnostics.mjs) | Paket içindeki gerçek görev aşamalarını pasif izleyerek sınırlı tanı olayları oluşturur. |
| [tests/acceptance/packaged-keychain-context.mjs](../tests/acceptance/packaged-keychain-context.mjs) | Anahtar Zinciri kabulü için işletim sisteminin ev dizinini koruyan, alt süreç ortamı sınırlandırılmış bağlamı hazırlar. |
| [tests/acceptance/phase2-chatgpt.test.ts](../tests/acceptance/phase2-chatgpt.test.ts) | İkinci aşama senaryolarını deterministik modelle gerçek CLI üzerinden çalıştırır. |
| [tests/acceptance/phase2-chatgpt.ts](../tests/acceptance/phase2-chatgpt.ts) | İkinci aşama ChatGPT kabul projelerini ve Git durumunu kurar, yürütme gözlemlerini sınıflandırır ve doğrular. |
| [tests/acceptance/provider-acceptance.test.ts](../tests/acceptance/provider-acceptance.test.ts) | Canlı OpenAI kabul senaryosunun açık seçim olmadan başlamadığını denetler. |
| [tests/acceptance/provider-acceptance.ts](../tests/acceptance/provider-acceptance.ts) | Canlı OpenAI ve ChatGPT kabulü için örnek proje, hazır olma denetimi, CLI onayları ve bağımsız sonuç denetimlerini paylaşır. |

## `tests/background/` · 4 dosya

| Dosya | Görevi |
|---|---|
| [tests/background/background-tasks.test.ts](../tests/background/background-tasks.test.ts) | Sürece yerel arka plan görevinin durum ve rapor sınırlarını sınar. |
| [tests/background/persistent-job-lifecycle.test.ts](../tests/background/persistent-job-lifecycle.test.ts) | Kalıcı çalışıyor durumuna geçiş zaman aşımında model oluşturulmadığını sınar. |
| [tests/background/persistent-job-rename-cancellation.test.ts](../tests/background/persistent-job-rename-cancellation.test.ts) | Windows yeniden adlandırma denemesinin iptal işlemiyle sıralanmasını denetler. |
| [tests/background/persistent-job-rename.test.ts](../tests/background/persistent-job-rename.test.ts) | Başka dosya işlemlerindeki Windows EPERM hatası için yeniden adlandırma tekrarının tetiklenmediğini sınar. |

## `tests/build/` · 1 dosya

| Dosya | Görevi |
|---|---|
| [tests/build/layout.test.mjs](../tests/build/layout.test.mjs) | Üretim kaynaklarında ve derlenmiş çıktıda test girişlerinin bulunmadığını denetler. |

## `tests/checkpoint/` · 13 dosya

| Dosya | Görevi |
|---|---|
| [tests/checkpoint/checkpoint-chain.test.ts](../tests/checkpoint/checkpoint-chain.test.ts) | Ardışık değişiklik ve silme işlemlerini geri alırken gerçek dosya kimliğinin korunmasını sınar. |
| [tests/checkpoint/checkpoint-coverage.test.ts](../tests/checkpoint/checkpoint-coverage.test.ts) | Karma yapısal yamada çakışma veya hassas içerik algılanınca hiçbir kısmi yazma yapılmadığını denetler. |
| [tests/checkpoint/checkpoint-diff.test.ts](../tests/checkpoint/checkpoint-diff.test.ts) | Hassas bilgi içeren dosya adlarının değişiklik seçicisi olarak yayımlanmadığını sınar. |
| [tests/checkpoint/checkpoint-large-file.test.ts](../tests/checkpoint/checkpoint-large-file.test.ts) | Büyük dosyalarda hassas içerik ve UTF-8 kontrollerinin yalnızca önizlemeye uygulanmadığını sınar. |
| [tests/checkpoint/checkpoint-lifecycle.test.ts](../tests/checkpoint/checkpoint-lifecycle.test.ts) | Kapanış sırasında geciken yürütme hakkının bir kez bırakıldığını denetler. |
| [tests/checkpoint/checkpoint-operation-patches.test.mjs](../tests/checkpoint/checkpoint-operation-patches.test.mjs) | Yama önizlemesi kısaltılmadan önce belgenin tamamının gizlilik denetiminden geçtiğini sınar. |
| [tests/checkpoint/checkpoint-platform.test.ts](../tests/checkpoint/checkpoint-platform.test.ts) | Desteklenmeyen platformda kontrol noktası alımının dosyayı değiştirmeden reddedildiğini denetler. |
| [tests/checkpoint/checkpoint-sensitive.test.ts](../tests/checkpoint/checkpoint-sensitive.test.ts) | İşlem öncesi veya sonrası veride hassas içerik bulunduğunda kayıt ve yazmanın engellendiğini sınar. |
| [tests/checkpoint/checkpoint-structural-fs.test.ts](../tests/checkpoint/checkpoint-structural-fs.test.ts) | İç içe klasörlerde oluşturma, düzenleme ve silme sonrasında seçili geri alma çakışmalarını sınar. |
| [tests/checkpoint/checkpoint-structural-integration.test.ts](../tests/checkpoint/checkpoint-structural-integration.test.ts) | Karma yamada hassas son içerik veya aşırı hazırlık boyutunun yazmayı önlediğini denetler. |
| [tests/checkpoint/checkpoint-support.ts](../tests/checkpoint/checkpoint-support.ts) | Platform güvenli dosya işlemlerini sağladığında kontrol noktası testini çalıştıran, diğer durumda atlanmış işaretleyen yardımcıdır. |
| [tests/checkpoint/checkpoint-windows-native.test.ts](../tests/checkpoint/checkpoint-windows-native.test.ts) | Windows üzerinde geçici dosyanın kontrol noktasıyla yakalanmasını, değiştirilmesini ve geri yüklenmesini sınar. |
| [tests/checkpoint/checkpoint.test.ts](../tests/checkpoint/checkpoint.test.ts) | İzin verilmeyen yolların, bağlantıların ve ikili verilerin kontrol noktasına alınmadığını sınar. |

## `tests/cli/` · 25 dosya

| Dosya | Görevi |
|---|---|
| [tests/cli/cli-batch.test.ts](../tests/cli/cli-batch.test.ts) | Toplu işlem komutlarının yalnızca açık ve sınırlı CLI girdilerini kabul ettiğini sınar. |
| [tests/cli/cli-fallback.test.ts](../tests/cli/cli-fallback.test.ts) | Yedek modele geçişin çağrı öncesinde kaydedildiğini ve sonraki oturumda sürdürüldüğünü denetler. |
| [tests/cli/cli-kanban.test.ts](../tests/cli/cli-kanban.test.ts) | Kanban komutunun fazla argümanları ve hatalı revizyonları reddettiğini sınar. |
| [tests/cli/cli-mixture.test.ts](../tests/cli/cli-mixture.test.ts) | Çoklu ajan komutunun farklı kayıtlı sağlayıcılar ve sınırlı sorular istediğini sınar. |
| [tests/cli/cli-persistent-goals.test.ts](../tests/cli/cli-persistent-goals.test.ts) | Bozuk hedef komutunun modele iletilmeden reddedildiğini denetler. |
| [tests/cli/cli-session-loop.test.ts](../tests/cli/cli-session-loop.test.ts) | Zamanlanmış salt okunur turun devam bilgisinin ön plandaki CLI girişine aktarıldığını sınar. |
| [tests/cli/cli.test.ts](../tests/cli/cli.test.ts) | Etkileşimli girişin model çağrısı yapmadan sağlayıcı ve model seçimini izlediğini sınar. |
| [tests/cli/commands.test.ts](../tests/cli/commands.test.ts) | Komut ayrıştırıcısının yerel ve iletilen komut biçimlerini koruduğunu denetler. |
| [tests/cli/cron-startup-linux.test.ts](../tests/cli/cron-startup-linux.test.ts) | Linux zamanlayıcısının profil/çalışma alanına bağlı kullanıcı birimini başlatmadan kurduğunu sınar. |
| [tests/cli/cron-startup-windows.test.ts](../tests/cli/cron-startup-windows.test.ts) | Windows oturum açma kaydının kullanıcıya özel, isteğe bağlı ve Unicode uyumlu olduğunu sınar. |
| [tests/cli/cron-startup.test.ts](../tests/cli/cron-startup.test.ts) | Cron başlangıç komutunun açık işlem gerektirdiğini ve fazla argümanları reddettiğini sınar. |
| [tests/cli/cron.test.ts](../tests/cli/cron.test.ts) | Cron komutlarının yalnızca desteklenen sınırlı biçimlerini kabul ettiğini denetler. |
| [tests/cli/desktop-launch.test.ts](../tests/cli/desktop-launch.test.ts) | Argümansız macOS TTY açılışının Desktop seçimini ve açık terminal seçiminin argüman aktarımını sınar. |
| [tests/cli/model-picker.test.ts](../tests/cli/model-picker.test.ts) | Model seçicisinde sağlayıcı, model ve düşünme düzeyi sayfalarından yalnızca son seçimin uygulandığını sınar. |
| [tests/cli/selection-menu.test.ts](../tests/cli/selection-menu.test.ts) | Seçim menüsünde tüm seçeneklere dar veya yeniden boyutlandırılmış terminalde erişilebildiğini sınar. |
| [tests/cli/session-deletion.test.ts](../tests/cli/session-deletion.test.ts) | Geçersiz oturum silme isteğinin oturum deposu oluşturmamasını denetler. |
| [tests/cli/session-snapshot.test.ts](../tests/cli/session-snapshot.test.ts) | Anlık görüntü komutunun belirsiz seçimleri ve başka süreçten doğrulama değerlerini reddettiğini sınar. |
| [tests/cli/skill-authoring.test.ts](../tests/cli/skill-authoring.test.ts) | Beceri yazma komutunda eksik veya çelişkili onay ve güvensiz yolların reddini sınar. |
| [tests/cli/skill-learning.test.ts](../tests/cli/skill-learning.test.ts) | Beceri öğrenme komutlarının sağlayıcıya gitmediğini ve yönlendirilmiş girdinin onay sayılmadığını sınar. |
| [tests/cli/skills-hub.test.ts](../tests/cli/skills-hub.test.ts) | Başlangıç komut ayrıştırıcısının Skills Hub komut biçimlerini katı biçimde doğruladığını sınar. |
| [tests/cli/slash-choices.test.ts](../tests/cli/slash-choices.test.ts) | Giriş ve çıkış komutlarında sağlayıcı adının tamamlanmasını ve tamamlanmış girdinin korunmasını sınar. |
| [tests/cli/slash-commands.test.ts](../tests/cli/slash-commands.test.ts) | Eğik çizgi komut yardımının yerel denetimleri listelemesi ve filtrelemesini sınar. |
| [tests/cli/slash-input.test.ts](../tests/cli/slash-input.test.ts) | Gerçek CLI girdisinde eğik çizgi seçiminin yerel kalmasını ve giriş için ayrı Enter gerekmesini sınar. |
| [tests/cli/terminal-dragon-frame.test.ts](../tests/cli/terminal-dragon-frame.test.ts) | Terminal boyutu değiştiğinde etkinlik ve yazma alanının yeniden yerleşmesini, kapanışta dinleyicinin kaldırılmasını sınar. |
| [tests/cli/voice-commands.test.ts](../tests/cli/voice-commands.test.ts) | Ses komutlarında yalnızca açık seçeneklerin işlenmesini ve alan dışı yolların reddini sınar. |

## `tests/core/` · 72 dosya

| Dosya | Görevi |
|---|---|
| [tests/core/agent.test.ts](../tests/core/agent.test.ts) | Ajan döngüsünün araçları çalıştırıp sonraki model turunda nihai yanıtı döndürmesini sınar. |
| [tests/core/artifacts.test.ts](../tests/core/artifacts.test.ts) | Yerel dosya eklerinde yalnızca sınırlı üstveri ve güvenli metin önizlemesi sunulduğunu denetler. |
| [tests/core/batch-queue.test.ts](../tests/core/batch-queue.test.ts) | Toplu kuyruğun bütçe ayırmasını ve sonuçları revizyon kontrollü kaydetmesini sınar. |
| [tests/core/batch-runner.test.ts](../tests/core/batch-runner.test.ts) | Toplu yürütücünün bütçeyi sırayla ve yalıtılmış salt okunur çalışmalarda kullanmasını sınar. |
| [tests/core/browser-config.test.ts](../tests/core/browser-config.test.ts) | Tarayıcı ayarlarında değişmez imaj ve izinli HTTPS kaynaklarının açıkça verilmesini sınar. |
| [tests/core/chat-presentation-contracts.test.ts](../tests/core/chat-presentation-contracts.test.ts) | İsteğe bağlı mesaj üstverisinin role uymasını ve eski mesajlara zaman uydurulmamasını sınar. |
| [tests/core/chat-presentation-session-compat.test.ts](../tests/core/chat-presentation-session-compat.test.ts) | Eski oturumları okuma, listeleme ve aramanın kayıtlarda değişiklik yapmadığını sınar. |
| [tests/core/config-model-id.test.ts](../tests/core/config-model-id.test.ts) | Eski ve sağlayıcıya özel yapılandırmalarda model kimliğinin aynen korunduğunu denetler. |
| [tests/core/credential-store.test.ts](../tests/core/credential-store.test.ts) | Yerel kimlik deposunun yalnızca sürümlü Dragons verisini kaydetmesini sınar. |
| [tests/core/cron-runner.test.ts](../tests/core/cron-runner.test.ts) | Zamanlanmış yürütümün yerleşik okuma araçlarıyla sınırlı kaldığını sınar. |
| [tests/core/cron-schedule.test.ts](../tests/core/cron-schedule.test.ts) | UTC cron zamanının referans anından kesin olarak sonra hesaplanmasını sınar. |
| [tests/core/cron-scheduler.test.ts](../tests/core/cron-scheduler.test.ts) | Yeniden başlatmada kayıtlı UTC zamanlamasının korunmasını ve geçmiş işlerin yinelenmemesini sınar. |
| [tests/core/cron-store.test.ts](../tests/core/cron-store.test.ts) | Cron deposunun süreç içi atomik değiştirme bitmeden okumaya başlamamasını sınar. |
| [tests/core/diagnostics.test.ts](../tests/core/diagnostics.test.ts) | Tanı kaydının kimliğinin sınırlı ve yalıtılmış kalmasını, tamamlanınca değişmemesini sınar. |
| [tests/core/document-extraction.test.ts](../tests/core/document-extraction.test.ts) | PDF’den sınırlı metnin OCR veya görsel yorumlayıcı açmadan çıkarılmasını sınar. |
| [tests/core/execution-config.test.ts](../tests/core/execution-config.test.ts) | Yürütme arka ucu ayarlarının açık, kimlik bilgisinden arındırılmış ve kopyalanmış olmasını sınar. |
| [tests/core/extension-contention.test.ts](../tests/core/extension-contention.test.ts) | Ayrı süreçlerin aynı Hub kurulumunu eşzamanlı değiştirememesini, iptalde kilidin bırakılmasını sınar. |
| [tests/core/extension-management-contracts.test.ts](../tests/core/extension-management-contracts.test.ts) | Hub sözleşmelerinde okuma ve sürümü onaylanmış değişiklik girdilerinin kopyalanmasını sınar. |
| [tests/core/extension-management.test.ts](../tests/core/extension-management.test.ts) | Eklenti envanteri ile seçili kaynak önizlemesinin salt okunur kaldığını denetler. |
| [tests/core/external-memory.test.ts](../tests/core/external-memory.test.ts) | Harici belleğe paylaşımda kayıt başına onay, saklama sınırı ve otomatik içe aktarma olmamasını sınar. |
| [tests/core/image-generation-tool.test.ts](../tests/core/image-generation-tool.test.ts) | CLI görsel üretim aracının yalnızca yapılandırılmış OpenAI API erişimiyle kaydedilmesini sınar. |
| [tests/core/image-generation.test.ts](../tests/core/image-generation.test.ts) | Görsel üretimi ve çalışma alanına teslimden önce WRITE onayı aranmasını sınar. |
| [tests/core/inline-context-url.test.ts](../tests/core/inline-context-url.test.ts) | Bağlam URL’lerinin izinli protokol ve herkese açık adres kurallarına göre doğrulanmasını sınar. |
| [tests/core/inline-context.test.ts](../tests/core/inline-context.test.ts) | Satır içi bağlam ayrıştırıcısının e-posta, düz yazı, kaçış verilmiş atıf ve kodu korumasını sınar. |
| [tests/core/kanban-worker-lane.test.ts](../tests/core/kanban-worker-lane.test.ts) | Kanban yürütücüsünün ayrı Local alt süreçleri başlatmasını ve model yanıtlarını kalıcılaştırmamasını sınar. |
| [tests/core/kanban-worker-process.test.ts](../tests/core/kanban-worker-process.test.ts) | Ayrı yerel model sürecinin tek salt okunur görevi üstlenip tamamlamasını sınar. |
| [tests/core/kanban-worker.test.ts](../tests/core/kanban-worker.test.ts) | Kanban işçisinin eşzamanlı görevi engellemesini ve raporu kaydetmemesini sınar. |
| [tests/core/kanban.test.ts](../tests/core/kanban.test.ts) | Ortak panonun profiller arası görev, bağımlılık, ilerleme ve atama kayıtlarını korumasını sınar. |
| [tests/core/lifecycle-hooks.test.ts](../tests/core/lifecycle-hooks.test.ts) | Yaşam döngüsü kancalarının araç ve argümanlarını doğrulamasını sınar. |
| [tests/core/lsp-approval.test.ts](../tests/core/lsp-approval.test.ts) | LSP onay kapsamının boyut ve izin listesi kurallarına uygun biçimde doğrulanmasını sınar. |
| [tests/core/lsp-chunking.test.mjs](../tests/core/lsp-chunking.test.mjs) | LSP çıktı bütçesinin taşıma parçası sayısına değil toplam bayta göre uygulanmasını sınar. |
| [tests/core/lsp-diagnostics.test.ts](../tests/core/lsp-diagnostics.test.ts) | LSP yapılandırmasının doğrulanıp kopyalanmasını ve açık seçim yoksa etkinleşmemesini sınar. |
| [tests/core/memory.test.ts](../tests/core/memory.test.ts) | Bellek ekleme/silme olaylarının sürümlü ve yalnızca eklenen JSON kaydında tutulmasını sınar. |
| [tests/core/mixture-of-agents.test.ts](../tests/core/mixture-of-agents.test.ts) | Çoklu ajanların salt okunur modellerle çalışmasını ve raporları seçim sırasında birleştirmesini sınar. |
| [tests/core/native-credential-absence.test.ts](../tests/core/native-credential-absence.test.ts) | Yerel kimlik depolarının eksik kayıtları ortak sonuç biçimine dönüştürmesini sınar. |
| [tests/core/partial-failure-ui.test.ts](../tests/core/partial-failure-ui.test.ts) | CLI’da başarılı dosya oluşturmanın, kısa model yanıtında bile doğru kontrol noktasıyla gösterilmesini sınar. |
| [tests/core/persistent-goals.test.ts](../tests/core/persistent-goals.test.ts) | Hedef kayıtlarında bilinmeyen alan, hassas içerik, olanaksız bütçe ve geçersiz durumun reddini sınar. |
| [tests/core/plan.test.ts](../tests/core/plan.test.ts) | Plan görevlerinin kararlı sırada kalmasını ve üst görev/durum geçişlerinin doğrulanmasını sınar. |
| [tests/core/plugin-catalog.test.ts](../tests/core/plugin-catalog.test.ts) | İncelenmiş eklentinin kurulmasını, yükseltilmesini, onayla çalıştırılmasını ve kaldırılmasını sınar. |
| [tests/core/plugin-management-contracts.test.ts](../tests/core/plugin-management-contracts.test.ts) | Eklenti sözleşmesinin yedi eylemde de gerekli onay ve revizyon verilerini doğrulamasını sınar. |
| [tests/core/plugin-management.test.ts](../tests/core/plugin-management.test.ts) | Eklenti envanteri okumanın eksik profili oluşturmamasını ve yönetimin eklenti fabrikasını çalıştırmamasını sınar. |
| [tests/core/plugins.test.ts](../tests/core/plugins.test.ts) | Eklenti keşfinin bozuk manifestleri atlamasını ve sembolik bağlantıları izlememesini sınar. |
| [tests/core/profile-composition-isolation.test.ts](../tests/core/profile-composition-isolation.test.ts) | CLI ve Desktop yeniden başlatmalarında profil modelleri, oturumları ve kimlik depolarının ayrılığını sınar. |
| [tests/core/profiles.test.ts](../tests/core/profiles.test.ts) | Varsayılan profilin eski yolları korumasını ve adlandırılmış profillerin yalıtılmasını sınar. |
| [tests/core/project-context.test.ts](../tests/core/project-context.test.ts) | Proje talimatlarının kökteki adaylar arasında öncelik sırasıyla seçilmesini sınar. |
| [tests/core/reasoning.test.ts](../tests/core/reasoning.test.ts) | Düşünme yeteneklerinin tam model kimliğiyle eşleşmesini ve desteklenmeyen düzeylerin reddini sınar. |
| [tests/core/runtime-security-regressions.test.ts](../tests/core/runtime-security-regressions.test.ts) | Arka plan işi hataya düştüğünde yürütme hakkı ve iş sahipliğinin bırakılmasını sınar. |
| [tests/core/session-identity.test.ts](../tests/core/session-identity.test.ts) | Kurala uymayan oturum kimliklerinin okuma, yazma, silme veya kilit öncesinde reddini sınar. |
| [tests/core/session-loop.test.ts](../tests/core/session-loop.test.ts) | Oturum döngüsünde sınırlandırılmamış ayarların reddini ve istemin durum çıktısında görünmemesini sınar. |
| [tests/core/session-search.test.ts](../tests/core/session-search.test.ts) | Dizinli arama ile sayfalı okumanın yalnızca kaydedilmiş oturum özetlerini sunmasını sınar. |
| [tests/core/session-snapshot-context.test.ts](../tests/core/session-snapshot-context.test.ts) | Anlık görüntüde ayırıcı karakterler, Unicode ve biçimlendirme boyutlarının doğru işlenmesini sınar. |
| [tests/core/session-snapshot-contracts.test.ts](../tests/core/session-snapshot-contracts.test.ts) | Anlık görüntü isteklerinin tam kaynak seçimi, host bilgisi ve açık onay gerektirmesini sınar. |
| [tests/core/session-snapshot-display-contracts.test.ts](../tests/core/session-snapshot-display-contracts.test.ts) | Anlık görüntü yokluğunun eksik alan, null ve kullanılamaz durumlardan ayrılmasını sınar. |
| [tests/core/session-snapshot-persistence.test.ts](../tests/core/session-snapshot-persistence.test.ts) | İsteğe bağlı geçmiş alanının eski kayıt baytlarını korumasını ve bozuk üstverinin reddini sınar. |
| [tests/core/session-snapshot-service.test.ts](../tests/core/session-snapshot-service.test.ts) | Önizlemenin salt okunur kalmasını ve dallandırmanın yalnızca bir yeni oturum yayımlamasını sınar. |
| [tests/core/session-title.test.ts](../tests/core/session-title.test.ts) | Konu başlıklarının Türkçe ve İngilizce örneklerde istemin ilk kelimelerinden bağımsız çıkarılmasını sınar. |
| [tests/core/skill-context-inclusion.test.ts](../tests/core/skill-context-inclusion.test.ts) | Beceri bağlamına katılımın ancak güncel ve tek kullanımlık sonuç kimliğiyle kaydedilmesini sınar. |
| [tests/core/skill-curator.test.ts](../tests/core/skill-curator.test.ts) | Beceri düzenleyicisinin yalnızca çözümlenmiş becerileri saymasını ve önerileri değişiklik yapmadan sunmasını sınar. |
| [tests/core/skill-hub.test.ts](../tests/core/skill-hub.test.ts) | Paketli beceri kataloğunda keşif, kurulum, güncelleme ve kaldırmayı sınar. |
| [tests/core/skill-learning-contracts.test.ts](../tests/core/skill-learning-contracts.test.ts) | Beceri öğrenme okuma yanıtlarında çalışma kanıtı, özel yol ve belge gövdesinin yer almamasını sınar. |
| [tests/core/skill-learning.test.ts](../tests/core/skill-learning.test.ts) | Hazırlık sırasında geçersizleşen öneri sürümünün üstveri yayımlanmadan reddini sınar. |
| [tests/core/skill-management.test.ts](../tests/core/skill-management.test.ts) | Beceri oluşturma, içerik özetiyle düzenleme, arşivleme ve silmenin arşiv kopyasını korumasını sınar. |
| [tests/core/skill-read-bounds.test.ts](../tests/core/skill-read-bounds.test.ts) | USER beceri belgelerinin keşif, okuma ve etkinleştirmede bayt sınırına uymasını sınar. |
| [tests/core/skills.test.ts](../tests/core/skills.test.ts) | Yalnızca geçerli Dragons SKILL.md dosyalarının keşfedilmesini sınar. |
| [tests/core/store-mutation-lock.test.ts](../tests/core/store-mutation-lock.test.ts) | Bellek yazıcılarının süreçler arasında dosya kilidini paylaşmasını ve okumanın değişiklik yapmamasını sınar. |
| [tests/core/subagents.test.ts](../tests/core/subagents.test.ts) | Alt ajan raporunun sınırlı kalmasını ve yeni model ile bağlam kopyaları kullanılmasını sınar. |
| [tests/core/tool-catalog.test.ts](../tests/core/tool-catalog.test.ts) | Büyük araç kataloğunda sınırlı arama ve seçilen aracın sonraki turda etkinleşmesini sınar. |
| [tests/core/tools.test.ts](../tests/core/tools.test.ts) | Okuma araçlarının dosya ve dizinleri çalışma alanına göre çözmesini sınar. |
| [tests/core/voice-microphone.test.ts](../tests/core/voice-microphone.test.ts) | Mikrofonun açık etkinleştirme istemesini ve sabit yerel kayıt komutunu kullanmasını sınar. |
| [tests/core/voice-mode.test.ts](../tests/core/voice-mode.test.ts) | Uyandırma sözcüğünün yalnızca ifadenin başında bağımsız sözcük olarak eşleşmesini sınar. |
| [tests/core/voice.test.ts](../tests/core/voice.test.ts) | Ses ve metin girdileriyle çıktılarının boyut sınırını ve servis sınırında kopyalanmasını sınar. |
| [tests/core/worktree.test.ts](../tests/core/worktree.test.ts) | Yalıtılmış Git çalışma kopyasının kaynak değişikliklerini korumasını ve yalnız kayıtlı kardeşe geçilmesini sınar. |

## `tests/desktop/` · 91 dosya

| Dosya | Görevi |
|---|---|
| [tests/desktop/app-launch-chat.test.mjs](../tests/desktop/app-launch-chat.test.mjs) | Sohbetten uygulama açmadan önce ön plan yetkisi ve yeni onay gerektiğini sınar. |
| [tests/desktop/app-launch.test.mjs](../tests/desktop/app-launch.test.mjs) | Uygulama seçicinin yalnız doğrudan kurulu paketleri kabul ettiğini ve ret sonrası uygulama açılmadığını sınar. |
| [tests/desktop/bot-metadata.test.ts](../tests/desktop/bot-metadata.test.ts) | Bot avatarlarının sınırlı yerel ikon listesinden seçilmesini sınar. |
| [tests/desktop/chrome-conversation-recovery.test.mjs](../tests/desktop/chrome-conversation-recovery.test.mjs) | Kurtarılan sohbet alıntısının kodlama sonrası boyutunu ve dışarıda bırakılan hassas bilgileri sınar. |
| [tests/desktop/chrome-read-chat.test.mjs](../tests/desktop/chrome-read-chat.test.mjs) | Seçili Google sekmesinde gezinmenin ayrı eylem onayı gerektirdiğini sınar. |
| [tests/desktop/chrome-session-menu.test.mjs](../tests/desktop/chrome-session-menu.test.mjs) | Chrome oturum menüsünde yalnız açık devam eyleminin izin vermesini, durdurmanın izni kaldırmasını sınar. |
| [tests/desktop/desktop-acceptance.test.mjs](../tests/desktop/desktop-acceptance.test.mjs) | Paketli Desktop kapanışının ilgili platformun üretim yaşam döngüsünden geçmesini sınar. |
| [tests/desktop/desktop-account-models.test.mjs](../tests/desktop/desktop-account-models.test.mjs) | Hesap modeli IPC sorgusunun gizli modelleri süzmesini ve kimlik kapsamı döndürmemesini sınar. |
| [tests/desktop/desktop-appearance.test.ts](../tests/desktop/desktop-appearance.test.ts) | Desteklenen piksel arka planı hareket modlarının kaydedilip okunmasını sınar. |
| [tests/desktop/desktop-assets.test.ts](../tests/desktop/desktop-assets.test.ts) | Desktop paketinin yalnız belirlenmiş UI çıktıları ve yalıtılmış gizli giriş penceresi varlıklarını içermesini sınar. |
| [tests/desktop/desktop-auth-browser.test.ts](../tests/desktop/desktop-auth-browser.test.ts) | Giriş sırasında yalnız sabit doğrulama sayfasının açılmasını ve başlatıcı hatasını sınar. |
| [tests/desktop/desktop-batch-recovery.test.ts](../tests/desktop/desktop-batch-recovery.test.ts) | Toplu yürütme rezervasyonunun kurtarılmasında aynı oturumun onayı ve durmuş iş sahibi aranmasını sınar. |
| [tests/desktop/desktop-batch.test.ts](../tests/desktop/desktop-batch.test.ts) | Desktop toplu çalıştırmasının tek kullanımlık RUN onayıyla sıralı salt okunur görevleri kaydetmesini sınar. |
| [tests/desktop/desktop-bots.test.ts](../tests/desktop/desktop-bots.test.ts) | Bot kaydının sağlayıcı çağırmadan kalıcılaşmasını ve ancak mevcut becerileri bağlamasını sınar. |
| [tests/desktop/desktop-bridge.test.ts](../tests/desktop/desktop-bridge.test.ts) | Masaüstü köprüsünün oturum oluşturma, olay akışı, tamamlanma ve kayıtlı bağlamdan devam etmeyi sağlamasını sınar. |
| [tests/desktop/desktop-chat-prefix.test.ts](../tests/desktop/desktop-chat-prefix.test.ts) | Kaydedilmiş sohbet turlarının host zamanlarını ve benzersiz kararlı kimliklerini korumasını sınar. |
| [tests/desktop/desktop-checkpoint-diff.test.ts](../tests/desktop/desktop-checkpoint-diff.test.ts) | Çok dosyalı kontrol noktasından seçili yolun yalnız WRITE onayıyla geri yüklenmesini sınar. |
| [tests/desktop/desktop-cron-service.test.ts](../tests/desktop/desktop-cron-service.test.ts) | Masaüstü cron hizmetinin etkin çalışma alanında vadesi gelen salt okunur işi yürütmesini ve tekrarlı kapanışı sınar. |
| [tests/desktop/desktop-development-launcher.test.mjs](../tests/desktop/desktop-development-launcher.test.mjs) | macOS geliştirme kimliğinin yalnız önbelleğe alınmış özel uygulama paketine uygulanmasını sınar. |
| [tests/desktop/desktop-extensions.test.ts](../tests/desktop/desktop-extensions.test.ts) | Skills Hub köprüsünde oturuma bağlantı, geçerli ileti biçimi ve meşgul durum denetimlerini sınar. |
| [tests/desktop/desktop-fallback-runtime.test.mjs](../tests/desktop/desktop-fallback-runtime.test.mjs) | Kaydedilmiş yedek model ayarının yeniden başlatılmış Desktop çalışma zamanına ulaşmasını sınar. |
| [tests/desktop/desktop-host-auth-cleanup.test.mjs](../tests/desktop/desktop-host-auth-cleanup.test.mjs) | Giriş sürerken masaüstü kapanırsa gecikmiş oturum açma işleminin iptal edilmesini sınar. |
| [tests/desktop/desktop-host-isolation.test.ts](../tests/desktop/desktop-host-isolation.test.ts) | Desktop hostunda yapılandırma yalıtımını, kalıcılığı ve eski varsayılanların korunmasını sınar. |
| [tests/desktop/desktop-kanban-lane-close.test.ts](../tests/desktop/desktop-kanban-lane-close.test.ts) | Desktop kapanışının Kanban alt sürecini durdurmasını ve sıradaki görevi başlatmamasını sınar. |
| [tests/desktop/desktop-kanban-worker-start.test.ts](../tests/desktop/desktop-kanban-worker-start.test.ts) | Desktop üzerinden bağlı profil için tek bir Local Kanban işçisi başlatılmasını sınar. |
| [tests/desktop/desktop-kanban.test.ts](../tests/desktop/desktop-kanban.test.ts) | Farklı profillerde aynı Kanban panosunun okunmasını ve yazmaların bağlı profile ait kalmasını sınar. |
| [tests/desktop/desktop-knowledge.test.ts](../tests/desktop/desktop-knowledge.test.ts) | Bellek/beceri okumalarının eksik depoları oluşturmamasını ve kayıt uydurmamasını sınar. |
| [tests/desktop/desktop-linux-acceptance.test.mjs](../tests/desktop/desktop-linux-acceptance.test.mjs) | Linux paketinde sisteme eklenmemesi gereken bütünleşme kayıtlarının bulunmadığının denetlenmesini sınar. |
| [tests/desktop/desktop-mac-pairing-package.test.mjs](../tests/desktop/desktop-mac-pairing-package.test.mjs) | macOS dağıtım paketinin sınırlı eşleme yardımcısını içermesini ve sayfa okuyucu içermemesini sınar. |
| [tests/desktop/desktop-main-lifecycle.test.ts](../tests/desktop/desktop-main-lifecycle.test.ts) | Uygulama seçicinin yalnızca yerel macOS arm64 çalışma alanında sunulmasını sınar. |
| [tests/desktop/desktop-management-bridge.test.ts](../tests/desktop/desktop-management-bridge.test.ts) | Yönetim IPC komutlarının gerçek çalışma zamanına ulaşmasını ve eski oturumdan gelen isteklerin reddini sınar. |
| [tests/desktop/desktop-mixture.test.ts](../tests/desktop/desktop-mixture.test.ts) | Birden fazla modelle çalıştırma için açık oturum ve tek kullanımlık SHARE onayını sınar. |
| [tests/desktop/desktop-nsis-cleanup.test.ps1](../tests/desktop/desktop-nsis-cleanup.test.ps1) | Windows NSIS temizliğinde yalnız bilinen dosyaların kaldırılmasını, beklenmeyen içerik veya okuma hatasında dosyaların korunmasını sınar. |
| [tests/desktop/desktop-package.test.mjs](../tests/desktop/desktop-package.test.mjs) | Desktop paket arşivinin yalnızca izinli çalışma zamanı ve paket bileşenlerini içermesini sınar. |
| [tests/desktop/desktop-persistent-goals.test.ts](../tests/desktop/desktop-persistent-goals.test.ts) | Desktop hedeflerinin oturuma bağlı kalmasını, saklanmasını ve model turunun açık kullanıcı onayıyla tamamlanmasını sınar. |
| [tests/desktop/desktop-picker-acceptance.test.mjs](../tests/desktop/desktop-picker-acceptance.test.mjs) | Uygulama seçicinin seçilen çalışma alanı ile süreç bağını doğrulamasını sınar. |
| [tests/desktop/desktop-provider-connections.test.mjs](../tests/desktop/desktop-provider-connections.test.mjs) | Sağlayıcı bağlantısı komutlarının doğrulanmasını, sonuçların temizlenmesini ve kapanınca yetkinin kaldırılmasını sınar. |
| [tests/desktop/desktop-renderer.test.ts](../tests/desktop/desktop-renderer.test.ts) | Renderer’ın geçmiş kanıtlarını yeni onay veya çalışma alanı okuması oluşturmadan sunmasını sınar. |
| [tests/desktop/desktop-schedule-history.test.ts](../tests/desktop/desktop-schedule-history.test.ts) | Zamanlayıcı geçmişinin gerçek salt okunur çalışmalardan üretilip son on kayıtla sınırlanmasını sınar. |
| [tests/desktop/desktop-secret-layout.test.mjs](../tests/desktop/desktop-secret-layout.test.mjs) | Gizli giriş diyaloğunun küçük pencereye sığmasını ve boş iptalin bekleyen işlemi bitirmesini sınar. |
| [tests/desktop/desktop-secret-prompt.test.mjs](../tests/desktop/desktop-secret-prompt.test.mjs) | Gizli giriş penceresinde gönderenin doğrulanmasını, tek kullanım sonunda kapanışı ve anahtarın IPC ile geri dönmemesini sınar. |
| [tests/desktop/desktop-session-loop.test.ts](../tests/desktop/desktop-session-loop.test.ts) | Masaüstü komutunun sınırlı salt okunur oturum döngüsü başlatmasını ve istemi durumdan gizlemesini sınar. |
| [tests/desktop/desktop-session-management.test.ts](../tests/desktop/desktop-session-management.test.ts) | Oturum görünümlerinin çıktı sınırı, etiketlerin kalıcılığı ve kaynağı değiştirmeden dallanmasını sınar. |
| [tests/desktop/desktop-session-organization.test.mjs](../tests/desktop/desktop-session-organization.test.mjs) | Sohbetlerin proje düzeninin yeniden açılışta korunmasını ve yürütme kapsamının değişmemesini sınar. |
| [tests/desktop/desktop-session-snapshot.test.ts](../tests/desktop/desktop-session-snapshot.test.ts) | Anlık görüntü rotasının doğru aktif oturumu aramasını ve kilitli başka kaynağı değiştirmeden dallandırmasını sınar. |
| [tests/desktop/desktop-settings.test.mjs](../tests/desktop/desktop-settings.test.mjs) | Görünüm ayarlarının profil bazında kalmasını, yeniden açılışta korunmasını ve bozuk yazmanın reddini sınar. |
| [tests/desktop/desktop-shutdown.test.ts](../tests/desktop/desktop-shutdown.test.ts) | Kapanış sırasında IPC kaldırılmadan önce olay sorgulayan renderer’ın kapatılmasını sınar. |
| [tests/desktop/desktop-skills-learning.test.mjs](../tests/desktop/desktop-skills-learning.test.mjs) | Beceri öğrenme komutlarında etkin oturum kanıtı ve işlem sürerken eskiyen isteklerin iptalini sınar. |
| [tests/desktop/desktop-slash.test.ts](../tests/desktop/desktop-slash.test.ts) | Giriş yanıtı ayrıştırılırken pencere kapanırsa kimlik kaydının yapılmamasını sınar. |
| [tests/desktop/desktop-snapshot-display.test.ts](../tests/desktop/desktop-snapshot-display.test.ts) | Boş bir anlık görüntünün kaynağı yeniden okumadan saklanmış geçmişini gösterebilmesini sınar. |
| [tests/desktop/desktop-statistics.test.mjs](../tests/desktop/desktop-statistics.test.mjs) | Yeni profilde geçmiş uydurulmamasını ve istatistikler için yalnızca tanımlı okuma komutlarının kabulünü sınar. |
| [tests/desktop/desktop-stored-secrets.test.ts](../tests/desktop/desktop-stored-secrets.test.ts) | Botun kalıcı metin alanlarının hiçbirinde kimlik bilgisi biçimlerinin kaydedilmemesini sınar. |
| [tests/desktop/desktop-subagent-runtime.test.mjs](../tests/desktop/desktop-subagent-runtime.test.mjs) | Masaüstü alt ajan ayarlarının yeniden başlatılan çalışma zamanına uygulanmasını sınar. |
| [tests/desktop/desktop-subagent-settings.test.mjs](../tests/desktop/desktop-subagent-settings.test.mjs) | Alt ajan ayarlarının kalıcılığını ve ana varsayılanları değiştirmeden miras almaya dönüşü sınar. |
| [tests/desktop/desktop-update-appimage.test.ts](../tests/desktop/desktop-update-appimage.test.ts) | AppImage adayının etkinleştirilmesi reddedilirse adayın ve günlük kaydının korunmasını sınar. |
| [tests/desktop/desktop-update-cleanup.test.ts](../tests/desktop/desktop-update-cleanup.test.ts) | Güncelleyici temizliği sorununda diğer masaüstü bileşenlerinin kapanmaya devam etmesini sınar. |
| [tests/desktop/desktop-update-controller.test.ts](../tests/desktop/desktop-update-controller.test.ts) | Üretim güncelleyicisinin devre dışı durum bildirmesini ve kurulum yapmamasını sınar. |
| [tests/desktop/desktop-update-health-worker.test.ts](../tests/desktop/desktop-update-health-worker.test.ts) | Güncelleme sağlık işçisinin geçici profilde yalnızca açıkça istenen yoklamayı başlatmasını sınar. |
| [tests/desktop/desktop-update-health.test.ts](../tests/desktop/desktop-update-health.test.ts) | Sağlık yoklamasının rastlantısal bir komut satırı argümanıyla etkinleşmemesini sınar. |
| [tests/desktop/desktop-update-macos-decode.test.ts](../tests/desktop/desktop-update-macos-decode.test.ts) | ZIP32 düz ve sıkıştırılmış girdilerinden dosya baytları ile kiplerin doğru çıkarılmasını sınar. |
| [tests/desktop/desktop-update-macos-lifecycle.test.ts](../tests/desktop/desktop-update-macos-lifecycle.test.ts) | macOS güncelleme koordinatörünün üretimde açıkça desteklenmeyen durum vermesini sınar. |
| [tests/desktop/desktop-update-macos-preflight.test.ts](../tests/desktop/desktop-update-macos-preflight.test.ts) | macOS güncelleme ön kontrolünün imza ve sistem üstverisi uyumsuzluklarında durmasını sınar. |
| [tests/desktop/desktop-update-macos.test.ts](../tests/desktop/desktop-update-macos.test.ts) | Yerel ZIP ve plist içinden framework bağlantılarının ve çalıştırma izinlerinin korunmasını sınar. |
| [tests/desktop/desktop-update-main.test.ts](../tests/desktop/desktop-update-main.test.ts) | Güncelleme IPC’sinin çerçeveyi doğrulamasını ve yeniden yükleme, çökme veya kapanışta sahipliği kaldırmasını sınar. |
| [tests/desktop/desktop-update-prepare.test.ts](../tests/desktop/desktop-update-prepare.test.ts) | Güncelleme adayının hazırlanmasında gerçek denetleyicinin sonuç ve durum geçişlerini sınar. |
| [tests/desktop/desktop-update-transaction.test.ts](../tests/desktop/desktop-update-transaction.test.ts) | Tekrar güncellemede sağlık onayı gelene dek iki geri alma neslinin korunmasını sınar. |
| [tests/desktop/desktop-update-transport.test.ts](../tests/desktop/desktop-update-transport.test.ts) | HTTPS güncellemesinde bildirim doğrulandıktan sonra aynı kaynaktaki paketin özel alana alınmasını sınar. |
| [tests/desktop/desktop-update.test.ts](../tests/desktop/desktop-update.test.ts) | Güncelleme bildiriminin sabit Ed25519 imzasıyla doğrulanmasını ve değiştirilememesini sınar. |
| [tests/desktop/desktop-voice-bridge.test.ts](../tests/desktop/desktop-voice-bridge.test.ts) | Dikte IPC’sinin yalnız tanımlı kullanıcı eylemleriyle sınırlı kalmasını sınar. |
| [tests/desktop/desktop-voice-host.test.ts](../tests/desktop/desktop-voice-host.test.ts) | Güvenilen masaüstü hostunun yapılandırılmış veya yapılandırılmamış ses servisini yalıtılmış profilde kapatmasını sınar. |
| [tests/desktop/desktop-voice.test.ts](../tests/desktop/desktop-voice.test.ts) | Dikte hizmeti kurulurken ve durum sorgulanırken kayıt başlamamasını, dökümün geçici taslak olmasını sınar. |
| [tests/desktop/desktop-window-chrome.test.mjs](../tests/desktop/desktop-window-chrome.test.mjs) | Başlangıç penceresinin ekranın kullanılabilir çalışma alanı sınırında kalmasını sınar. |
| [tests/desktop/desktop-workspace.test.ts](../tests/desktop/desktop-workspace.test.ts) | Olağan Desktop açılışının yalıtılmış uygulama çalışma alanını oluşturup yeniden kullanmasını sınar. |
| [tests/desktop/git-review.test.ts](../tests/desktop/git-review.test.ts) | Masaüstündeki Git dal listesinin yalnız yerel dalları tam adıyla ve etkin dal işaretiyle sunmasını sınar. |
| [tests/desktop/mac-automation-package.test.mjs](../tests/desktop/mac-automation-package.test.mjs) | Ortak Electron kimliklerinin Apple olayları için ek yetkiler bildirememesini sınar. |
| [tests/desktop/mac-chrome-driver.test.mjs](../tests/desktop/mac-chrome-driver.test.mjs) | Chrome sürücüsünün yalnız izinli normal sekmeleri listelemesini ve özel pencere başlıklarına erişmemesini sınar. |
| [tests/desktop/mac-tab-chat.test.mjs](../tests/desktop/mac-tab-chat.test.mjs) | macOS sekme geçişi tanılarının URL veya ham hata yerine sabit nedenleri bildirmesini sınar. |
| [tests/desktop/mac-tab-control.test.mjs](../tests/desktop/mac-tab-control.test.mjs) | Tek kullanımlık doğrulanmış soketin bir istek taşımasını ve bölünmüş yanıtı birleştirmesini sınar. |
| [tests/desktop/native-tab-agent.test.mjs](../tests/desktop/native-tab-agent.test.mjs) | Üretim AppleScript’inin yapay alıcıya yalnızca bir doğrulanmış sekme değiştirme olayı göndermesini sınar. |
| [tests/desktop/native-tab-stage.test.mjs](../tests/desktop/native-tab-stage.test.mjs) | Yerel sekme yardımcıları yerleştirilmeden önce GUI ve yol sınırlarının doğrulanmasını sınar. |
| [tests/desktop/owned-computer-driver.test.ts](../tests/desktop/owned-computer-driver.test.ts) | Uygulamaya ait bilgisayar sürücüsünün ekran pikseli almadan düğme üstverisini sunmasını sınar. |
| [tests/desktop/packaged-api-key-fixture.test.mjs](../tests/desktop/packaged-api-key-fixture.test.mjs) | Paketli sürecin kendi yerel test kimlik kaydını oluşturma, okuma ve kaldırmasını sınar. |
| [tests/desktop/packaged-chatgpt-diagnostics.test.mjs](../tests/desktop/packaged-chatgpt-diagnostics.test.mjs) | Paketli uygulamanın hesap ön kontrolünde yalnızca temizlenmiş gözlemleri dışa aktarmasını sınar. |
| [tests/desktop/packaged-chatgpt-task-diagnostics.test.mjs](../tests/desktop/packaged-chatgpt-task-diagnostics.test.mjs) | Yapay taşımayla gerçek derlenmiş kod üzerinden görev aşamalarının gözlenmesini sınar. |
| [tests/desktop/packaged-keychain-context.test.mjs](../tests/desktop/packaged-keychain-context.test.mjs) | Anahtar Zinciri kabul denemesinde işletim sisteminin HOME değerinin korunmasını ve alt süreç ortamının sınırlanmasını sınar. |
| [tests/desktop/plugin-lifecycle-races.test.ts](../tests/desktop/plugin-lifecycle-races.test.ts) | Eklenti kaydından önce Desktop kapanırsa değişikliğin iptalini ve bekleyen işlerin bitmesini sınar. |
| [tests/desktop/plugin-ui.test.ts](../tests/desktop/plugin-ui.test.ts) | Eklenti UI sözleşmesinin metni sınırlamasını, yalnız tanımlı konum, tema ve düzenleri kabul etmesini sınar. |
| [tests/desktop/statistics-queue.test.mjs](../tests/desktop/statistics-queue.test.mjs) | Proje istatistiği okuması başarısızken etkin I/O bitmeden beşinci okumaya geçilmemesini sınar. |
| [tests/desktop/statistics-sample.test.mjs](../tests/desktop/statistics-sample.test.mjs) | Doksan günlük örnek istatistiklerin yalnız açıkça hazırlanmış demo profilinde sunulmasını sınar. |
| [tests/desktop/workspace-browser.test.ts](../tests/desktop/workspace-browser.test.ts) | Çalışma alanı gezgininin güvenli ve sınırlı liste döndürmesini, önizlemede mutlak yolu göstermemesini sınar. |
| [tests/desktop/worktree-bridge.test.ts](../tests/desktop/worktree-bridge.test.ts) | Masaüstü worktree komutunun yalnız boşta yürütülmesini ve çalışma zamanını yeniden bağlamamasını sınar. |

## `tests/fixtures/` · 25 dosya

| Dosya | Görevi |
|---|---|
| [tests/fixtures/browser-parent-probe.c](../tests/fixtures/browser-parent-probe.c) | Tarayıcının yerel mesajlaşma yardımcısını başlatabildiğini doğrulayan küçük C programıdır. |
| [tests/fixtures/browser-parent-probe.html](../tests/fixtures/browser-parent-probe.html) | Yardımcıyı denemek için düğme ve sonuç metni sağlayan örnek uzantı sayfasıdır. |
| [tests/fixtures/browser-parent-probe.mjs](../tests/fixtures/browser-parent-probe.mjs) | Örnek sayfadaki düğmeyi yerel mesajlaşma yoklamasına bağlar ve sonucu gösterir. |
| [tests/fixtures/chrome-authority-archive.m](../tests/fixtures/chrome-authority-archive.m) | Gerçek Electron açmadan örnek uygulama arşivinin paket güvenlik ayarlarını ve Info.plist koşullarını denetler. |
| [tests/fixtures/chrome-authority-gui.c](../tests/fixtures/chrome-authority-gui.c) | Paketli GUI işlemini temsil eder. Süreç kimliği ve yerel bağlantı sınırlarının testinde kullanılır. |
| [tests/fixtures/chrome-authority-local-probe.m](../tests/fixtures/chrome-authority-local-probe.m) | Yerel yardımcının konumundan türetilen sabit hedefin doğrulanmasını denemek için Objective-C programıdır. |
| [tests/fixtures/chrome-switch-event.m](../tests/fixtures/chrome-switch-event.m) | Sekme değiştirme olayını yalnız kendi test süreci içinde alan Objective-C alıcısıdır. |
| [tests/fixtures/cli-model-picker-pty.mjs](../tests/fixtures/cli-model-picker-pty.mjs) | Etkileşimli terminal model seçicisini yalıtılmış profil ve yapay sağlayıcı listesiyle başlatır. |
| [tests/fixtures/desktop-approval-window.mjs](../tests/fixtures/desktop-approval-window.mjs) | Onay jestlerini üretim hostu veya araç yetkisi olmayan gerçek Electron renderer penceresinde denemeye yarar. |
| [tests/fixtures/desktop-home-app.mjs](../tests/fixtures/desktop-home-app.mjs) | Projesiz uygulama açılışını gerçek Desktop başlangıç bileşimiyle sınayan Electron girişidir. |
| [tests/fixtures/desktop-plugin-boundary-app.mjs](../tests/fixtures/desktop-plugin-boundary-app.mjs) | Eklenti yaşam döngüsü sınırlarını Electron’da denemek için hazırlanmış, üretime paketlenmeyen yardımcı uygulamadır. |
| [tests/fixtures/desktop-react-app.mjs](../tests/fixtures/desktop-react-app.mjs) | Geçici dizin ve yapay sağlayıcılarla React arayüzünü bir Electron penceresinde açar. |
| [tests/fixtures/desktop-real-host-app.mjs](../tests/fixtures/desktop-real-host-app.mjs) | Uçtan uca testler için gerçek Desktop hostu ve IPC’yi denetimli model taşımasıyla birleştirir. |
| [tests/fixtures/external-memory-provider.ts](../tests/fixtures/external-memory-provider.ts) | Harici bellek davranışını ağsız ve kapsamları birbirinden yalıtarak sınayan yapay sağlayıcıdır. |
| [tests/fixtures/lsp-server.mjs](../tests/fixtures/lsp-server.mjs) | Deterministik tanı ve hata davranışı sunan yerel JSON-RPC/LSP test sunucusudur. |
| [tests/fixtures/mcp-mock-server.ts](../tests/fixtures/mcp-mock-server.ts) | Araç keşfi ve çağrı senaryolarına önceden belirlenmiş yanıtlar veren yapay stdio MCP sunucusudur. |
| [tests/fixtures/mcp-official-sdk-server.ts](../tests/fixtures/mcp-official-sdk-server.ts) | Resmî TypeScript MCP SDK’sıyla iç içe araç şeması ve çağrı gözlemi sunan yerel test sunucusudur. |
| [tests/fixtures/owned-computer-hidden.mjs](../tests/fixtures/owned-computer-hidden.mjs) | Uygulamanın sahip olduğu gizli pencerede bilgisayar aracını denemek için Electron test sürecini kurar. |
| [tests/fixtures/plugin-management.ts](../tests/fixtures/plugin-management.ts) | Eklentileri listeleme, revizyona bağlı onay, etkinleştirme ve örnek sağlayıcı çağrıları için ortak test yardımcılarıdır. |
| [tests/fixtures/selected-text-editor.mjs](../tests/fixtures/selected-text-editor.mjs) | VS Code editörü ve dosya seçicisini yapay nesnelerle temsil ederek gerçek seçili metin dışa aktarma komutunu çalıştırır. |
| [tests/fixtures/single-tool-events.ts](../tests/fixtures/single-tool-events.ts) | Tek araç çağrısına ait olayların doğru ortak kimlikle eşleşmesini ve beklenen sırayla karşılaştırılmasını sağlar. |
| [tests/fixtures/skill-learning-owner-worker.ts](../tests/fixtures/skill-learning-owner-worker.ts) | Oturumu ayrı süreçten edinme, değiştirme, dosyasını değiştirme ve silme senaryolarında kullanılan işçidir. |
| [tests/fixtures/skill-learning-retry-worker.ts](../tests/fixtures/skill-learning-retry-worker.ts) | Belirlenen geçici profil ve saatte bir oturumun beceri öğrenme kaydını ayrı işlemden yeniden dener. |
| [tests/fixtures/skill-learning-worker.ts](../tests/fixtures/skill-learning-worker.ts) | Ayrı süreçte bir becerinin kullanımını kaydeder veya revizyonu doğrulanmış öğrenme komutunu yürütür. |
| [tests/fixtures/tui-pty-fixture.mjs](../tests/fixtures/tui-pty-fixture.mjs) | Gerçek PTY etkileşimini deterministik yerel model ve araç örnekleriyle başlatır. |

## `tests/frontend/` · 46 dosya

| Dosya | Görevi |
|---|---|
| [tests/frontend/account-models.test.tsx](../tests/frontend/account-models.test.tsx) | Hesap denetimlerinin açık yerel komut kullanmasını ve hesap değişince model üstverisini temizlemesini sınar. |
| [tests/frontend/ai-elements.test.tsx](../tests/frontend/ai-elements.test.tsx) | İlk kullanım önerisinin yalnız boş taslağı doldurup odağı geri vermesini sınar. |
| [tests/frontend/appearance-regressions.test.tsx](../tests/frontend/appearance-regressions.test.tsx) | Başlangıç ve yüklenmiş Dragon teması düğmelerinin okunabilirliğini sınar. |
| [tests/frontend/appearance.test.tsx](../tests/frontend/appearance.test.tsx) | Altı görünüm sayfasında aramanın işlemesini ve gezinmenin ayar yazmamasını sınar. |
| [tests/frontend/bots-management.test.tsx](../tests/frontend/bots-management.test.tsx) | Bot beceri referanslarının yazarken kırpılmamasını veya sessizce düzeltilmemesini sınar. |
| [tests/frontend/bots.test.tsx](../tests/frontend/bots.test.tsx) | Bot sihirbazının üç doğrulanmış adımını ve kaydedilen kimliğin yeniden açılmasını sınar. |
| [tests/frontend/chat-activity.test.tsx](../tests/frontend/chat-activity.test.tsx) | İşlem geçmişinde klasör veya dosyayı kapatarak diğer dosya satırlarını gizlememeyi sınar. |
| [tests/frontend/composer-attachments.test.tsx](../tests/frontend/composer-attachments.test.tsx) | Sınırlı çalışma alanı listesinde bir dosyayı gezip ileti ekine seçmeyi sınar. |
| [tests/frontend/composer-context.test.tsx](../tests/frontend/composer-context.test.tsx) | Bağlam seçilmediğinde mesaj yazma alanında yinelenen boş etiket çıkmamasını sınar. |
| [tests/frontend/conversation.test.tsx](../tests/frontend/conversation.test.tsx) | Sohbet gönderme, iptal ve tek kapsamlı onay eylemlerinin bağlı renderer denetimlerini kullanmasını sınar. |
| [tests/frontend/desktop-entry.test.tsx](../tests/frontend/desktop-entry.test.tsx) | Projesiz ana ekranın yalnız başlangıç sorgusu yapmasını ve kendiliğinden klasör seçici açmamasını sınar. |
| [tests/frontend/fallback-settings.test.tsx](../tests/frontend/fallback-settings.test.tsx) | Bozuk yedek model kaydının örtük onay veya güvensiz hedef üretmeden reddini sınar. |
| [tests/frontend/feedback.test.tsx](../tests/frontend/feedback.test.tsx) | Beceri seçilince bağlamın yenilenmesini, kopuk bağlantıda yükleniyor yerine doğru durumun gösterilmesini sınar. |
| [tests/frontend/imported-history-routing.test.tsx](../tests/frontend/imported-history-routing.test.tsx) | Başka rotaya geçince içe aktarılan özel geçmişin gizli DOM’dan çıkarılmasını ve dönüşte yeniden okunmasını sınar. |
| [tests/frontend/imported-history.test.tsx](../tests/frontend/imported-history.test.tsx) | İçe aktarılmış geçmişin yokluğu doğrulanınca sohbette yalnız kayıtlı planın görünmesini sınar. |
| [tests/frontend/inspector-panels.test.tsx](../tests/frontend/inspector-panels.test.tsx) | Dosya inceleyicisinin yalnız mevcut listeyi süzmesini ve süzme işleminin host eylemi başlatmamasını sınar. |
| [tests/frontend/knowledge-management.test.tsx](../tests/frontend/knowledge-management.test.tsx) | Bellek aramasının kısa önizlemeyle sınırlı kalmadan kayıt gövdesinde eşleşmesini sınar. |
| [tests/frontend/knowledge.test.tsx](../tests/frontend/knowledge.test.tsx) | Bilgi kartlarının gerçek kapsamına göre gruplanmasını ve uydurma tarih/kategori sunulmamasını sınar. |
| [tests/frontend/layout-editor.test.tsx](../tests/frontend/layout-editor.test.tsx) | Düzen penceresinin mevcut paneli değiştirmeden ortada açılmasını ve Done ile kapanmasını sınar. |
| [tests/frontend/layout-workspace.test.tsx](../tests/frontend/layout-workspace.test.tsx) | Düzen şablonlarının yazma alanı, onaylar ve mevcut paneller kaldırılmadan uygulanmasını sınar. |
| [tests/frontend/library.test.tsx](../tests/frontend/library.test.tsx) | Boş kütüphanenin yapay kayıt göstermemesini ve gezinti eylemini doğru görünüme yönlendirmesini sınar. |
| [tests/frontend/message-footer.test.tsx](../tests/frontend/message-footer.test.tsx) | Akış halindeki mesaja zaman veya dallanma noktası uydurulmamasını sınar. |
| [tests/frontend/message-metadata.test.tsx](../tests/frontend/message-metadata.test.tsx) | Doğrulanmış önizleme sayılarının yalnız ilgili kayıtla kalmasını ve kayıt değişince temizlenmesini sınar. |
| [tests/frontend/navigation.test.tsx](../tests/frontend/navigation.test.tsx) | Gezinme ikonlarının 18 px olmasını ve gereksiz ana ekran başlığının gösterilmemesini sınar. |
| [tests/frontend/operation-presentation.test.tsx](../tests/frontend/operation-presentation.test.tsx) | Geçmiş işlem kanıtının doğru çalışma ve yaşam döngüsündeki gözlenen satıra yalnız bir kez bağlanmasını sınar. |
| [tests/frontend/pixel-background.test.tsx](../tests/frontend/pixel-background.test.tsx) | Canvas’ın sınırlı kare ve temalı siluet çizmesini, React güncellemesi ve odak hedefi oluşturmamasını sınar. |
| [tests/frontend/plugins.test.tsx](../tests/frontend/plugins.test.tsx) | Araçlar menüsünden eklenti ekranına geçişi ve kurulumun kendiliğinden etkinleştirmemesini sınar. |
| [tests/frontend/preferences.test.tsx](../tests/frontend/preferences.test.tsx) | Kenar çubuğu genişliğini sıfırlamanın kayıtlı tercihleri ezmemesini sınar. |
| [tests/frontend/presentation.test.tsx](../tests/frontend/presentation.test.tsx) | Sıralı araç olaylarında yalnız bildirilen kullanımın ve bilinen alanların görünüm durumuna yansımasını sınar. |
| [tests/frontend/provider-settings.test.tsx](../tests/frontend/provider-settings.test.tsx) | Bağlantı üstverisi kullanılamasa da ChatGPT hesabına erişim seçeneğinin gösterilmesini sınar. |
| [tests/frontend/right-sidebar.test.tsx](../tests/frontend/right-sidebar.test.tsx) | Sağ panelin kapalı başlamasını ve taslağı bozmadan son sekmeyi yeniden açmasını sınar. |
| [tests/frontend/schedules.test.tsx](../tests/frontend/schedules.test.tsx) | Zamanlanmış görev silinmeden önce onay alınmasını ve listenin hosttan yenilenmesini sınar. |
| [tests/frontend/selected-text-import.test.tsx](../tests/frontend/selected-text-import.test.tsx) | VS Code seçiminin birebir önizlenmesini ve ancak ikinci tıklamayla taslağa eklenmesini sınar. |
| [tests/frontend/session-context-menu.test.tsx](../tests/frontend/session-context-menu.test.tsx) | Oturum bağlam menüsünün istek üzerine açılmasını ve seçilen eylemi ilgili denetime iletmesini sınar. |
| [tests/frontend/settings.test.tsx](../tests/frontend/settings.test.tsx) | Ana model ayarının doğru kapsam ve kategori gruplarıyla açılmasını sınar. |
| [tests/frontend/shell.test.tsx](../tests/frontend/shell.test.tsx) | Dallandırma ve üstveri seçeneklerinin yalnız tıklanan oturumun menüsünde sunulmasını sınar. |
| [tests/frontend/sidebar-selected-removal.test.tsx](../tests/frontend/sidebar-selected-removal.test.tsx) | Silme onayı öncesi tam oturum kimliği ve başlığın, sonrasında gerçekten kaldırılan kaydın gösterilmesini sınar. |
| [tests/frontend/sidebar-sessions.test.tsx](../tests/frontend/sidebar-sessions.test.tsx) | Oturum satırlarının temiz çizilmesini ve sabitlemenin yalnız açık seçimde kalıcılaşmasını sınar. |
| [tests/frontend/skills-hub.test.tsx](../tests/frontend/skills-hub.test.tsx) | Beceri ekranında kurulu belgeler ile Hub sekmesine geçişin yazma akışını korumasını sınar. |
| [tests/frontend/skills-learning.test.tsx](../tests/frontend/skills-learning.test.tsx) | Öğrenmenin salt okunur açılmasını, kayıt için onay ve kapatmada önceki kanıtın korunmasını sınar. |
| [tests/frontend/snapshot-fork-bridge.test.tsx](../tests/frontend/snapshot-fork-bridge.test.tsx) | Gerçek UI ve köprüyle yeni anlık görüntünün kilitli kaynağı veya modeli değiştirmeden oluşturulmasını sınar. |
| [tests/frontend/snapshot-fork.test.tsx](../tests/frontend/snapshot-fork.test.tsx) | Anlık görüntüde önizleme, yeni onay ve oluşturulmuş oturumu açma eylemlerinin ayrılığını sınar. |
| [tests/frontend/statistics.test.tsx](../tests/frontend/statistics.test.tsx) | İstatistiklerin altı kart ve on panel sunmasını, profil değişince örnek verilerin kaldırılmasını sınar. |
| [tests/frontend/subagent-settings.test.tsx](../tests/frontend/subagent-settings.test.tsx) | Alt ajan için ayrı model seçiminin onaylı taslak olarak saklanmasını ve oturum varsayılanlarına dokunulmamasını sınar. |
| [tests/frontend/tools-gallery.test.tsx](../tests/frontend/tools-gallery.test.tsx) | Araç galerisinde mevcut masaüstü hedeflerinin gösterilmesini sınar. |
| [tests/frontend/voice.test.tsx](../tests/frontend/voice.test.tsx) | Ses yapılandırması yokken dikte bileşeninin kayıt başlatmamasını ve kimlik bilgisi istememesini sınar. |

## `tests/frontend/e2e/` · 20 dosya

| Dosya | Görevi |
|---|---|
| [tests/frontend/e2e/appearance.spec.ts](../tests/frontend/e2e/appearance.spec.ts) | Gerçek pencerede yazı yönü, açık tema karşıtlığı ve ölçeklenmiş kenar çubuğunu sürüklemeyi sınar. |
| [tests/frontend/e2e/approval-intent.spec.ts](../tests/frontend/e2e/approval-intent.spec.ts) | Bir onay tıklamasının gizli Electron penceresinde sıradaki isteğe aktarılmamasını sınar. |
| [tests/frontend/e2e/chat-reference.spec.ts](../tests/frontend/e2e/chat-reference.spec.ts) | Üç pencere genişliğinde altı sohbet örneğinin geometrisini, klavye işlemlerini ve geçmiş yamayı sınar. |
| [tests/frontend/e2e/desktop.spec.ts](../tests/frontend/e2e/desktop.spec.ts) | Boş sohbetin marka görselinin farklı boyutlarda ortalı ve net görünmesini sınar. |
| [tests/frontend/e2e/extension-boundaries.spec.ts](../tests/frontend/e2e/extension-boundaries.spec.ts) | Beceri kataloğu metni ve klavye odağının desteklenen açık/koyu paletlerdeki kontrastını ölçer. |
| [tests/frontend/e2e/extension-management.spec.ts](../tests/frontend/e2e/extension-management.spec.ts) | CLI’dan kurulan becerinin Desktop üzerinden seçilmesi, yükseltilmesi ve yeniden başlatma sonrası yönetimini sınar. |
| [tests/frontend/e2e/home.spec.ts](../tests/frontend/e2e/home.spec.ts) | Paketli girişin proje seçmeden ana uygulamayı açmasını sınar. |
| [tests/frontend/e2e/inspector.spec.ts](../tests/frontend/e2e/inspector.spec.ts) | Dosya inceleyicisinin örnek verilerle farklı pencere genişliklerine sığmasını sınar. |
| [tests/frontend/e2e/launcher.spec.ts](../tests/frontend/e2e/launcher.spec.ts) | Gerçek PTY’de argümansız macOS başlatıcısının görünür pencere açmasını ve kesmeyle kapanmasını sınar. |
| [tests/frontend/e2e/pixel-background.spec.ts](../tests/frontend/e2e/pixel-background.spec.ts) | Temaya duyarlı piksel arka planının denetimlere giden tıklamaları kesmeden canlanmasını sınar. |
| [tests/frontend/e2e/plugin-boundaries.spec.ts](../tests/frontend/e2e/plugin-boundaries.spec.ts) | Eklenti görünümünün metin ve odak kontrastını 13 temanın açık ve koyu kiplerinde sınar. |
| [tests/frontend/e2e/plugin-contrast.ts](../tests/frontend/e2e/plugin-contrast.ts) | Eklenti ekranının metin ve odak kontrastını tarayıcıdaki hesaplanmış renkler ve katman opaklıklarından çıkarır. |
| [tests/frontend/e2e/plugin-management.spec.ts](../tests/frontend/e2e/plugin-management.spec.ts) | Gerçek hostta eklenti kurulumu, yürütme onayı, güncelleme, başlangıç sonrası eski onayın reddi ve kaldırmayı sınar. |
| [tests/frontend/e2e/profile-switch.spec.ts](../tests/frontend/e2e/profile-switch.spec.ts) | Profil seçiminden demo istatistiklerine ve ardından özgün profile dönüşü sınar. |
| [tests/frontend/e2e/providers-layout.spec.ts](../tests/frontend/e2e/providers-layout.spec.ts) | Sağlayıcı sayfalarında model ve kayıtlı yerleşim seçimlerinin yeniden başlatma olmadan güncellenmesini sınar. |
| [tests/frontend/e2e/real-host.spec.ts](../tests/frontend/e2e/real-host.spec.ts) | Gerçek hostta dosya ve Git görünümü, yazma onayı, iptal ve kalıcı varsayılanların yeniden açılışını sınar. |
| [tests/frontend/e2e/rendered-contrast.ts](../tests/frontend/e2e/rendered-contrast.ts) | Görünür metin, klavye odağı ve istenen kenarlıklar için gerçek renklerin kontrast oranını hesaplar. |
| [tests/frontend/e2e/sidebar-metrics.spec.ts](../tests/frontend/e2e/sidebar-metrics.spec.ts) | Kenar çubuğu ölçülerinin farklı ekran ve pencere boyutlarında tutarlı kalmasını sınar. |
| [tests/frontend/e2e/skills-learning.spec.ts](../tests/frontend/e2e/skills-learning.spec.ts) | Beceri öğrenmede seçili sürümü inceleme, yeniden açılış, öneriyi kapatma ve USER arşivini onaylamayı sınar. |
| [tests/frontend/e2e/statistics.spec.ts](../tests/frontend/e2e/statistics.spec.ts) | İstatistiklerin gerçek masaüstü köprüsünden iki çalışma alanını okuyup taslağa geri dönebilmesini sınar. |

## `tests/integration/` · 77 dosya

| Dosya | Görevi |
|---|---|
| [tests/integration/browser-automation.test.ts](../tests/integration/browser-automation.test.ts) | Tarayıcı araçlarının okuma dahil EXECUTE onayından geçmesini sınar. |
| [tests/integration/browser-cdp-socket.test.ts](../tests/integration/browser-cdp-socket.test.ts) | CDP bağlantısında giden çerçevelerin maskelenmesini ve parçalanmış gelen iletilerin birleştirilmesini sınar. |
| [tests/integration/browser-configured-tools.test.ts](../tests/integration/browser-configured-tools.test.ts) | Yapılandırılan tarayıcı araçlarında çağrı başına onayı ve araç listeleri kapanırken temizliği sınar. |
| [tests/integration/browser-egress-proxy.test.ts](../tests/integration/browser-egress-proxy.test.ts) | Tarayıcı çıkış vekilinin izin verilmeyen ve özel ağ hedeflerini bağlantı kurulmadan reddetmesini sınar. |
| [tests/integration/browser-stdio-bridge.test.ts](../tests/integration/browser-stdio-bridge.test.ts) | Kapatılmış bir akışın gecikmiş kapanışının bağımsız akışları etkilememesini sınar. |
| [tests/integration/chrome-desktop-pairing.test.mjs](../tests/integration/chrome-desktop-pairing.test.mjs) | Tarayıcı eşlemesinde bağlı işlemin imzasının doğrulanmasını sınar. |
| [tests/integration/chrome-launch-authority.test.mjs](../tests/integration/chrome-launch-authority.test.mjs) | Sabit tarayıcı başlatma bağında imzalı yetki sona erince boşta kalan portun kapanmasını sınar. |
| [tests/integration/chrome-pair-popup.test.mjs](../tests/integration/chrome-pair-popup.test.mjs) | Chrome açılır penceresinin eşleme sonucunu bileti göstermeden bildirmesini sınar. |
| [tests/integration/chrome-read-broker.test.mjs](../tests/integration/chrome-read-broker.test.mjs) | Tarayıcıyla otomatik bağlantı kurulmasının tek başına profil eşlemesi sayılmamasını sınar. |
| [tests/integration/chrome-selected-extension.test.mjs](../tests/integration/chrome-selected-extension.test.mjs) | Kurulumda sitelere otomatik izin verilmemesini, seçili okuma yolunun web sayfasına açılmamasını sınar. |
| [tests/integration/chrome-session-extension.test.mjs](../tests/integration/chrome-session-extension.test.mjs) | Chrome oturum uzantısı manifestinin örtük site izni, içerik betiği ve harici ileti kanalı istememesini sınar. |
| [tests/integration/chrome-session-link.test.mjs](../tests/integration/chrome-session-link.test.mjs) | Şifreli oturum bağlantısında tek kullanımlık seçili işlemin ve iletilen verinin sınırlarını sınar. |
| [tests/integration/computer-use.test.ts](../tests/integration/computer-use.test.ts) | Masaüstü bilgisayar araçlarının her eylemde yeni EXECUTE onayı istemesini sınar. |
| [tests/integration/docker-execution-backend.test.ts](../tests/integration/docker-execution-backend.test.ts) | Docker yürütümünün yalnız çalışma alanını bağlamasını ve kapsayıcı kaynak/ayrıcalık sınırlarını sınar. |
| [tests/integration/e2e.test.ts](../tests/integration/e2e.test.ts) | CLI’nın örnek sorunu arama, okuma, düzenleme ve test adımlarıyla çözmesini sınar. |
| [tests/integration/execution-profile-composition.test.mjs](../tests/integration/execution-profile-composition.test.mjs) | Seçili profil arka ucu kullanılamayınca CLI, TUI ve Desktop’ın yerel kabuğa geri düşmemesini sınar. |
| [tests/integration/extension-management-flow.test.ts](../tests/integration/extension-management-flow.test.ts) | Gerçek CLI üzerinden Hub kurulum yaşam döngüsünün sürüme bağlı onaylarla çalışmasını sınar. |
| [tests/integration/isolated-browser-driver.test.ts](../tests/integration/isolated-browser-driver.test.ts) | Tarayıcı sürücüsünün özel bağlam veya sayfa açmadan önce sahipli köprü bağlantısı aramasını sınar. |
| [tests/integration/lsp-presentation.test.ts](../tests/integration/lsp-presentation.test.ts) | CLI’da LSP tanı raporunun ayrı yürütme onayının sonucuna göre sunulmasını sınar. |
| [tests/integration/m10-authorization.test.ts](../tests/integration/m10-authorization.test.ts) | READ araçlarının ayrıca yetkilendirme geri çağrısı verilmeden çalışabilmesini sınar. |
| [tests/integration/m11-runtime.test.ts](../tests/integration/m11-runtime.test.ts) | Yapılandırılmış yürütücünün host seçimini gerçek çalışma alanı yoluna bağlamasını sınar. |
| [tests/integration/m13-interactive.test.ts](../tests/integration/m13-interactive.test.ts) | Etkileşimli CLI’da ardışık akışlı kullanıcı turları arasında aynı konuşmanın korunmasını sınar. |
| [tests/integration/m14-terminal.test.ts](../tests/integration/m14-terminal.test.ts) | TTY başlığı ve giriş satırının etkin terminal kimliğini kullanmasını sınar. |
| [tests/integration/m15-sessions.test.ts](../tests/integration/m15-sessions.test.ts) | Sürümlü ve kalıcı bir oturumun oluşturulmasını sınar. |
| [tests/integration/m16-m23.test.ts](../tests/integration/m16-m23.test.ts) | Aşırı uzun bağlam sıkıştırılırken en yeni içeriğin korunmasını sınar. |
| [tests/integration/m30-integration.test.ts](../tests/integration/m30-integration.test.ts) | Plan, MCP, alt ajan ve arka planın birlikte çalışırken sınır ve yalıtımlarını korumasını sınar. |
| [tests/integration/m33-runtime-observability.test.ts](../tests/integration/m33-runtime-observability.test.ts) | Başarılı çalışmanın sağlayıcıdan bağımsız ve güvenli araç zamanlamasıyla kaydedilmesini sınar. |
| [tests/integration/m36-interactive-resume.test.ts](../tests/integration/m36-interactive-resume.test.ts) | Etkileşimli oturuma dönüşte modelin yeniden kurulmasını ve önceki onayların temizlenmesini sınar. |
| [tests/integration/m36-openai-stream.test.ts](../tests/integration/m36-openai-stream.test.ts) | OpenAI akışında isteğe bağlı üstverinin tolere edilmesini, bilinmeyen kritik olayların reddini sınar. |
| [tests/integration/m36-provider-boundary.test.ts](../tests/integration/m36-provider-boundary.test.ts) | Sağlayıcıya görünen yinelenmiş araç adlarının model çalışmadan önce reddini sınar. |
| [tests/integration/m36-provider-compatibility.test.ts](../tests/integration/m36-provider-compatibility.test.ts) | Codex akışında önemsiz üstverinin atlanmasını ve bilinmeyen kritik tamamlanma biçimlerinin reddini sınar. |
| [tests/integration/m37-mcp-hardening.test.ts](../tests/integration/m37-mcp-hardening.test.ts) | MCP protokol bilgisi ile sınırlı sonuç özetlerinin sunucu yanıt gövdeleri kaydedilmeden saklanmasını sınar. |
| [tests/integration/m38-repository-acceptance.test.ts](../tests/integration/m38-repository-acceptance.test.ts) | Örnek hata düzeltmede birden çok dosyanın incelenmesini, nedenin giderilmesini ve bağımsız doğrulamayı sınar. |
| [tests/integration/m42-platform.test.ts](../tests/integration/m42-platform.test.ts) | Desteklenen platformlarda yapılandırma, oturum, beceri, bellek ve eski kimlik yollarının yalıtımını sınar. |
| [tests/integration/m45-m49-coding-intelligence.test.ts](../tests/integration/m45-m49-coding-intelligence.test.ts) | Paket, çalışma alanı ve komut bilgisinin Git deposu olmayan projelerde de sınırlı biçimde keşfini sınar. |
| [tests/integration/m50-streamable-http.test.ts](../tests/integration/m50-streamable-http.test.ts) | MCP Streamable HTTP yapılandırmasının eski stdio ayarlarını değiştirmeden doğrulanmasını sınar. |
| [tests/integration/m51-mcp-authentication.test.ts](../tests/integration/m51-mcp-authentication.test.ts) | HTTP MCP kimliğinin belirli yerel kimlik deposundan alınmasını ve belirtecin ayarlara yazılmamasını sınar. |
| [tests/integration/m52-multiple-mcp-servers.test.ts](../tests/integration/m52-multiple-mcp-servers.test.ts) | Birden çok MCP sunucusunun ayrı ad alanlarında birlikte bağlanmasını sınar. |
| [tests/integration/m53-resources-prompts.test.ts](../tests/integration/m53-resources-prompts.test.ts) | Bağlı MCP sunucusu üzerinden sınırlı kaynak ve istem işlemlerini sınar. |
| [tests/integration/m54-tool-ecosystem.test.ts](../tests/integration/m54-tool-ecosystem.test.ts) | MCP araçlarının kaynak bilgisinin bağlantı boyunca saklanmasını ve kapanışta kaldırılmasını sınar. |
| [tests/integration/m55-project-skills.test.ts](../tests/integration/m55-project-skills.test.ts) | Projenin doğrudan becerilerinin güvenli keşfini ve kullanıcı becerilerinin korunmasını sınar. |
| [tests/integration/m56-skill-composition.test.ts](../tests/integration/m56-skill-composition.test.ts) | Kullanıcı ve proje becerilerinin açık seçilme sırasında ve ayrı kapsamlarda birleştirilmesini sınar. |
| [tests/integration/m57-memory-suggestions.test.ts](../tests/integration/m57-memory-suggestions.test.ts) | Bellek önerilerinin kabul edilene dek beklemede kalmasını ve ancak onay sonrası saklanmasını sınar. |
| [tests/integration/m58-memory-retrieval.test.ts](../tests/integration/m58-memory-retrieval.test.ts) | Bellek aramasının kullanıcı ve güncel proje kapsamında sözcüksel eşleşme döndürmesini sınar. |
| [tests/integration/m59-memory-lifecycle.test.ts](../tests/integration/m59-memory-lifecycle.test.ts) | Bellek güncellemesinde kaynak kimliğinin korunmasını ve süresi dolmuş kayıtların elenmesini sınar. |
| [tests/integration/m60-background-bounds.test.ts](../tests/integration/m60-background-bounds.test.ts) | Etkin arka plan işleri sınırını ve süre bitiminde kesin hata durumuna geçişi sınar. |
| [tests/integration/m60-cross-process-cancellation.test.ts](../tests/integration/m60-cross-process-cancellation.test.ts) | Kaydedilen iptalin görev sahibi çalışma zamanına ulaşmasını ve sonucun iptalin üstüne yazılmamasını sınar. |
| [tests/integration/m60-persistent-background-jobs.test.ts](../tests/integration/m60-persistent-background-jobs.test.ts) | Tamamlanmış salt okunur işlerin süreç nesneleri kaydedilmeden yeniden açılışta korunmasını sınar. |
| [tests/integration/m60-persistent-background-lock.test.ts](../tests/integration/m60-persistent-background-lock.test.ts) | Aynı işi iki farklı yöneticinin ikinci kez devralmasını kalıcı kilidin engellemesini sınar. |
| [tests/integration/m60-review-regressions.test.ts](../tests/integration/m60-review-regressions.test.ts) | Kalıcı arka plan kayıtlarında depolama sınırını, gizliliği ve eski olayın yeniden oynatılmamasını sınar. |
| [tests/integration/m61-effectful-background-jobs.test.ts](../tests/integration/m61-effectful-background-jobs.test.ts) | Etkili arka plan işinde yalnız önceden onaylanan tam WRITE/EXECUTE çağrısının bir kez yürütülmesini sınar. |
| [tests/integration/m63-parallel-subagents.test.ts](../tests/integration/m63-parallel-subagents.test.ts) | Paralel salt okunur alt ajan sayısının sınırını ve raporların girdi sırasında dönmesini sınar. |
| [tests/integration/m64-advanced-planning.test.ts](../tests/integration/m64-advanced-planning.test.ts) | Bağımlılıkları tamamlanmış bekleyen görevlerin deterministik seçimini sınar. |
| [tests/integration/m65-orchestration.test.ts](../tests/integration/m65-orchestration.test.ts) | Çalıştırılabilir işin önce yerel, sonra paralel sırada yürütülmesini ve köken bilgisinin sınırını sınar. |
| [tests/integration/m66-provider-sdk.test.ts](../tests/integration/m66-provider-sdk.test.ts) | Sağlayıcı kayıt defterinde değişmez yetenek üstverisi ve bağımsız model örneklerinin oluşturulmasını sınar. |
| [tests/integration/m8-streaming.test.ts](../tests/integration/m8-streaming.test.ts) | OpenAI metin parçaları, araç onayı, araç çıktısı ve son metnin ajan üzerinden sıralı geçmesini sınar. |
| [tests/integration/native-browser-local-channel.test.mjs](../tests/integration/native-browser-local-channel.test.mjs) | Unix soketi üzerinden tek kullanımlık tarayıcı incelemesinin doğrulanmasını ve bağlantı temizliğini sınar. |
| [tests/integration/native-browser-read-review.test.mjs](../tests/integration/native-browser-read-review.test.mjs) | Tarayıcı okumasının yalnız yeni uzantı penceresinde onaydan sonra bir kez değiş tokuş edilmesini sınar. |
| [tests/integration/native-browser-selection.test.mjs](../tests/integration/native-browser-selection.test.mjs) | Parçalara bölünen seçim iletisinin okunmasını ve bağlantı sonu veya izin kaldırmada durumun silinmesini sınar. |
| [tests/integration/personal-browser-adapter.test.mjs](../tests/integration/personal-browser-adapter.test.mjs) | Uzantı açıkça seçilmeden işlem yapılmamasını ve sekme bilgisinin sınırlandırılmasını sınar. |
| [tests/integration/personal-browser-boundary.test.mjs](../tests/integration/personal-browser-boundary.test.mjs) | Sayfa işlemlerinden önce eyleme özgü tarayıcı denetiminin uygulanmasını sınar. |
| [tests/integration/personal-browser-extension.test.mjs](../tests/integration/personal-browser-extension.test.mjs) | Açık tarayıcı seçiminin varsayılan tarayıcıya uymasını ve Chromium’a sessiz geçiş yapılmamasını sınar. |
| [tests/integration/personal-browser-package.test.mjs](../tests/integration/personal-browser-package.test.mjs) | Paketlenen uzantıların dar izinlere ve kullanıcı hareketine bağlı giriş noktalarına sahip olmasını sınar. |
| [tests/integration/personal-browser-page.test.mjs](../tests/integration/personal-browser-page.test.mjs) | Etkin olmayan sayfa, yanlış kaynak veya çerçevede DOM işleminden önce isteğin reddini sınar. |
| [tests/integration/personal-browser-pairing.test.mjs](../tests/integration/personal-browser-pairing.test.mjs) | Kaynak önizlemesinin yerel kalmasını ve eşleme onayının yalnız bir durum bağlantısı açmasını sınar. |
| [tests/integration/personal-browser-parent-probe.test.mjs](../tests/integration/personal-browser-parent-probe.test.mjs) | Tarayıcı üst süreç yoklamasının yalnız sınırlı doğrulama değeri kabul etmesini sınar. |
| [tests/integration/personal-browser-read-review.test.mjs](../tests/integration/personal-browser-read-review.test.mjs) | Chrome/Firefox için geliştirme inceleme sürümünün yerel port veya örtük yetki açmamasını sınar. |
| [tests/integration/plugin-entrypoint-boundaries.test.ts](../tests/integration/plugin-entrypoint-boundaries.test.ts) | Ön planda etkin bir eklentinin sıralı veya paralel alt ajanlara kendiliğinden geçmemesini sınar. |
| [tests/integration/plugin-management-flow.test.ts](../tests/integration/plugin-management-flow.test.ts) | CLI eklenti yönetiminin tam sürüm onayıyla çalışmasını ve etkileşimsiz girdiyi okumamasını sınar. |
| [tests/integration/remote-dashboard.test.ts](../tests/integration/remote-dashboard.test.ts) | Uzak durum sayfasının kamusal kabukla sınırlı kalmasını ve çalışma zamanı işlemlerinde kimlik doğrulanmasını sınar. |
| [tests/integration/singularity-execution-backend.test.ts](../tests/integration/singularity-execution-backend.test.ts) | Singularity çalıştırıcısının imaj, alan ve ikili dosyayı sabitlemesini ve host kabuğunu kullanmamasını sınar. |
| [tests/integration/specialized-search.test.ts](../tests/integration/specialized-search.test.ts) | X aramasının resmî API’yi kullanmasını ve sonuç kaynaklarında kimlik bilgisi bulunmamasını sınar. |
| [tests/integration/ssh-execution-backend.test.ts](../tests/integration/ssh-execution-backend.test.ts) | SSH arka ucunun seçilmiş kimliği sabitlemesini, yönlendirmeyi kapatmasını ve ortak işareti temizlemesini sınar. |
| [tests/integration/terminal-coding-flow.test.ts](../tests/integration/terminal-coding-flow.test.ts) | Gerçek CLI/TUI kodlama araçlarında onay, iptal ve kayıtlı oturumdan devam etmeyi sınar. |
| [tests/integration/terminal-extension-flow.test.ts](../tests/integration/terminal-extension-flow.test.ts) | Terminalde beceri, bağlam, MCP, arama, Git ve kontrol noktası işlevlerinin bir araya gelişini sınar. |
| [tests/integration/vscode-selected-text.test.mjs](../tests/integration/vscode-selected-text.test.mjs) | VS Code komutunun yalnızca bir seçili aralığı yeni seçilmiş özel inceleme belgesine aktarmasını sınar. |
| [tests/integration/web-research.test.ts](../tests/integration/web-research.test.ts) | Web aramasının host seçimi gerektirmesini ve etkin arka uçların döndürdüğü veriyi sınırlamasını sınar. |

## `tests/mcp/` · 2 dosya

| Dosya | Görevi |
|---|---|
| [tests/mcp/mcp-aggregate-race.test.ts](../tests/mcp/mcp-aggregate-race.test.ts) | Eşzamanlı MCP yetenek keşfi bittiğinde toplam araç sınırının yeniden denetlenmesini sınar. |
| [tests/mcp/mcp-client.test.ts](../tests/mcp/mcp-client.test.ts) | MCP bağlantısının resmî SDK üzerinden açılmasını, iç içe şemaların keşfini ve adların eşlenmesini sınar. |

## `tests/provider/` · 22 dosya

| Dosya | Görevi |
|---|---|
| [tests/provider/anthropic.test.ts](../tests/provider/anthropic.test.ts) | Anthropic’in araç ve kullanım yetenekleri tanımlı bir API anahtarı sağlayıcısı olarak kaydını sınar. |
| [tests/provider/api-key-auth.test.ts](../tests/provider/api-key-auth.test.ts) | Yerel API anahtarlarının süreç örnekleri arasında korunmasını, profil ve sağlayıcıya göre ayrılmasını sınar. |
| [tests/provider/api-key-pool.test.ts](../tests/provider/api-key-pool.test.ts) | Anahtar havuzunda tekli eski kaydın korunmasını ve bozuk yuva kimliklerinin reddini sınar. |
| [tests/provider/auth-boundaries.test.ts](../tests/provider/auth-boundaries.test.ts) | OpenAI kimlikli HTTP adreslerinin taşıma katmanına ulaşmadan reddini sınar. |
| [tests/provider/codex-auth-races.test.ts](../tests/provider/codex-auth-races.test.ts) | OAuth çıkışının kimlik göçü yapan durum okumasının bekleyen kaydını beklemesini sınar. |
| [tests/provider/codex-auth-request.test.ts](../tests/provider/codex-auth-request.test.ts) | Geçerli görünen hesap kimliğinde yetkisiz yanıtın otomatik tekrar veya silme başlatmamasını sınar. |
| [tests/provider/codex-auth.test.ts](../tests/provider/codex-auth.test.ts) | Belirteç yanıtı okunurken iptalde kimlik bilgilerinin kaydedilmemesini sınar. |
| [tests/provider/codex-discovery.test.mjs](../tests/provider/codex-discovery.test.mjs) | ChatGPT hesabı model keşfinin sağlayıcı kaydı sırasında kimliğe erişmeden sunulmasını sınar. |
| [tests/provider/codex.test.ts](../tests/provider/codex.test.ts) | Codex taşımasının metni sırasıyla akıtmasını ve yalnız tamamlanmış araç çağrılarını yayımlamasını sınar. |
| [tests/provider/compatibility.test.ts](../tests/provider/compatibility.test.ts) | ChatGPT kimlik hatalarının kullanıcıyı OAuth ile girişe yönlendirmesini sınar. |
| [tests/provider/fallback.test.ts](../tests/provider/fallback.test.ts) | Görsel gönderiminden sonra birincil sağlayıcının başka bir sağlayıcıya sessiz geçmemesini sınar. |
| [tests/provider/gemini.test.ts](../tests/provider/gemini.test.ts) | Gemini’nin araç ve kullanım özellikleri belirtilmiş API anahtarlı sağlayıcı olarak kaydını sınar. |
| [tests/provider/local.test.ts](../tests/provider/local.test.ts) | Yerel modelin kimlik gerektirmeyen sağlayıcı olarak açık adres ayarı kullanmasını sınar. |
| [tests/provider/model-catalogue.test.ts](../tests/provider/model-catalogue.test.ts) | Yerleşik sağlayıcıların kapsamlı model kataloglarına kimlik okumadan erişilmesini sınar. |
| [tests/provider/openai-image-generation.test.ts](../tests/provider/openai-image-generation.test.ts) | OpenAI görsel isteğinin sabit model ve tek PNG kullanmasını, iptalin iletilmesini sınar. |
| [tests/provider/openai-voice.test.ts](../tests/provider/openai-voice.test.ts) | Ses dökümünün sınırlı multipart içeriği HTTPS ile göndermesini ve yanıttan yalnız metin almasını sınar. |
| [tests/provider/openai.test.ts](../tests/provider/openai.test.ts) | OpenAI metin parçalarının alındıkları sırada iletilmesini sınar. |
| [tests/provider/openrouter.test.ts](../tests/provider/openrouter.test.ts) | OpenRouter’ın API anahtarlı kaydedilmesini ve araç çağrısı desteğinin modele bağlı olmasını sınar. |
| [tests/provider/registry-model-id.test.ts](../tests/provider/registry-model-id.test.ts) | Bozuk varsayılan model kimliğinin sessiz düzeltme yapılmadan reddini sınar. |
| [tests/provider/request-failure.test.ts](../tests/provider/request-failure.test.ts) | Yalnız araç içeren akışın kendi başına HTTP isteğini yinelemek için gerekçe sayılamamasını sınar. |
| [tests/provider/stream-cancellation.test.ts](../tests/provider/stream-cancellation.test.ts) | Taşıma iptalinden sonra akış okuyucusunun iptal hatasının sağlayıcı tarafından gözlenmesini sınar. |
| [tests/provider/voice-operations.test.ts](../tests/provider/voice-operations.test.ts) | Ağ kullanmadan ses yazıya çevirme ve sentez işlemlerinin sağlayıcı katmanındaki sınırlarını sınar. |

## `tests/runtime/` · 42 dosya

| Dosya | Görevi |
|---|---|
| [tests/runtime/codex-runtime.test.ts](../tests/runtime/codex-runtime.test.ts) | Abonelik sağlayıcısı üzerinden yapılan araç çağrısının Dragons WRITE onayına bağlı kalmasını sınar. |
| [tests/runtime/inline-context-input.test.ts](../tests/runtime/inline-context-input.test.ts) | CLI’dan gelen bağlam başvurularının etkileşimli ve tek seferlik kipte ortak çözücüye ulaşmasını sınar. |
| [tests/runtime/lifecycle-hooks.test.ts](../tests/runtime/lifecycle-hooks.test.ts) | İlk oturum kancasının etkin çalışmaya kadar ertelenmesini ve her tetiklemede onay istenmesini sınar. |
| [tests/runtime/persistent-goals-runtime.test.ts](../tests/runtime/persistent-goals-runtime.test.ts) | Hedef adaptörünün bağlı oturumun gerçek READ yolunu ve hosta ait tamamlama mekanizmasını kullanmasını sınar. |
| [tests/runtime/programmatic-tool-input.test.ts](../tests/runtime/programmatic-tool-input.test.ts) | Program içindeki iç içe araç çağrılarının yetkilendirilmesini ve ret sonrası programın durmasını sınar. |
| [tests/runtime/remote-client.test.ts](../tests/runtime/remote-client.test.ts) | Uzak istemcide komut sırasını, yapılandırılmış olay akışını ve bağlantının kapatılmasını sınar. |
| [tests/runtime/remote-integration.test.ts](../tests/runtime/remote-integration.test.ts) | Uzak istemci ile sunucu arasında kimlikli onay, devam ve yeniden bağlantıyı sınar. |
| [tests/runtime/remote-read-only.test.ts](../tests/runtime/remote-read-only.test.ts) | Salt okunur uzak isteğin ayrıcalıklı tura dönüştürülmeden reddini sınar. |
| [tests/runtime/remote-server.test.ts](../tests/runtime/remote-server.test.ts) | Uzak oturum keşfinin yalnız doğrulanmış kullanıcıya ait oturum kimliklerini göstermesini sınar. |
| [tests/runtime/runtime-admission-cap.test.ts](../tests/runtime/runtime-admission-cap.test.ts) | Yavaş depolama işleminden önce bekleyen yürütme isteklerinin sayısının sınırlandırılmasını sınar. |
| [tests/runtime/runtime-background-dispose.test.ts](../tests/runtime/runtime-background-dispose.test.ts) | Çalışma zamanı kapanırken sahip olduğu arka plan işinin başarı kaydedilmeden iptal edilmesini sınar. |
| [tests/runtime/runtime-background.test.ts](../tests/runtime/runtime-background.test.ts) | Oturuma bağlı salt okunur arka plan görevlerinin açık yaşam döngüsünü sınar. |
| [tests/runtime/runtime-checkpoint-eviction.test.ts](../tests/runtime/runtime-checkpoint-eviction.test.ts) | On altı geçmişin yazma onayı beklediği durumda on yedinci oturumun kabul edilmemesini sınar. |
| [tests/runtime/runtime-error.test.ts](../tests/runtime/runtime-error.test.ts) | Sağlayıcı hatasının istemciye dönmeden önce hassas verilerden arındırılmasını sınar. |
| [tests/runtime/runtime-event-buffer.test.ts](../tests/runtime/runtime-event-buffer.test.ts) | Yavaş istemcinin olay kuyruğunda boyut sınırı ve eksik bırakılan olay bildiriminin uygulanmasını sınar. |
| [tests/runtime/runtime-fallback.test.ts](../tests/runtime/runtime-fallback.test.ts) | Kayıtlı yedek modele geçişte kapsamı belirli açık onay gerektirilmesini sınar. |
| [tests/runtime/runtime-input-validation.test.ts](../tests/runtime/runtime-input-validation.test.ts) | Nesne olmayan oturum açma isteğinin istemciye güvenli bir hatayla reddini sınar. |
| [tests/runtime/runtime-isolation.test.ts](../tests/runtime/runtime-isolation.test.ts) | Farklı çalışma zamanı örneklerinde sağlayıcı, model, oturum ve tanı durumunun ayrılığını sınar. |
| [tests/runtime/runtime-json-error.test.ts](../tests/runtime/runtime-json-error.test.ts) | JSON biçimindeki kimlik bilgilerinin istemciye dönen hatalardan temizlenmesini sınar. |
| [tests/runtime/runtime-lifecycle-race.test.ts](../tests/runtime/runtime-lifecycle-race.test.ts) | Çalışma zamanı kapandıktan sonra çeşitli aşamalarda geciken kabullerin reddedilmesini sınar. |
| [tests/runtime/runtime-mcp-dispose.test.ts](../tests/runtime/runtime-mcp-dispose.test.ts) | Kapatılan çalışma zamanının kendi API’siyle açtığı MCP bağlantılarını kapatmasını sınar. |
| [tests/runtime/runtime-mcp-ownership.test.ts](../tests/runtime/runtime-mcp-ownership.test.ts) | Çalışma zamanının kendisine ait olmayan MCP bağlantısını kapatamamasını sınar. |
| [tests/runtime/runtime-mcp-race.test.ts](../tests/runtime/runtime-mcp-race.test.ts) | MCP bağlantı sahipliği beklemedeyken çalışma zamanı kapanışının tamamlanmasını sınar. |
| [tests/runtime/runtime-mcp-security.test.ts](../tests/runtime/runtime-mcp-security.test.ts) | Bozuk MCP kimliklerinin içerikleri hata yanıtına yansıtılmadan reddini sınar. |
| [tests/runtime/runtime-mcp.test.ts](../tests/runtime/runtime-mcp.test.ts) | Var olan MCP araçlarının çalışma zamanına güvenli bağlanma ve kapanış akışını sınar. |
| [tests/runtime/runtime-operation-patches.test.mjs](../tests/runtime/runtime-operation-patches.test.mjs) | Yinelenen sağlayıcı çağrı kimliğinin ikinci işlem veya yürütme makbuzu üretmemesini sınar. |
| [tests/runtime/runtime-package.test.ts](../tests/runtime/runtime-package.test.ts) | Kurulmuş paketin kökünden kararlı çalışma zamanı API’sine erişilmesini sınar. |
| [tests/runtime/runtime-public-surface.test.ts](../tests/runtime/runtime-public-surface.test.ts) | Genel çalışma zamanı yüzeyinin dondurulmuş ve bağlı yöntemlerden oluşmasını sınar. |
| [tests/runtime/runtime-read-only-input.test.ts](../tests/runtime/runtime-read-only-input.test.ts) | Gözetimsiz salt okunur turun bağlamı korurken önceki WRITE onayını devralmamasını sınar. |
| [tests/runtime/runtime-redaction.test.ts](../tests/runtime/runtime-redaction.test.ts) | Akışlı veride temizlemenin taşıma parçalarının sınırlarından bağımsız olmasını sınar. |
| [tests/runtime/runtime-session-title.test.ts](../tests/runtime/runtime-session-title.test.ts) | Başarılı turdan üretilen oturum adının bir kez atanmasını ve yeniden açılışta model çağrısı gerektirmemesini sınar. |
| [tests/runtime/runtime-stream-redaction.test.ts](../tests/runtime/runtime-stream-redaction.test.ts) | Sağlayıcı metin parçalarına bölünmüş kimlik bilgisinin hem akışta hem sonuçta temizlenmesini sınar. |
| [tests/runtime/runtime.test.ts](../tests/runtime/runtime.test.ts) | Eğik çizgi önerilerine aktarılan model kataloğu kopyalarının birbirinden bağımsız kalmasını sınar. |
| [tests/runtime/session-execution-lease.test.ts](../tests/runtime/session-execution-lease.test.ts) | Yürütme hakkının temizliği başarısız olursa erken başarı olayı gönderilmemesini sınar. |
| [tests/runtime/session-loop-runtime.test.ts](../tests/runtime/session-loop-runtime.test.ts) | Oturum zamanlayıcısının mevcut çalışma zamanı oturumunda yerleşik READ araçlarıyla sınırlı tur yürütmesini sınar. |
| [tests/runtime/session-search-input.test.ts](../tests/runtime/session-search-input.test.ts) | CLI oturum arama ve okumanın modelden runAgent üzerinden geçmesini sınar. |
| [tests/runtime/session-snapshot.test.ts](../tests/runtime/session-snapshot.test.ts) | Anlık görüntüden açılan hedefte gerçek Local sağlayıcının kullanılmasını ve geçmişin yeni göreve karışmamasını sınar. |
| [tests/runtime/shared-clients.test.ts](../tests/runtime/shared-clients.test.ts) | CLI/TUI sahibiyle masaüstü gözlemcisinin durumu paylaşırken iptal yetkisini aktarmamasını sınar. |
| [tests/runtime/shared-runtime.test.ts](../tests/runtime/shared-runtime.test.ts) | Bir çalışma zamanını paylaşan istemcilerin bağımsız kopya almasını ve revizyon yenilemesini sınar. |
| [tests/runtime/skill-curator.test.ts](../tests/runtime/skill-curator.test.ts) | Beceri kullanım takibinin yalnız kayda geçmiş, gerçekten çözülmüş becerileri saymasını sınar. |
| [tests/runtime/skill-learning.test.ts](../tests/runtime/skill-learning.test.ts) | Terminal eklentisi kapanış hatasında kaydedilmiş taslağın korunmasını ve asılsız öğrenme kanıtı oluşmamasını sınar. |
| [tests/runtime/tool-catalog-input.test.ts](../tests/runtime/tool-catalog-input.test.ts) | Tek seferlik CLI çalışmasında gizli bir aracın katalogda keşfedilip etkinleştirilmesini sınar. |

## `tests/scripts/` · 3 dosya

| Dosya | Görevi |
|---|---|
| [tests/scripts/build-cli.test.mjs](../tests/scripts/build-cli.test.mjs) | Temiz derlemenin POSIX CLI girişindeki çalıştırma iznini korumasını sınar. |
| [tests/scripts/package-commands.test.mjs](../tests/scripts/package-commands.test.mjs) | Windows’ta pnpm komutunun kabuk gerektirmeyen JavaScript veya yerel girişten çalıştırılmasını sınar. |
| [tests/scripts/test-suites.test.mjs](../tests/scripts/test-suites.test.mjs) | Terminal test seçiminin CLI, TUI ve ortak testleri çalıştırmasını sınar. |

## `tests/tui/` · 8 dosya

| Dosya | Görevi |
|---|---|
| [tests/tui/tui-api-key.test.ts](../tests/tui/tui-api-key.test.ts) | TUI’da API anahtarının sonuç ne olursa olsun giriş alanında maskelenmesini sınar. |
| [tests/tui/tui-controller.test.ts](../tests/tui/tui-controller.test.ts) | TUI seçicisi ve yardımında kontrol noktası komutlarının görünmesini sınar. |
| [tests/tui/tui-plugins.test.ts](../tests/tui/tui-plugins.test.ts) | Gerçek TUI eklenti akışında önizleme, iptal ve onaylı kurulumun model çağrısı gerektirmemesini sınar. |
| [tests/tui/tui-profile.test.ts](../tests/tui/tui-profile.test.ts) | Özel CLI yapılandırma kökünün seçili profil verisini okuyup yazmasını sınar. |
| [tests/tui/tui-screen.test.ts](../tests/tui/tui-screen.test.ts) | Terminal yüzeylerinde komut karakterleri ile çift yönlü metin denetimlerinin temizlenmesini sınar. |
| [tests/tui/tui-skills-hub.test.ts](../tests/tui/tui-skills-hub.test.ts) | Beceri kataloğunda açık yes onayı aranmasını ve iptalin bekleyen durumu temizlemesini sınar. |
| [tests/tui/tui-skills.test.ts](../tests/tui/tui-skills.test.ts) | İptal edilmiş bir beceri eyleminin sıraya alınmış oturumu değiştirmemesini sınar. |
| [tests/tui/tui-terminal.test.ts](../tests/tui/tui-terminal.test.ts) | Terminal boyutu değişince taslağın korunmasını ve çıkışta terminalin eski durumuna dönmesini sınar. |
