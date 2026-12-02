# macOS Apple Silicon — Faz 6.2 Docker izolasyonu keşfi

Tarih: 2026-10-15. Host: macOS arm64 / Node v22.22.3; Docker Desktop 4.90.0 (238679), Linux arm64 daemon 29.7.2; yerel `node:22-bookworm` arm64 image ID `sha256:363e1587494626837fa7f9a23bdb453d13b0ff3c67c705c2805cfc69c2d2fad7`. Bu bir **tek makinede fizibilite denemesi**, ürün testi veya kurulu uygulama kabulü değildir.

## İzole denemeler

1. Hostta yalnız deneme süresince `~/.hermes/profiles/naxoziwus/cache/scratch/` altında rastgele dizinde Unix soketi dinlendi; `docker run --rm --pull=never --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges --pids-limit=64 --memory=128m --mount type=bind,source=<deneme-dizini>,target=/probe,readonly node:22-bookworm node -e <soket istemcisi>` ile soket açma denendi. Sonuç: konteyner içinde `socket error: ENOTSUP`, exit 4. Docker Desktop'ın bu kurulumunda bind-mounted host Unix soketi bağlantısı **çalışmıyor**; `/probe` mount edildi diye güvenli proxy bağlantısı var sayılamaz.
2. Aynı host soketine, mount kullanmadan, `docker run --rm --pull=never -i --network=none --read-only --user=65534:65534 --cap-drop=ALL --security-opt=no-new-privileges --pids-limit=64 --memory=128m node:22-bookworm node -e <loopback-stdio-deneme>` çalıştırıldı. Konteynerde loopback istemcisi → loopback sunucusu → Docker attach stdio → host Unix soketi tek `PING`/`PONG` alışverişi yaptı. Sonuç: `DIRECT_NETWORK_ENETUNREACH`, `LOOPBACK_STDIO_OK`, exit 0. Deneme süreçleri bitti, geçici soketler/dizinler silindi; hiçbir repo veya kullanıcı verisi konteynere bağlanmadı.

## Karar ve açık güvenlik işleri

- Host tarafından açılmış genel TCP proxy veya host networking kullanılmaz. `--network none` içindeki loopback + sınırlandırılmış Docker stdio bağlantısı bir **taşıma adayıdır**; tek bağlantılı metin alışverişi, CONNECT/HTTPS veya Chromium ağ davranışı için kabul değildir.
- Sonraki uygulama: çoklu bağlantı çerçevelemesi ve geri basıncı; izinli CONNECT hedeflerinin host `src/browser-egress-proxy.ts` sınırından geçirilmesi; Docker süreci/stdio/Unix soketi/oturum iptal ve kaynak bütçelerinin birlikte sahiplenilmesi; proxy bypass, DNS/WebSocket/redirect/Chromium başlangıç trafiği ve CDP yüzeyinin fail-closed denetimi.
- Bundan sonra izole üretim Chromium/CDP sürücüsünün eylem atomikliği, duyarlı DOM/ekran görüntüsü maskelemesi, CLI/Desktop bağlantısı ve macOS kurulu uygulama kabulü gerekir. `ROADMAP.md` 6.2 açık kalır; bu denemeler güvenli tarayıcının tamamlandığı anlamına gelmez.
