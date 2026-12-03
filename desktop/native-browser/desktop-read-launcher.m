// Fixed-purpose macOS GUI launcher. This is NOT a verifier that an arbitrary
// Electron process can invoke on itself. This process starts exactly one image.
#import "launch-identity.h"
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pwd.h>
#include <signal.h>
#include <spawn.h>
#include <sys/event.h>
#include <sys/stat.h>
#include <sys/wait.h>
#ifdef DRAGONS_TAB_CONTROL
#import "../native-tabs/protected-install.h"
#ifndef DRAGONS_LOCAL_GUI_CDHASH
#error Tab control requires an exact production GUI build pin
#endif
#endif

#if defined(DRAGONS_TEST_GUI_CDHASH) && !defined(DRAGONS_TEST_AUTHORITY_PARENT)
#error Synthetic GUI pin requires isolated test rendezvous
#endif
#if defined(DRAGONS_LOCAL_GUI_CDHASH) && (defined(DRAGONS_GUI_TEAM_ID) || defined(DRAGONS_TEST_GUI_CDHASH) || defined(DRAGONS_TEST_AUTHORITY_PARENT))
#error Local sidecar pin is a separate authority mode; do not combine with publisher or test overrides
#endif

static volatile sig_atomic_t stopping;
static void stop(int sig) { stopping = 1; }

static NSString *targetGUI(void) {
#ifdef DRAGONS_LOCAL_GUI_CDHASH
  // Siblings of one trusted stage: neither the launcher nor the helper is
  // added to the app after taking its pin. No runtime-supplied path.
  return launchSibling(@"../../../../Dragons Agent.app/Contents/MacOS/Dragons Agent");
#else
  return launchSibling(@"../../../../../MacOS/Dragons Agent");
#endif
}

static NSString *approvedGUI(void) {
#ifdef DRAGONS_TEST_GUI_CDHASH
  return hashRule(@DRAGONS_TEST_GUI_CDHASH);
#elif defined(DRAGONS_LOCAL_GUI_CDHASH)
  NSString *pin = hashRule(@DRAGONS_LOCAL_GUI_CDHASH);
  return pin ? [pin stringByAppendingString:@" and identifier \"com.dragonsagent.desktop\""] : nil;
#elif defined(DRAGONS_GUI_TEAM_ID)
  NSString *team = @DRAGONS_GUI_TEAM_ID;
  if ([team rangeOfString:@"\\A[A-Z0-9]{10}\\z" options:NSRegularExpressionSearch].location == NSNotFound) return nil;
  return [NSString stringWithFormat:@"anchor apple generic and identifier \"com.dragonsagent.desktop\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \"%@\"", team];
#else
  return nil; // No approved build or publisher. No runtime override.
#endif
}

#ifndef DRAGONS_TEST_GUI_CDHASH
// Check the v1 wire used by the build's @electron/fuses implementation. Never
// grant on a package whose Node inspector can be activated after startup.
static bool safeArchive(NSString *bundle, NSDictionary *info) {
  id integrity = info[@"ElectronAsarIntegrity"];
  if (![integrity isKindOfClass:NSDictionary.class]) return false;
  id archive = integrity[@"Resources/app.asar"];
  if (![archive isKindOfClass:NSDictionary.class]) return false;
  id hash = archive[@"hash"];
  if (![hash isKindOfClass:NSString.class] || [hash rangeOfString:@"\\A[0-9a-f]{64}\\z" options:NSRegularExpressionSearch].location == NSNotFound ||
      ![archive[@"algorithm"] isEqual:@"SHA256"]) return false;
  NSString *file = [bundle stringByAppendingPathComponent:@"Contents/Frameworks/Electron Framework.framework/Electron Framework"];
  struct stat st; if (stat(file.fileSystemRepresentation, &st) || !S_ISREG(st.st_mode) || st.st_size < 64 || st.st_size > 1024LL*1024*1024) return false;
  NSData *bytes = [NSData dataWithContentsOfFile:file options:NSDataReadingMappedAlways error:NULL];
  if (bytes.length != (NSUInteger)st.st_size) return false;
  NSData *sentinel = [@"dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX" dataUsingEncoding:NSASCIIStringEncoding];
  NSRange pos = [bytes rangeOfData:sentinel options:0 range:NSMakeRange(0, bytes.length)];
  if (pos.location == NSNotFound) return false;
  NSUInteger off = NSMaxRange(pos);
  if (bytes.length-off < 8 || [bytes rangeOfData:sentinel options:0 range:NSMakeRange(off, bytes.length-off)].location != NSNotFound) return false;
  const uint8_t *wire = (const uint8_t *)bytes.bytes + off;
  return wire[0] == 1 && wire[1] >= 6 && bytes.length-off >= 2 + wire[1] && wire[2] == '1' &&
    wire[2+3] == '0' && wire[2+4] == '1' && wire[2+5] == '1';
}
#endif

// In addition to build/publisher approval, bind the suspended child to the specific seal
// checked before spawning. Never accept a substituted signed image at the path.
static NSString *checkedSeal(NSString *image, NSString *approval) {
  if (!image || !approval) return nil;
  NSString *bundle = image.stringByDeletingLastPathComponent.stringByDeletingLastPathComponent.stringByDeletingLastPathComponent;
#ifdef DRAGONS_TEST_GUI_CDHASH
  bundle = image; // single-file native stand-in, never Electron
#endif
  SecStaticCodeRef code = NULL; SecRequirementRef req = NULL; CFDictionaryRef info = NULL;
  NSURL *url = [NSURL fileURLWithPath:bundle];
  bool ok = !SecStaticCodeCreateWithPath((__bridge CFURLRef)url, 0, &code) &&
    !SecRequirementCreateWithString((__bridge CFStringRef)approval, 0, &req) &&
    !SecStaticCodeCheckValidity(code, kSecCSStrictValidate | kSecCSCheckNestedCode | kSecCSNoNetworkAccess, req) &&
    !SecCodeCopySigningInformation(code, kSecCSSigningInformation, &info);
  NSString *rule = nil;
  if (ok) {
    NSDictionary *d = (__bridge NSDictionary *)info;
    NSURL *exe = d[(__bridge NSString *)kSecCodeInfoMainExecutable];
    NSData *hash = d[(__bridge NSString *)kSecCodeInfoUnique];
    if ([exe.path isEqual:image] && hash.length == 20
#ifndef DRAGONS_TEST_GUI_CDHASH
        && allowedSigningPolicy(d, true)
        && [d[(__bridge NSString *)kSecCodeInfoPList][@"CFBundleIdentifier"] isEqual:@"com.dragonsagent.desktop"]
        && safeArchive(bundle, d[(__bridge NSString *)kSecCodeInfoPList])
#endif
        ) {
      NSMutableString *h = [NSMutableString string]; const unsigned char *bytes = hash.bytes;
      for (size_t i = 0; i < hash.length; i++) [h appendFormat:@"%02x", bytes[i]];
      rule = hashRule(h);
    }
  }
  if (code) CFRelease(code); if (req) CFRelease(req); if (info) CFRelease(info);
  return rule;
}

static pid_t launch(NSString *path) {
  // Dragons needs a home for its local configuration. Never forward the caller's HOME.
  struct passwd account, *found = NULL; char buf[16384], home[PATH_MAX + 5];
  if (getpwuid_r(geteuid(), &account, buf, sizeof buf, &found) || !found || !account.pw_dir || account.pw_dir[0] != '/') return -1;
  int n = snprintf(home, sizeof home, "HOME=%s", account.pw_dir);
  if (n <= 0 || (size_t)n >= sizeof home) return -1;
  posix_spawnattr_t a; posix_spawn_file_actions_t f; pid_t child = -1;
  if (posix_spawnattr_init(&a)) return -1;
  if (posix_spawn_file_actions_init(&f)) { posix_spawnattr_destroy(&a); return -1; }
  sigset_t mask, defaults; sigemptyset(&mask); sigfillset(&defaults); sigdelset(&defaults, SIGKILL); sigdelset(&defaults, SIGSTOP);
  char *args[] = { (char *)path.fileSystemRepresentation, NULL };
  // PATH deliberately excludes user locations. Workers still use process.execPath;
  // the hint is for GUI composition only and authenticates absolutely nothing.
  char *env[] = { "PATH=/usr/bin:/bin:/usr/sbin:/sbin", home,
#ifdef DRAGONS_TAB_CONTROL
    "DRAGONS_TAB_CONTROL_LAUNCH=1",
#else
    "DRAGONS_CHROME_READER_LAUNCH=1",
#endif
    NULL };
  if (!posix_spawnattr_setflags(&a, POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_START_SUSPENDED |
       POSIX_SPAWN_SETSID | POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETSIGDEF) &&
      !posix_spawnattr_setsigmask(&a, &mask) && !posix_spawnattr_setsigdefault(&a, &defaults) &&
      !posix_spawn_file_actions_addopen(&f, 0, "/dev/null", O_RDONLY, 0) &&
      !posix_spawn_file_actions_addopen(&f, 1, "/dev/null", O_WRONLY, 0) &&
      !posix_spawn_file_actions_addopen(&f, 2, "/dev/null", O_WRONLY, 0) &&
      !posix_spawn(&child, args[0], &f, &a, args, env)) { /* child cannot run application code yet */ }
  else child = -1;
  posix_spawnattr_destroy(&a); posix_spawn_file_actions_destroy(&f);
  return child;
}

static bool initialIdentity(pid_t child, audit_token_t *out) {
  mach_port_t name = MACH_PORT_NULL; mach_msg_type_number_t count = TASK_AUDIT_TOKEN_COUNT;
  if (task_name_for_pid(mach_task_self(), child, &name) != KERN_SUCCESS) return false;
  bool ok = task_info(name, TASK_AUDIT_TOKEN, (task_info_t)out, &count) == KERN_SUCCESS && count == TASK_AUDIT_TOKEN_COUNT;
  mach_port_deallocate(mach_task_self(), name); return ok;
}

// Public kernel metadata, not a bearer secret. Hold the attestation descriptor
// open as a revocable lease. No caller input, reader frames or page data here.
static int supervise(pid_t child, NSString *gui, NSString *seal) {
  audit_token_t born; struct sockaddr_un addr; struct stat bound = {0};
  int kq = kqueue(), listener = socket(AF_UNIX, SOCK_STREAM, 0), rc = 1;
  struct pollfd p[10] = {{kq, POLLIN, 0}, {listener, POLLIN, 0}};
  for (size_t i = 2; i < 10; i++) p[i].fd = -1;
  struct kevent watch; EV_SET(&watch, child, EVFILT_PROC, EV_ADD, NOTE_EXIT | NOTE_EXEC, 0, NULL);
  if (kq < 0 || listener < 0 || !initialIdentity(child, &born) || !imageAt(born, gui, seal, true) ||
      !launchAddress(&born, &addr) || kevent(kq, &watch, 1, NULL, 0, NULL) ||
      bind(listener, (struct sockaddr *)&addr, sizeof addr) || lstat(addr.sun_path, &bound) ||
      listen(listener, 8) || fcntl(listener, F_SETFL, O_NONBLOCK) || stopping || kill(child, SIGCONT)) goto done;
  while (!stopping) { @autoreleasepool {
    int n = poll(p, 10, 250); // A signal before poll() must not strand shutdown.
    if (n < 0 && errno == EINTR) continue;
    if (n < 0 || p[0].revents || (p[1].revents & ~POLLIN)) break;
    for (size_t i = 2; i < 10; i++) if (p[i].fd >= 0 && p[i].revents) { close(p[i].fd); p[i].fd = -1; }
    if (!(p[1].revents & POLLIN)) continue;
    int fd = accept(listener, NULL, NULL); if (fd < 0) continue;
    size_t i = 2; while (i < 10 && p[i].fd >= 0) i++;
    // No secret on this stream. Restrict occupancy to the installed helper.
    audit_token_t caller; char actual[PROC_PIDPATHINFO_MAXSIZE];
#ifdef DRAGONS_TAB_CONTROL
    NSString *helper = @DG_TAB_AGENT;
#else
    NSString *helper = launchSibling(@"../../../read-review-helper");
#endif
    if (i == 10 || !helper || !socketIdentity(fd, &caller) || proc_pidpath_audittoken(&caller, actual, sizeof actual) <= 0 ||
        strcmp(actual, helper.fileSystemRepresentation) || !imageAt(born, gui, seal, true) ||
        send(fd, &born, sizeof born, MSG_DONTWAIT) != sizeof born) { close(fd); continue; }
    p[i] = (struct pollfd){fd, POLLIN, 0};
  } }
  rc = 0;
done:
  for (size_t i = 0; i < 10; i++) if (p[i].fd >= 0) close(p[i].fd);
  if (bound.st_ino) { struct stat now; if (!lstat(addr.sun_path, &now) && bound.st_dev == now.st_dev && bound.st_ino == now.st_ino) unlink(addr.sun_path); }
  return rc;
}

int main(int argc, char **argv) { @autoreleasepool {
  // No arguments, user-selectable role, executable, workspace, or inherited cwd.
  if (argc != 1 || geteuid() != getuid() || geteuid() == 0 || chdir("/")) return 1;
#ifndef DRAGONS_TEST_GUI_CDHASH
  // The signed launch-time parent constraint is mandatory. This extra check
  // is not a substitute for it (a process can be reparented after launch).
  if (getppid() != 1) return 1;
#endif
  umask(077); signal(SIGPIPE, SIG_IGN); signal(SIGCHLD, SIG_DFL);
  signal(SIGTERM, stop); signal(SIGINT, stop); signal(SIGHUP, stop);
  sigset_t mask; sigemptyset(&mask); if (sigprocmask(SIG_SETMASK, &mask, NULL)) return 1;
  SecCodeRef own = NULL; if (SecCodeCopySelf(0, &own)) return 1;
  bool safe = hardenedImage(own, NULL, false); CFRelease(own); if (!safe) return 1;
  NSString *gui = targetGUI();
#ifdef DRAGONS_TAB_CONTROL
  if (![gui isEqual:@DG_TAB_GUI] || !protectedTabInstall()) return 1;
#endif
  NSString *seal = checkedSeal(gui, approvedGUI());
  if (!seal || stopping) return 1;
  pid_t child = launch(gui); if (child <= 0) return 1;
  int rc = supervise(child, gui, seal);
  // Unreaped direct child cannot suffer PID reuse. Normal GUI exit preserves
  // its status; on authority shutdown terminate rather than adopt another GUI.
  int status; pid_t reaped = waitpid(child, &status, WNOHANG);
  if (reaped == 0) {
    // A failed admission may leave an untrusted image suspended. Never resume it.
    kill(child, rc ? SIGKILL : SIGTERM);
    for (int i = 0; i < 40 && (reaped = waitpid(child, &status, WNOHANG)) == 0; i++) usleep(50000);
    if (reaped == 0) { kill(child, SIGKILL); do { reaped = waitpid(child, &status, 0); } while (reaped < 0 && errno == EINTR); }
  }
  return !rc && reaped == child && WIFEXITED(status) ? WEXITSTATUS(status) : 1;
} }
