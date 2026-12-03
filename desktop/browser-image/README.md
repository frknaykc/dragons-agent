# Apple Silicon izole Chromium image — geliştirme durumu

Mac arm64 / Docker Desktop 4.90.0 (2026-10-15). Dockerfile yalnız seçili `desktop/` dosyalarını içeren Dockerfile-specific ignore kullanır; build context kaynak çalışma alanını veya sır dosyalarını image'e taşımaz. Gerçek izinli `example.com` gezinme/okuma akışı bir canlı Docker denemesinde geçti, önceki denemede CDP erken kapandı; form eylemleri ve kurulu uygulama kabulü ayrıca doğrulanmalıdır. Hassas screenshot bu sürücüde fail-closed.

## Kaynak ve derleme

Mac arm64 / Docker Desktop 4.90.0, 2026-10-15:

```sh
docker build --pull=false --platform linux/arm64 -f desktop/browser-image/Dockerfile -t dragons-browser:chromium-155-arm64 .
```

Base `node:22-bookworm` yerel arm64 image digest'i Dockerfile `FROM` içinde sabit: `sha256:363e1587494626837fa7f9a23bdb453d13b0ff3c67c705c2805cfc69c2d2fad7`. Debian security deposundan `chromium=155.0.8059.39-1~deb12u1` arm64 `.deb` dosyası SHA-256 `924331300fec8182d81fa4a6db3178395b982c0b1c080c5f51a92f78c54b8edf` ile doğrulanıyor. Yerel build image digest'i: `dragons-browser@sha256:6241767325c0e9ab57dc897f8347a5853b728a60dcac2251d2fe99173af44bc0` (yalnız bu makinedeki bu build; yeniden build'de değişebilir). `docker image inspect dragons-browser:chromium-155-arm64 --format '{{.Id}} {{json .RepoDigests}} {{.Architecture}}'` ile denetlenebilir.

Apt indeksleri ve Chromium bağımlılık paketleri sürüm/digest olarak sabit değil; Debian imzalı indeks ve apt checksum doğrulaması var, ancak tarihsel snapshot/provenance/SBOM/attestation yok. `--pull=false` build sırasında base image sürümünün değişmesini engeller, apt ağ erişimini engellemez. Bu nedenle farklı zamanda bit düzeyinde yeniden üretim garanti değildir. Image içinde büyük Node base ve Chromium'un 110 apt bağımlılığı var; minimal saldırı yüzeyi henüz sağlanmadı. Yeni sürüme geçerken Chromium sürümü ve `.deb` SHA-256 yeniden doğrulanmalı.

## Sandbox ve canlı prob

Docker varsayılan seccomp altında kullanıcı namespace'i engellendiğinden Chromium önce `No usable sandbox!` ile çıktı. Artık [Playwright'ın sabitlenmiş seccomp profili](https://github.com/microsoft/playwright/blob/a038fe7e0eb955ef41db53d40a859ce487889b6d/utils/docker/seccomp_profile.json) kullanılır (`seccomp_profile.json` SHA-256 `cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849`). `--cap-drop ALL --cap-add SYS_CHROOT` Chrome userns sandbox aşamasında gerekir. Bu, sıfır capability değildir; SYS_CHROOT yalnız konteyner bağlamında kalır. `--no-sandbox`, `seccomp=unconfined`, `--privileged`, host network veya host mount kullanılmaz.

Güvenli açılışın tek kaynağı `src/isolated-browser-launcher.ts`: digest/arm64 ve seccomp hash doğrulaması, `--network none`, salt-okunur root, non-root kullanıcı, `no-new-privileges`, kaynak sınırları, tmpfs, logsuz stdio ve kapatmada container temizliği. Host dosyası/secret mount'u ve port yayını yok. Stdio köprüsü container loopback'teki proxy trafiğini hostta izin listeli Unix CONNECT proxy'sine iletir. CDP host TCP listener açmadan container loopback'te kalır. Yerel canlı prob gerçek Chromium'un sandbox ile başlatıldığını, CDP WebSocket handshake'ini ve konteyner temizliğini doğruladı. Bu, tarayıcı eylemlerini, tüm ağ ve screenshot güvenliği durumlarını veya kurulu uygulama kabulünü tek başına kanıtlamaz.
