# Desktop: Statistics ve sohbet düzeni

## Context

**Onaylanan kapsam:** Statistics, açık çalışma alanıyla sınırlanmadan etkin Dragons profilinin tüm workspace ve projelerini kapsar. Diğer profiller kapsam dışıdır. Kullanılabilir ölçümleri şimdi gösterelim; doğrulanamayan geçmişi doldurmayalım. Sohbet ve panel düzeni değişirken gerçek onay akışı, klavye erişimi ve mevcut oturum korunsun. Bu belge uygulama veya test sonucu değildir.

- **Yüzey:** Electron + TypeScript/Node; `desktop/src/` React 19, Vite 8, Tailwind 4 ve mevcut CSS’i kullanıyor. Nanostores sunumu, `desktop/renderer.js` mevcut denetimleri, `src/desktop/{host,bridge}.ts` güvenilir IPC’yi yönetiyor. Next.js, HTTP servisi veya yeni bir dashboard yok.
- **Oturum ve proje:** `src/session-store.ts` model/sağlayıcı, zamanlar, etkin skill referansları ve isteğe bağlı `desktop.organization.project` saklıyor. Proje klasörü çalışma alanı içinde bir **etiket**, yetki veya ayrı workspace değil. `src/desktop/session-service.ts` listesinin son 100 oturumu ve kırpılmış transkriptleri genel toplam kaynağı değil. `searchSnapshot` bile 1.000 giriş, dosya başına 1 MiB ve toplam 8 MiB ile sınırlı; `limited` bilgisi listeye taşınmıyor.
- **Token ve bağlam:** `src/agent.ts` her model yanıtında `usage` değerini değiştiriyor; `desktop/src/presentation.ts` ve `ConversationActivity.tsx` yalnız son çalışmanın son yanıtını gösteriyor. Bazı adaptörlerde sayaçlar yok. `src/runtime.ts::status` ise sahipliği doğrulanmış oturumda `contextCharacters/contextBudgetChars` veriyor: metin ve devam durumunun karakter uzunluğu / uygulama bütçesi, modelin token penceresi değil.
- **Skill ve bot:** `src/skill-learning.ts` kayıt etkin olduğunda tamamlanmış çalışmada bağlama dahil edilen skill’leri sayıyor; kanıt en fazla 365 gün saklanıyor. `PROJECT` mevcut workspace’e süzülüyor, `USER` profil genelinde. `session.skills` seçim niyeti; kullanım kanıtı değil. `src/desktop/bot-service.ts::start` botu biliyor ama oturuma yalnız skill’leri geçiriyor; güvenilir geçmiş bot sayacı yok.

## Work items

- **W1** — Statistics için salt okunur IPC sözleşmesi `[api]` `[x]`
  Gerekçe: Renderer’a dosya erişimi veya yol/profil seçtirmeden, host’un açılışta bağlandığı tek profilin tüm workspace/projelerinden sınırlı özet döndür. Her ölçümün birimi, dönemi/kayıt başlangıcı ve durumu olsun: tam, kısmi veya ölçülmedi. Yalnız eksiksiz izlenen boş dönemde `0` göster. Profil, workspace veya bağlı oturum değişince eski yanıtı ve önbelleği bırak; mesaj, devam durumu, kimlik bilgisi ve mutlak yol IPC’den geçmesin.

- **W2** — Kullanımı gerçekleştiği yerde kaydet `[backend]` `[x]`
  Gerekçe: Başarılı, kalıcı yerel çalışmayı bir kez say: **model ilk 5** = gerçek sağlayıcı/model başına tamamlanan çalışma (fallback sonrası kimlik); **Activity Overview** = aynı çalışmaların yerel takvim günlerine dağılımı. **Bot ilk 5** = bot kimliğiyle başarıyla başlatılan oturumlar; ad/model benzerliğinden çıkarma. **Skill ilk 5** = kayda alınmış bağlama dahil edilme; öğrenme kapalıyken izleme yapma. Profil geneli `USER` kanıtını bir kez say; farklı workspace’lerin `PROJECT` kayıtlarını profil toplamına dahil et. Var olan workspace-süzülmüş servis sonucunu profil toplamı diye kullanma; kanıtı korunmamış dönemleri kısmi/ölçülmedi göster.

- **W3** — Token toplamı ve proje ilk 5’ini çift saymadan üret `[backend]` `[x]`
  Gerekçe: Araç döngüsündeki her ayrı sağlayıcı yanıtının bildirilen toplamını bir kez işle; akış parçalarını/tekrar teslimleri toplama. Yalnız adaptör anlamı doğrulanmış eksiksiz bileşenlerden toplam türet; eksik sağlayıcı veya tur varsa “bildirilen tokenlar · kısmi” de. O andaki kanonik workspace + proje klasörü bileşik anahtarına yaz; aynı adlı farklı projeleri birleştirme; atanmamış tüketim genel toplama girsin ama proje sırasına girmesin. Sonraki taşıma geçmişi yeniden etiketlemesin. Eski oturum, import, snapshot/prefix fork ve tam geçmiş kopyalayan `branch` yeni tüketim değildir; sadece sonradan gerçekleşen olayları say. Sınırlı, atomik, tekrar işlemeye dayanıklı host sayacı kullan; her açılışta transkript tarama. Saklama sınırı, yazma hatası veya kesinti tamlık iddiasını düşürsün; sohbet çalışmasını engellemesin.

- **W4** — Rail’e Statistics ve temaya uyan profil simgesi ekle `[frontend][ui]` `[x]`
  Gerekçe: `NavigationRail.tsx`, `Shell.tsx` ve workspace gezinmesinde profil menüsünün davranışını koru; simgeyi mevcut tema aksanına bağla. Statistics’te dört ilk-5 listesi (model, skill, bot, proje tokenı), toplam ve dönem görünür olsun. Activity Overview’da gün başına küçük bir kare ve tek aksanın yoğunlukları; odak/işaretlemede tarih ve sayı, renk olmadan da okunabilir metin sun. Session context listesini yalnız etkin oturumla sınırlama: kapsam içindeki oturumları sayfalayarak, oturumu açmadan veya değiştirmeden göster. Her satırda küçük dolu/boş hücreler, ölçüm zamanı ve doğrulanabilen birim olsun. Gerçek token kullanımı ve model kapasitesi biliniyorsa kullanılan / kapasiteyi göster; yalnız **kullanılan / bütçe · karakter** mevcutsa ayrı adlandır. Ölçülmemiş değer, gerçek sıfır, yükleme ve hata aynı görünmesin.

- **W5** — Composer ve boş sohbeti aynı içerik alanına bağla `[frontend][ui]` `[x]`
  Gerekçe: `Workspace.tsx`, `ComposerContext.tsx`, `ConversationChrome.tsx` ve yerleşim CSS’inde mesaj, context ve formun iki kenarını ortak iç boşluğa hizala. Boş/tek satırlı composer’ı sığlaştır; çok satır, ekler, gönder/durdur ve onay eylemleri kesilmesin. Boş durumda yalnız logo + “Dragons Agent” kalsın; statik onay notu ve `InAppTip` kısayolu kalksın. Merkezi pencereye değil görünür sohbet alanına göre hesapla; `#approval`, gerçek risk açıklaması ve klavye kısayolları çalışmaya devam etsin.

- **W6** — İki yan panelin sınırlarını ve eylem sırasını netleştir `[frontend][ui]` `[x]`
  Gerekçe: `SidebarSessions.tsx` içinde New birincil, Import ikincil, Search ayrı bir filtre satırı olsun; ton ve boşluk kullan, birleşen çizgileri kaldır. `RightSidebar.tsx` ve inspector yüzeyini de sohbetten sol panel gibi zemin tonuyla ayır; görünür ayırıcı çizgiyi kaldırırken yeniden boyutlandırma tutamacını ve klavye odağını koru.

- **W7** — Modal durumları ve kullanıcı metnini tutarlı yap `[frontend][ui]` `[x]`
  Gerekçe: `SessionConfiguration.tsx` (Model & thinking), profil ve layout diyaloglarında normal/hover/focus-visible/selected/disabled durumlarını aynı tema değişkenlerine bağla. Seçimi renk dışında işaretle; disabled öğe hover’da etkin görünmesin. Uygulama iç yapısını anlatan notları kaldır; kaydetmeden kapanma, yeniden başlatma, izin ve yıkıcı eylem uyarıları kalsın.

- **W8** — Şablon kartında uygulanacak düzeni göster `[frontend][ui]` `[x]`
  Gerekçe: `LayoutEditor.tsx` bugün etiketsiz eşit kutular çiziyor. Hazır ve özel şablon önizlemeleri gerçek `layout.ts::layoutStyle` yerleşim hesabını paylaşsın: sidebar, chat, inspector, terminal yalnız mevcut oldukları hücrelerde adlarıyla görünsün. Örneğin Terminal deck’te terminal alt sıranın **tamamını** kaplamalı. Okunabilir metinsel sıra ve seçili durum da sunulsun.

- **W9** — Kabul: sayıların kaynağını ve gerçek pencereyi doğrula `[backend][frontend][ui]` `[x]`
  Gerekçe: Host testlerinde aynı profilde iki workspace ve aynı adlı projeler dahil, farklı profil hariç; başka workspace verisini görüntülerken oturum açma/yol edinme yok. Ayrıca çok turlu ve eksik usage, yeniden başlatma/tekrar teslim, kapalı öğrenme, bot başlatma hatası, eski/import/fork ve 100’den çok oturumla kapsamı sınayalım. `pnpm test:frontend` ile durumlar, sıralama, boş sohbet, klavye ve şablon etiketlerini; `pnpm test:desktop-e2e` ile açık/koyu tema, değişen aksan, geniş/dar pencere ve panel aç/kapat/resize kombinasyonlarını doğrulayalım. Playwright’ta iki composer kenarı ve chat merkezi hedefinden en fazla 2 CSS px sapsın; tek satır yükseklik eski halinden düşük olsun. Gerçek Electron’da New/Import/Search, profil/Statistics geçişi, modal odak iadesi, şablon-plan uyumu ve sahte sağlayıcıyla gerçek izin ver/reddet akışı geçmeden işi tamamlandı saymayalım.

## API contracts

### W1 — `statistics_read` ve `statistics_contexts` (Electron IPC, salt okunur)

**Girdi:** `{type:"statistics_read"}` veya `{type:"statistics_contexts", cursor?:string}`. `window.dragons.request` ve mevcut gönderen doğrulaması kullanılır. Ek anahtar, gerçek oturum/proje kimliği, profil/yol, dönem veya sayfa boyutu kabul edilmez. Cursor yalnız bir sonraki sayfaya ait opak host tanıtıcısıdır (32 küçük harfli hex, profil/host ömrüne bağlı); kararlı anlık görüntüde yineleme/atlama yok. İlk istek cursor içermez.

**Çıktı:** `src/desktop/statistics-contracts.ts` tel tiplerinin kaynağıdır (`DesktopStatisticsSummary`, `DesktopStatisticsContexts`). Standart `{ok:true,value}` zarfı; `scope:"active_profile"`, ISO UTC `asOf/since`. Her metriğin `complete|partial|unavailable` durumu var; ölçülemeyen `null`, ölçülen sıfır `0`. Dört sıralama en çok 5 satır; azalan sayım, eşitlikte kararlı etiket/kimlik sırası. `models` tamamlanmış çalışma, `skills` doğrulanmış dahil edilme, `bots` başarılı oturum başlatma, `projectTokens/totalTokens` bildirilen token. `activity` en çok son 90 yerel takvim günü, IANA saat dilimi, `YYYY-MM-DD`; bilinmeyen gün `null`. Tarihsel kapsama, ölçüm başlangıcından önce uzanmaz.

**Oturumlar:** Sayfa başına en çok 25, son ölçümden eskiye, eşitlikte sabit sıra; son sayfada `nextCursor:null`. Profildeki oturumun yalnız görüntüleme takma adı ve zaman damgalı ölçümü taşınır; örneğin `Session · 3F2A`, gerçek oturum kimliği değil. Token kullanılan/maksimum ancak aynı zamana ve modele ait iki kanıtla; aksi halde doğrulanmış karakter çifti veya `unavailable`. Tarihi olmayan ölçümü bugüne mal etme. `runtime.status` başka workspace oturumu için çağrılmaz. Proje satırında açıkça belirlenmiş güvenli kısa ad veya opak yerel takma ad; hiçbir satırda klasör, sohbet başlığı/mesajı, kalıcı dosya/oturum kimliği veya gezinme/işlem yetkisi yok. Çıktı alanlarını host izin listesiyle projekte edip doğrula; sayılar sonlu, güvenli ve negatif olmayan tamsayı; her yanıt ≤64 KiB.

**Hatalar:** `INVALID_MESSAGE` yanlış şema/cursor biçimi veya hizmet bağlı değil; `STALE_SESSION` süresi geçmiş/yabancı cursor (ilk sayfadan yeniden başla, kayıt varlığını açıklama); `CLOSED` kapatılan host/istek; `RUNTIME_ERROR` doğrulama/depolama hatası (ham hata veya yol gönderme). Veri yokluğu hata değil, metrik kapsamıdır.

### Notes/risks for next role:

- `src/profiles.ts::getDragonsProfilePaths` her profile ayrı `sessionDirectory` verir; default’un dizini eski konumundadır. `src/desktop/host.ts` bu seçimi kompozisyonda yapar. Ölçüm dizinini **yalnız bu profilin** köküne doğrudan bağla; üst dizini rekürsif gezme (default altında diğer profiller olabilir), workspace ağaçlarını açma. Tüm bağlı üreticiler aynı profil sayacını kullanmalı; gözlenmeyen CLI/diğer üretici veya eski kayıtlar tam sayılmaz. Çapraz süreç güncelleme, süre/iş/GÇ sınırı ve bozuk/symlink kaydı testleri gerekli.
- `SessionStore.list()` sınırsız dosya yükleyebilir; `searchSnapshot(workspace)` ve `session_list` ise kapsamı daraltır. Hiçbiri profil özeti olarak kullanılmamalı. Güncel ve geçmiş session context için profil içi sınırlı metadata indeksi/projeksiyonu kullan; eski kayıt ölçümü kanıtlanamıyorsa satır ölçülmedi, indeks eksikse sayfa kısmi. Bu okumalar resume, workspace switch, dosya önizleme veya transkript yetkisi vermez.
- `DesktopCommand` ve `DesktopLocalControls.statistics` tipleri hazır. Çalışır IPC **açılmadı**: backend W2/W3 ile exact decoder, host projeksiyonu, cursor yaşam döngüsü, `close` sonrası yayın engeli ve dispatch’i birlikte bağlasın. Renderer aynı sözleşmeyi tüketsin; ayrı kanal açılmasın. W1 işareti sözleşme teslimidir, runtime kabulü değildir.

## Backend

### W2 — Tamamlanan çalışmanın kanıtı

- `src/profile-usage.ts`, `src/runtime.ts`, `src/cli.ts`: profilin gerçek oturum deposuna kaydedilen çalışmayı tamamlanma sınırında bir kez yaz. Modeli kalıcı fallback kimliğinden, günü host saat diliminden al. Kopyalanan geçmişi tarama.
- `src/desktop/{host,bot-service,statistics-service}.ts`: yalnız başarıyla açılan bot oturumunu kaydet. Skill seçimini sayma; açık öğrenmenin sakladığı dahil edilme kanıtını profil çapında bir kere oku. Yeni sayaç öğrenmeyi açmaz.
- Sözleşme sapması: yok. Oturum etiketi tek yönlü, adreslenemez bir takma ad; karakter ölçümü kalıcı kayıt anına ait, canlı token kapasitesi değil.

### W3 — Bildirilen tokenlar ve tüm ölçülen projeler

- `src/agent.ts`, `src/provider/{openai,codex,anthropic,builtins}.ts`: tamamlanmış her ayrı ana model yanıtını izle; akış parçalarını toplama. Anthropic toplamını yalnız normal girdi, cache oluşturma/okuma ve çıktı ayrı ayrı doğrulanırsa türet. Yokluk ile bildirilen sıfır farklıdır.
- `src/desktop/{statistics-contracts,bridge,statistics-service}.ts`: mevcut `dragons:request` üzerinde `statistics_read`, `statistics_contexts` ve `statistics_projects` salt okunur. Kaydın proje anahtarı çalışma sırasındaki workspace + proje klasöründen; atanmamış tüketim yalnız genel toplamda.
- **Ek sözleşme:** `{type:"statistics_projects", cursor?:string}` → `{version:1,scope:"active_profile",asOf,projects:StatisticsInventory<StatisticsProject[]>,nextCursor:string|null}`. Özet `projectTokens` en çok **5**, ayrı liste **bilinen proje üyeliklerini** ve kalmış kullanım kayıtlarını 25’lik sayfalarla verir; ölçüm yoksa `count:null` (R1 onarımı aşağıda). Yol, oturum kimliği, profil seçici veya yeni işlem yetkisi yok.

### W9 — Host kabulü

- `tests/desktop/desktop-statistics.test.mjs`, `tests/desktop/desktop-fallback-runtime.test.mjs`, `tests/provider/{openai,codex,anthropic,local}.test.ts`: `pnpm --config.verify-deps-before-run=false run build:tests` ardından iki `.mjs` ve dört derlenmiş sağlayıcı test dosyası: **59/59 geçti**. Geçici profiller ve sahte sağlayıcı kullanıldı.
- Kanıt: aynı adlı projeli iki workspace ve başka profil; çok turlu/eksik/sıfır usage; fallback/başarısız çalışma; yeniden açma, eşzamanlı süreç ve tekrar kayıt; etkileşimli CLI → seçili profilde Desktop; bayt sınırında eski kaydın silinmesi ve tekrarının reddi; gerçek snapshot, prefix ve tam geçmiş branch işleminde artış olmaması, yeni turda artış; sonradan taşıma; kapalı ve açık öğrenme; başarısız bot; bozuk/symlink sayaç; eski/kopya içerik okunmadan 112 oturum ve 31 proje; geçersizleşen cursor/istek ve kapanış. Renderer, gerçek sağlayıcı ve Electron E2E bu doğrulamaya dahil değil; W9 açık.

### Notes/risks for next role:

- `partial` **ömür boyu toplam değil**. `since` en eski eldeki ölçüm, gerçek başlangıç tarihi değil. Kanıtsız eski kullanım ve ölçülmeyen gün `null`; eksik değerleri `0` yapma. Tokenlar fatura değil: tamamlanmış yerel ana çalışma yanıtları; oturumsuz komut, bağımsız/uzak iş ve iç alt ajan tüketimi için tamlık iddiası yok.
- Sayaç 3.072 olay/2 MiB; skill kanıtı kendi saklama kurallarına bağlı. Context listesi ilk 8.192 dizin girişini inceler, yalnız dosya adlarından takma ad üretir, başka workspace oturumunu açmaz. Eski ölçüm yoksa satır `unavailable`; çalışma anındaki karakter bütçesini token diye gösterme.
- Her iki liste ilk istekte cursorsuzdur. Cursor tek kullanımlık, türe/host’a bağlı, 5 dakika geçerli; en çok 8 bekleyen cursor/tür ve 4 eşzamanlı okuma. `STALE_SESSION` → ilk sayfadan yeniden başla. Profil/workspace/bağlı oturum değişince eski görünümü bırak.
- Sayaç atomik rename ve süreçler arası kilit kullanır; yazım hatası, kesinti veya yetim kilit konuşmayı geri almaz. Tam geçmiş, eski kayıtları yeniden kurma, crash sonrası hatasız teslim veya canlı sağlayıcı kabulü garanti edilmez.

## Frontend

### W4 — Etkin profil istatistikleri

- `desktop/src/{NavigationRail,App,Shell,ShellPanels,Workspace,Statistics}.tsx`, `presentation.ts`, `navigation-rail.css`, `statistics.css`: Statistics, rail ve komut menüsünden açılan React workspace görünümüdür. Profil menüsü mevcut davranışını korur; simge tema aksanını kullanır. Sohbet ve gerçek onay denetimleri yerlerinde kalır. Escape veya **Back to chat** taslağı ve bağlı oturumu koruyarak odağı composer’a verir.
- `desktop/src/statistics-read.ts`: var olan `window.dragons.request` üzerinden yalnız `statistics_read`, `statistics_projects` ve `statistics_contexts`. Özet, dört ilk-beş sıralaması, bildirilen tokenlar ve host’un yerel takviminde 90 güne kadar aktivite içerir. Proje ve oturum listeleri ayrı isteklerdir: ilkinde cursor yok, sonrakinde yalnız host’un verdiği cursor var. Bileşen liste başına tek sayfa tutar (en çok 25 satır); son sayfaya kadar ilerlenebilir. `STALE_SESSION` sayfayı bir kez cursorsuz yeniden başlatır. Başka hata veya geçersiz yanıt yeniden deneme sunar, ham hata göstermez.
- `desktop/src/workspace-route.ts`, `ImportedHistory.tsx`: tutulan workspace içinde özel okuyucular aynı görünür rota sınırını paylaşır. Sonuç ve cursor React durumundadır; kalıcı depoya veya ortak sorgu önbelleğine yazılmaz. Profil değişikliği, oturum bağlama/sıfırlama, kapanış ve görünümden çıkışta eski yanıtlar kullanılmaz. Oturum satırları yalnız metindir; etiketten dosya yolu veya oturum açma eylemi türetilmez.
- Hücrelerde odak/işaretleme günü ve sayıyı metinle de gösterir. Kanıtsız gün, ölçülen sıfır ve kısmi tarihçe ayrıdır. Bağlam satırında ölçüm zamanı ve gerçek birim görünür: karakter **uygulama bütçesi**, token **model kapasitesi**. Sözleşmeden sapma veya yeni HTTP uç noktası yok.

### Doğrulama

- `pnpm --config.verify-deps-before-run=false run test:frontend tests/frontend/statistics.test.tsx tests/frontend/navigation.test.tsx tests/frontend/imported-history-routing.test.tsx` — **22/22** geçti. 31 projeye erişim, iki tür cursor yenilemesi, yükleme/hata/boş sonuç, sayfa ve zaman damgaları, null/sıfır, birimler, klavye odağı ve eski yanıtların bırakılması sınandı.
- `pnpm --config.verify-deps-before-run=false run desktop:typecheck` ve `pnpm --config.verify-deps-before-run=false run build:desktop-ui` geçti. Vite paket boyutu uyarısı verdi.
- `pnpm --config.verify-deps-before-run=false exec playwright test --config desktop/playwright.config.ts statistics.spec.ts` — **1/1** geçti. Gerçek Electron, paketli giriş yolu, sandbox/preload ve host; geçici profilde iki workspace için 26 ölçüm: toplam 26, 25+1 proje, klavyeyle açma ve taslağa odakla dönüş. Veri yerel fixture’dan; canlı sağlayıcı kullanılmadı.

### Notes/risks for next role:

- W4 işlevsel kabulü tamam. UI/UX rolü W9’da açık/koyu ve özel aksan kontrastını, dar pencereyi, sağ/sol panel kombinasyonlarını ve gerçek izin ver/reddet akışını birlikte doğrulasın. Bu W4 teslimi tüm masaüstü testleri, canlı sağlayıcı veya sürüm kabulü değildir; W9 açık kalır.

## UI/UX

### W5 — Sohbet geometrisi ve composer

- `Workspace.tsx` sohbet alanının gerçek scrollbar genişliğini izliyor; overlay scrollbar için ek boşluk bırakmıyor. macOS Electron test süreci klasik scrollbar ile açıldı; test önce gutter’ın sıfırdan büyük olduğunu, sonra mesaj, dosya referansı ve formun iki kenarının en fazla **2 CSS px** ayrıldığını doğruladı. CSP veya kullanıcının sistem tercihleri değiştirilmedi.
- 640, 900 ve 1680 px pencerelerde logo ve “Dragons Agent” görünür sohbet alanında ortalı (iki eksende ≤2 px). Inspector açılınca, klavyeyle genişliği değişince ve sol panel kapanınca merkez korundu. Tek satır alanı önceki kompakt 56 px’den kısa; üç satırla büyüyor. Dosya referansı kaldırma, gönderme/durdurma ve gerçek WRITE onayının izin/ret yolları geçti.

### W6 — Oturumlar ve sağ panel

- Electron’da New, Import ve ayrı Search satırı; oturum filtresi, uzun başlık ve işlem düğmesi sınandı. Inspector’ın zemini sol panelle aynı tonda, sohbetten farklı; sol kenarda ayırıcı çizgi yok. Aç/kapat, klavyeyle resize, sürükleme ve sıfırlama çalışıyor.

### W7 — Model seçici, diyaloglar ve odak

- Model seçici `/reasoning` sonucu gelmeden yeni seçenekleri yayımlıyordu. Metadata ve durum yanıtı aynı oturuma aitse birlikte yayımlanıyor; eski yanıt bırakılıyor, geçerli okuma hatası kullanıcıya bildiriliyor. Tek başına kırmızı olan `discards late reasoning` testi değiştirilmedi ve tam frontend koşusunda geçti.
- Açık/koyu temada model düğmesi hover’ı, Model & thinking alan odağı, Tab ile diyalogda kalma, devre dışı Apply’ın hover’da değişmemesi ve kapatınca odağın tetikleyiciye dönmesi sınandı. Profil oluşturma metni kısaltıldı; onay/durum uyarıları korundu. Gerçek pencerede profil ve layout diyalogları açılıp kapatıldı.

### W8 — Yerleşim kartları

- Hazır ve özel kartlar gerçek yerleşim hesabını, panel adlarını ve metinsel sırayı kullanıyor. `Terminal deck` için hem kartta hem uygulanan pencerede Terminal’in Sessions ve Chat’in altında iki sütunun tamamını kapladığı iki kenardan ölçüldü (<1 px). Seçili düğme durumu, özel düzenin sıralanıp kaydedilmesi ve odağın Layout editor’a dönüşü doğrulandı.

### W9 — Son kabul

- `pnpm --config.verify-deps-before-run=false run desktop:typecheck` geçti. Aynı kodla `run test:frontend`: **43 dosya, 490/490**; `run test:desktop-e2e`: **22/22**. Electron komutu üretim derlemesini de yaptı. Değişmeyen host testleri yeniden çalıştırılmadı; ayrı **59/59** kanıtı Backend bölümünde.
- Statistics’in nokta matrisi iki farklı güne yazılan gerçek yerel ölçümlerle sınandı: haftalar sütunlara ayrılıyor; gün odağı sayı/tarihi açıklıyor, Home ilk güne dönüyor. Etkin profilin iki workspace’inde 26 proje 25+1 sayfada; ilk sürümde ekran ölçümü olmayan projeleri dışlıyordu; R1 onarımı bu davranışın yerine geçti. Dark/Dragon ve Light/Nous’ta görünür metin ve klavye odağı kontrastı sınandı. Chat’e dönünce gönderilmemiş taslak ve giriş odağı korundu.

### Notes/risks for next role:

- W5–W9 için açık test engeli yok. Sıradaki adım bağımsız reviewer; bu bölüm inceleme kararı veya sürüm onayı değildir. Testler macOS Electron, geçici profiller ve sahte sağlayıcıyla yapıldı; canlı hesap, imzalı/kurulmuş paket ve Windows/Linux kabulü kapsam dışı. Vite 500 kB üzeri chunk uyarısı verdi; derleme başarılı.

## R1/R2 onarımı — bağımsız yeniden inceleme öncesi

- **R1:** Host `statistics_projects` için iki ayrı kaynak kullanır: bu profilin kayıtlı oturumlarındaki güncel `desktop.organization.project` ve çalışma anındaki proje atfını taşıyan saklanan olaylar. Workspace/klasör yalnız anahtar türetmekte kullanılır; dosya yolu olarak açılmaz. Aynı adlı farklı workspace projeleri ayrıdır. Envanterde `count:null` ölçülmedi, `count:0` bildirilen sıfır demektir. İlk beş ve genel toplam hâlâ yalnız sayısal token kanıtındandır; eski üyeliğe tüketim eklenmez.
- **R2:** `StatisticsInventory<T>` satırları korurken `coverage:"partial",since:null` dönebilir. `asOf` okuma zamanıdır, `since` değildir. Her iki sayfa ilk ölçüm yokken tarih göstermiyor. Renderer doğrulayıcısı tarihsiz sayısal ölçümü reddeder. **Known projects** açıklaması atamayı ve ölçümü ayırır.
- `src/desktop/statistics-memberships.ts`, `statistics-service.ts`, `statistics-contracts.ts`, `host.ts`, `src/session-store.ts`, `src/profile-usage.ts`: oturum deposunun üretim doğrulaması, dosya-adı/kimlik eşleşmesi, tek bağlantılı normal dosya, kanonik profil dizini, bloklamayan/no-follow açılış ve okumadan sonra kimlik/boyut/zaman denetimi. Eski format dönüştürülmez. İlk sayfa en çok 8.192 giriş / 4.096 aday / dosya başına 2 MiB / toplam 32 MiB inceler. Değişmemiş dosyanın kimliği ve güvenli etiketi host ömründe sınırlı olarak tutulur; transcript veya klasör tutulmaz. Büyük/okunamayan/sınır ötesi kayıtlar eksik olabilir; bu bir tamlık garantisi değildir.
- `desktop/src/{Statistics.tsx,statistics-read.ts}`, `tests/desktop/desktop-statistics.test.mjs`, `tests/frontend/{statistics.test.tsx,e2e/statistics.spec.ts}`: tekrar okumada tarihsiz envanter, geçerli eski atamalar, başka workspace/profil, silinen üyelik, 25 üzeri sayfalama, `null` ile gerçek sıfır, dosya/kimlik bozulması ve üretim IPC üzerinden gerçek pencere görünümü için regresyonlar.

### Son düzeltme ve macOS testleri

- `session-project-memberships.ts` artık yeni proje atamasını profil kataloğuna alıyor. Katalogdaki aday etiket, kalıcı oturumun sabit uzunluktaki başlığıyla eşleşmeden gösterilmiyor. Böylece yeni atanan 2 MiB üstü oturum için transkript tarama sınırını yükseltmek gerekmiyor. Eski, katalogsuz kayıtların tarama sınırları değişmedi.
- Son host okuma kuyruğu değişikliğinden sonra `desktop:typecheck`, `build:tests`, tam frontend (**492/492**) ve tam macOS Electron (**22/22**) geçti. Daha önce başarısız olan `snapshot-fork.test.tsx` bu tam frontend koşusunda geçti; bu, olası zamanlama dalgalanmasını dışlamaz.
- 32 test dosyasında **306/306** host, sağlayıcı, oturum, öğrenme ve CLI testi kanonik profil scratch dizini `TMPDIR` olarak verilince geçti. macOS’un `/var/folders` geçici yoluyla ilk koşuda 13 CLI snapshot testi `UNAVAILABLE` döndü; aynı 15 testlik CLI dosyası kanonik `TMPDIR` ile **15/15** geçti. Canlı sağlayıcı veya platform sürüm kabulü yapılmadı.

### Eşzamanlı taşıma ve okuma ömrü — onarım kanıtı

- İki hostlu regresyonlar taşıma ve ilk katalog yayını sırasında eski kodun başarılı ama boş sayfa döndürdüğünü gösterdi. Başlıklar ve eski kayıtlar tarandıktan sonra katalog kimliği yeniden doğrulanıyor. Değiştiğinde istek hata dönüyor; sonraki istek yalnız yeni projeyi `count:null` ile getiriyor. Tarama sınırları artırılmadı.
- Özet ve proje istekleri artık iki okuma da tamamlanmadan kuyruktaki yerini bırakmıyor. Eski kod üç regresyonda dört yerine yedi okuma başlattı. Son durumda iki hata yönü, bekleyenlerin sırası, geçersizleştirme ve kapatma dahil dört kuyruk testi geçti.
- `build:tests`, `desktop:typecheck`, 33 dosyada **312/312** host/sağlayıcı/oturum/CLI testi, **22/22** macOS Electron ve **492/492** frontend testi geçti. İlk frontend koşusunda snapshot test verisi, oluşturulma ve bitiş anlarını iki ayrı saat okumasından aldığından izin verilen TTL’yi aşabiliyordu. Test verisi üretimdeki gibi tek saat okumasına bağlandı; ürünün süre doğrulaması değişmedi.

## Review

İncelenen sürüm: `main`, `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c` üzerindeki çalışma ağacı (izlenmeyen Statistics kaynak ve testleri dahil). Aşağıdaki üç engel mevcut uygulamada yeniden üretildi.

### W1 — Profil kapsamı ve ölçüm zamanı: NEEDS-FIX

- **BLOCKING R1 — Proje üyeliği token ölçümüne bağlanmış.** Aynı geçici profilde A ve B workspace’lerini açtım. A’da yeni oturumu var olan `P` klasörüne `session_organize` ile atamak başarılı oldu. Hiç çalıştırmadan B’den `statistics_projects` okuyunca `{coverage:"unavailable",since:null,value:null}` döndü: bilinen P için satır yok. `src/desktop/session-service.ts:126–142` üyeliği oturumun organizasyonuna yazar; `desktop/src/SidebarSessions.tsx:94–101` grupları oturumlardan kurar. Profil yollarında (`src/profiles.ts:52–64`), host bileşiminde veya üretim kodunda ayrı bir profil proje sicili bulunmadı. `src/desktop/statistics-service.ts:24–31,93–97` sayfaları yalnız sayısal tokenlı olaylardan çıkarır. Ölçülmemiş proje, mevcut olmayan projeyle aynı sonucu veriyor.
- **Onarım:** Host’ta profil kapsamlı, sınırlı bir proje envanterini kullanım defterinden ayrı tutun; mevcut güvenilir organizasyon metadatasını da kapsayın. Ölçülen tarihsel atıfları taşımadan envanterle birleştirin. Tüm-projeler satırı sayısal toplam **veya** `ölçülmedi` taşımalı (`src/desktop/statistics-contracts.ts:35–37` bugün yalnız `StatisticsRank` kabul ediyor). İlk beş ve genel toplam yalnız bildirilen tüketimden hesaplanmalı. Renderer’a yol ya da bağlanılabilir kimlik vermeyin.
- **BLOCKING R2 — Ölçülmemiş oturumlarda okuma anı kanıt başlangıcı gibi gösteriliyor.** Yukarıdaki yeni oturum için B’den iki `statistics_contexts` okuması yaptım. Tek satırda `unit:"unavailable"` vardı; her iki yanıtta `sessions.since === asOf` idi ve arada ölçüm yokken `since` ilerledi. Neden: `src/desktop/statistics-service.ts:111–118` gerçek zaman olmayınca `asOf` kullanıyor; `desktop/src/Statistics.tsx:12–15,70–72` bunu “Earliest evidence” diye sunuyor. Envanterin okunma anı `asOf` olarak kalsın; ölçüm bulunmayan satırları koruyup ölçüm başlangıcını bilinmiyor olarak taşıyın. IPC tipini ve `desktop/src/statistics-read.ts:12–15` doğrulamasını birlikte güncelleyin.
- Üç komutun adları ve istek biçimleri iki uçta uyumlu. Cursor tür/host’a bağlı, tek kullanımlık ve süreli; kapanma ve bağlı oturum değişiminde bekleyen cevap geçersizleşiyor.

### W2 — Başarılı çalışma, bot ve skill sayımı: PASS

- Model ve etkinlik aynı kalıcı başarı olayını kullanıyor; fallback kimliği oturuma yazıldıktan sonra ölçülüyor. Bot sayacı başarılı başlatma sonrasında; skill sayacı oturumdaki seçimlerden değil, profil deposundaki saklanan dahil edilme kanıtlarından geliyor. Saklanmamış dönem için tamlık iddiası yok.

### W3 — Tokenlar ve proje atfı: NEEDS-FIX

- Ayrı ana model yanıtlarının bildirilen toplamı kullanılıyor; aynı çalışma içindeki tekrar, eksik değer ve bildirilen sıfır ayrı işleniyor. Proje çalışma başında yakalanıyor; atanmamış tüketim genel toplamda kalıyor. Defter 3.072 olay/2 MiB ile sınırlı; kilit, atomik değiştirme ve silinen olayların tekrarını reddeden eşik mevcut. **R1** hesaplanabilir toplamdan değil, bu sınırlı defterin ayrıca proje envanteri olarak kullanılmasından doğuyor: bir projenin son ölçümü silinince proje hâlâ atanmış olsa bile listeden düşebilir.

### W4 — Statistics görünümü: NEEDS-FIX

- Dört sıralama, toplam, klavyeyle gezilen takvim ve sayfalı oturum listesi gerçek IPC’ye bağlı. Karakter bütçesi modelin token kapasitesi diye sunulmuyor. Ancak `desktop/src/Statistics.tsx:67–69` ölçülmeyen projeleri açıkça dışlıyor (**R1**); oturum zaman etiketinde **R2** var. Açıklama metni doğru bir envanterin yerini tutmuyor.

### W5 — Composer, merkez ve gerçek onay: PASS

- Boş sohbet ve composer görünür sohbet alanını kullanıyor; klasik scrollbar için gerçek genişlik farkı ölçülüyor. İzin/ret denetimleri korunmuş (`Workspace.tsx:142–145`); workspace sayfası açıkken bekleyen onayı gizlemeyen CSS kuralı mevcut. Geometri ve WRITE izin/ret yolları için önceki Electron kanıtı geçerli.

### W6 — Paneller ve oturum eylemleri: PASS

- New, Import ve Search ayrı işlev ve satırlarda. Sağ panel tonla ayrılıyor; klavye ve sürükleme ile yeniden boyutlandırma korunmuş. İncelenen kaynak ve pencere testlerinde bu maddeye ait engel yok.

### W7 — Diyalog odağı: NEEDS-FIX

- **BLOCKING R3 — New profile fareyle iptal edilince odak kayboluyor.** İzole gerçek Electron penceresinde profil menüsü → **New profile** → **Cancel** tıklandığında diyalog kapandı; `document.activeElement` `BODY`, profil menüsü kapalıydı. `desktop/src/Shell.tsx:47–53` portaldaki işaretçi olayını dış tıklama sayıp menüyü kapatıyor; `desktop/src/ProfileDialog.tsx:18–22` artık görünmeyen New profile düğmesine odak vermeye çalışıyor. Diyalog açıkken menüyü bu nedenle kapatmayın veya kapanışta görünür profil tetikleyicisine odak verin. Komut hazırlandığında composer’a dönüşü koruyun. `tests/frontend/e2e/desktop.spec.ts:295–309` yalnız Escape ile kapatmayı sınadığı için bu hatayı yakalamıyor.

### W8 — Düzen önizlemeleri: PASS

- Hazır ve özel kartlar `layoutStyle` konumlarını kullanıyor, panel adları ve seçili durum erişilebilir. Terminal deck son hücresinin iki sütuna yayılması kart ve gerçek düzen için aynı kurala bağlı.

### W9 — Kabul senaryoları: NEEDS-FIX

- **R1:** `tests/desktop/desktop-statistics.test.mjs:80–96` sayfaladığı 31 projenin *hepsine* sayısal tüketim yazıyor; `tests/frontend/e2e/statistics.spec.ts:23–24,41–44` ise 26 ölçülü proje oluşturup ölçülmeyenlerin dışlandığı metni doğruluyor. Başka workspace’te atanmış ama hiç çalıştırılmamış proje, yalnız `null` usage alan proje ve gerçek `0` bildiren proje aynı senaryoda ayrılmalı; bilinmeyen satır ilk beşe veya toplama eklenmemeli. Diğer profil dışarıda kalmalı.
- **R2/R3:** Tümü ölçülmemiş oturumların tekrar okumada sahte başlangıç tarihi edinmediğini ve hem fareyle hem klavyeyle modal kapatınca odağın görünür hedefe döndüğünü sınayın.

### Security

- İncelenen Statistics yolunda engelleyici yetki veya veri sızıntısı bulgusu yok. IPC profil/workspace seçici kabul etmiyor; sayfa yanıtları mesaj, devam durumu, mutlak yol veya resume kimliği taşımıyor. Önerilen envanter bu sınırı genişletmemeli. Bu, genel güvenlik denetimi değildir.

### Tests

- Önceki 59/59 host/sağlayıcı, 490/490 frontend ve 22/22 Electron sonuçları yeniden çalıştırılmadı. İnceleme sırasında yalnız yukarıdaki izole host ve Electron karşı örnekleri çalıştırıldı; gerçek hesap kullanılmadı. Geçen testler ölçümlü projeler ve Escape için kanıt, R1–R3 için değil.
- **NOTE:** Context envanteri ilk 8.192 dizin girişiyle sınırlı (`src/desktop/statistics-service.ts:106–108`); `partial` ömür boyu veya eksiksiz envanter garantisi değildir.

### Overall sign-off: REJECTED

Ölçümsüz projeler listelenmeden, kanıtsız başlangıç tarihi kaldırılmadan ve profil diyaloğunun odak dönüşü düzeltilmeden kapsam kabul edilemez.

### Bağımsız yeniden inceleme — R1–R3

**Kesit:** `main` / `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c`, çalışma ağacı; SHA-256 ön ekleri: `statistics-memberships.ts` `575befecd78c`, `statistics-service.ts` `38e40632523f`, `statistics-contracts.ts` `16a4e9b59615`, `statistics-read.ts` `644f28e36cf6`, `Statistics.tsx` `1c6043895e81`, `Shell.tsx` `37b23d83d05b`, `ProfileDialog.tsx` `f7bfd17698d8`. İlgili kaynak ve testlerin parmak izleri inceleme başı ve sonunda aynıydı. Yukarıdaki ilk karar tarihçe olarak bırakıldı.

- **R1 — NEEDS-FIX (ilk örnek düzeldi, güncel üyelik hâlâ kaybolabiliyor).** Küçük, hiç çalıştırılmamış oturumun A workspace’indeki ataması B’den `count:null` olarak görüldü. Geçici tek oturumlu bir profilde, aynı oturuma geçerli mesajlar yazıp boyutu 2.164.166 bayta çıkardım. Ardından A’nın gerçek `session_organize` komutu `true` döndü; `SessionStore.load()` yeni proje adını doğruladı. B’de yeni `statistics_projects` isteği **`projects:{coverage:"unavailable",since:null,value:null},nextCursor:null`** döndürdü. Context envanteri aynı oturumu hâlâ görüyordu. Bu eski veya bozuk bir kaydı geri doldurma sorunu değil: *şimdi başarıyla kaydedilen* üyelik, ilgisiz sohbet metninin boyutu yüzünden yok oluyor.
- **Neden ve onarım:** `src/desktop/session-service.ts:126–142` atamayı yalnız oturum belgesine yazar. `src/desktop/statistics-memberships.ts:29–45` 2 MiB üzerini önbelleğe dahi bakmadan atlar; `src/desktop/statistics-service.ts:96–110` boş taramayı ancak saklanan bir run olayı varsa tamamlar. UI büyük kayıtların atlanabileceğini doğru açıklıyor; bu, güncel ve doğrulanmış projelerin tamamı gereksinimini karşılamıyor. Boyut sınırını kaldırmayın. Başarılı üyelik değişikliklerine bağlı, transkriptten bağımsız ve sayfalanabilir profil metadatası kullanın; kaldırma/yeniden atama ile yeniden başlatmayı da kapsayın. Mevcut sınırlı tarama eski kayıtlar için kısmi kaynak olarak kalabilir. 2 MiB üstü **geçerli, sonradan atanan** oturum için diğer workspace’ten `count:null` satırını ve toplam/sıralamaya eklenmediğini doğrulayan regresyon ekleyin.
- **R2 — PASS.** İki ardışık okumada tümü ölçülmemiş oturum satırları korundu ve `sessions.since` ikisinde de `null` kaldı. `asOf` okuma zamanı olarak ayrı. `statistics-read.ts:16–28` tarihsiz sayısal proje ölçümünü kabul etmiyor. Geçerli fixture’da bildirilen `0`, eksik `null` ve pozitif `12` ayrı; ilk beş `[12,0]`, toplam `12`. Tarihsiz envanter UI’da “No retained measurement date” diyor.
- **R3 — PASS.** İzole macOS Electron penceresinde fareyle **Cancel** ve **×**, klavyeyle **Escape** ayrı ayrı denendi. Üçünde de görünür **New profile** düğmesi odaktaydı; **Prepare create command** ise gönderilmemiş taslağı koruyarak odağı composer’a verdi.
- **Sınırlar ve kanıt:** İki hedefli host regresyonu geçti (2/2): yeniden başlatma/üyelik/sayfalama ve uygunsuz kayıtları dışlama. Yanıtlarda diğer profilin üyeliği, mutlak yol, oturum kimliği veya özel başlık görünmedi. Ayrı geçici dizin denemesinde bağlı oturum dizini `RUNTIME_ERROR` ile reddedildi. Girdi başına 2 MiB, toplam 32 MiB ve dizin/adet sınırları kaynakta doğrulandı; bu sınırlar bir tamlık garantisi değildir. Gerçek kullanıcı verisi kullanılmadı; tam derleme ve genel test kapıları bu incelemede tekrarlanmadı.

**Yeniden inceleme kararı: REJECTED — yalnız R1 açık.**

### R1 — katalog ve okuma kuyruğu için son bağımsız inceleme

**Kesit:** `main` / `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c`; SHA-256 ön ekleri: `session-project-memberships.ts` `ae160223ffd7`, `session-store.ts` `61f14ee23b88`, `statistics-memberships.ts` `f4decd55b449`, `statistics-service.ts` `513369575034`, host testi `1555fc1351a2`. İncelenen kaynak ve testlerin parmak izleri denemeler boyunca değişmedi.

- **Önceki 2 MiB engeli giderildi.** Geçerli oturum dosyasını atamadan hemen önce tam **2.164.166 bayt** yaptım. A’da başarılı atamadan sonra B’nin gerçek IPC yanıtında bir proje vardı: `coverage:"partial", since:null, count:null`; diğer profilde satır yoktu. Taşımadan sonra yeniden açılan host yeni projeyi gördü. Üç hedefli regresyon geçti (3/3): sayfalı üyelikler ve yeniden açılış; büyük oturumda atama, başarısız rename/kilit, güncelleme, kaldırma ve silme; değiştirilmiş/bağlı katalog. Ek denemede temizlik kilidini dolu tuttuğumda kaldırma ve silme başarılı oldu; diskte kalan eski katalog satırı IPC’de yeniden belirmedi. Katalog yereldir; oturum kimliği, transkript veya mutlak yol proje yanıtına çıkmadı. 4.096 satır/2 MiB katalog sınırı ve sabit uzunlukta başlık okuması kaynakta doğrulandı; eski kayıtlara eksiksiz kapsama atfedilmedi.
- **Engel 1 — taşımayla çakışan okuma hiç var olmamış bir boş envanter döndürüyor.** Tek büyük oturum Assigned projesindeyken B’de `statistics_projects` başlattım. Katalog okunduktan sonra, oturum başlığı okunmadan önce A’nın gerçek `session_organize` komutuyla oturumu Moved projesine taşıdım. Her iki atama da başarılıydı, arada atamasız durum yoktu. B’nin bekleyen okuması başarıyla `coverage:"unavailable", value:null, nextCursor:null` döndü; bir sonraki okuma Moved satırını döndürdü. `src/session-project-memberships.ts:71–81` eski aday listesiyle yeni başlığı eşleştiriyor ve katalog sürümünü yeniden doğrulamıyor; `src/desktop/statistics-memberships.ts:39–45` büyük oturumu yedek taramadan alamıyor. **Onarım:** başlıklar okunduktan sonra aynı katalog sürümüne bağlı kalındığını doğrulayın. Değişiklikte sınırlı sayıda yeniden okuyun veya açık bir yeniden-deneme hatası dönün; başarılı bir boş sayfa dönmeyin. Bu iki hostlu sıralamayı regresyona ekleyin.
- **Engel 2 — hata yolunda dört etkin okuma sınırı korunmuyor.** Normal durumda dört okuma çalıştı, üçü bekledi, sekizinci reddedildi; geçersizleştirme yedi eski isteğin de sonuç yayımlamasını engelledi. Fakat `src/desktop/statistics-service.ts:72–81,105–108` içinde `Promise.all` ilk hatada döndüğü için `finally`, kardeş okuma bitmeden yeri boşaltıyor. Bozuk sentetik katalog ve tamamlanması denetlenen `usage.read` ile art arda beş proje isteği hata döndürdükten sonra **beş defter okuması hâlâ bekliyordu**. Özet okuması da aynı kalıbı kullanıyor (`:85–86`). Bu, eski verinin arayüze sızması değil, host’un eşzamanlı iş sınırının aşılmasıdır. **Onarım:** her iki dal da sonlanana veya iptal edilip durana kadar yeri bırakmayın. Hatalı dal + geciken kardeş ile sıra, geçersizleştirme ve kapanışı test edin.

**Kapsam kararı: REJECTED.** İlk büyük-oturum karşı örneği kapandı; eşzamanlı taşımada katalog tutarlılığı ve hata yolunda kuyruk ömrü açık. Yalnız geçici sentetik verilerle hedefli host testleri ve denemeler çalıştırıldı. Tam kapılar, Electron ve diğer platformlar bu son incelemede tekrarlanmadı.

### Son iki engelin bağımsız yeniden incelemesi — PASS

`main` / `470aa97313db3dcbaa68e8f5c1deae53e02cbc4c`. İnceleme başında ve sonunda aynı SHA-256 ön ekleri doğrulandı: `session-project-memberships.ts` `fb8ad50a`, `statistics-memberships.ts` `5598a8d9`, `statistics-service.ts` `51289c0f`, `desktop-statistics.test.mjs` `f1a05ae5`, `statistics-queue.test.mjs` `c66e2b35`.

- **Katalog tutarlılığı — PASS.** Okuyucu katalog dosyasının okunan sürümünü (başlangıçta yoksa bu bilgiyi) saklıyor; başlıklar ve eski kayıtlar tarandıktan sonra sürümü yeniden doğruluyor. Arada katalog yayımlanmış veya değiştirilmişse eksik sayfa yerine hata dönüyor (`src/session-project-memberships.ts:77–93`, `src/desktop/statistics-memberships.ts:66–68`). İki ayrı çalışma alanındaki gerçek hostlarla, 2 MiB üzerindeki bir oturumun taşınması ve ilk ataması ayrı ayrı okumanın ortasına yerleştirildi. Hiçbirinde başarılı boş sayfa dönmedi; sonraki IPC okuması yalnız yeni projeyi, `count:null` ve `since:null` ile verdi. Hata yolunda köprü ayrıntı sızdırmadan `RUNTIME_ERROR` döndürebilir; otomatik yeniden deneme varsayılmadı.
- **Kuyruk ömrü — PASS.** Proje ve özet okuması iki dal da sonuçlanana kadar yeri bırakmıyor (`src/desktop/statistics-service.ts:40–46,80–95,113–116`). Defter hatasıyla süren üyelik taraması, bozuk katalogla bekleyen defter ve özet hatasıyla bekleyen defter ayrı ayrı sınandı. Dört istek çalışırken üçü bekledi, sekizincisi reddedildi. Geçersizleştirme bekleyenleri düşürdü; yeni istek ancak eski etkin okuma bitince başladı. Kapanıştan sonra yeni iş alınmadı. Köprü düzeyinde de eski yanıtlar `STALE_SESSION` / `CLOSED` oldu.

**Kanıt ve sınır:** `tests/desktop/desktop-statistics.test.mjs` ve `tests/desktop/statistics-queue.test.mjs` içinden seçilen **8/8 test geçti**. Geçici sentetik veriler ve mevcut derleme çıktısı kullanıldı; çıktıda iki onarımın da bulunduğu denetlendi. Bu karar yalnız yukarıdaki iki engeli kapatır; tam derleme, genel testler ve platform kabulü bu incelemenin kapsamında değildir.
