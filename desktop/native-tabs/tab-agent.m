// Single-use, launchd-parent-constrained sidecar. No command line or environment
// selects a script, peer, target application, or operation. The package embeds
// the fixed JXA and signs this executable with the launchd parent constraint.
#import <OSAKit/OSAKit.h>
#import "../native-browser/launch-identity.h"
// The build supplies the generated header directory. Tests supply only inert JXA.
#import <tab-script.h>
#include <libkern/OSByteOrder.h>
#include <poll.h>
#include <pthread.h>
#include <signal.h>

static const NSUInteger maxRequest = 8192, maxReply = 128 * 1024;

static int connectPeer(struct sockaddr_un *addr) {
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd >= 0 && connect(fd, (struct sockaddr *)addr, sizeof *addr)) { close(fd); return -1; }
  return fd;
}

static bool receiveBytes(int fd, int lease, void *dst, size_t size) {
  struct pollfd p[] = {{fd, POLLIN, 0}, {lease, POLLIN, 0}};
  while (size) {
    if (poll(p, 2, -1) < 1 || p[1].revents || p[0].revents != POLLIN) return false;
    ssize_t n = recv(fd, dst, size, MSG_DONTWAIT);
    if (n <= 0) return false;
    dst = (char *)dst + n; size -= (size_t)n;
  }
  return true;
}

static int attestGui(int fd) {
  audit_token_t gui, supervisor, attested; struct sockaddr_un addr;
  if (!socketIdentity(fd, &gui) || !launchAddress(&gui, &addr)) return -1;
  int lease = connectPeer(&addr);
  if (lease < 0) return -1;
  // launchSibling starts at the executable's *directory*: three parents
  // from Dragons Tab Control.app/Contents/MacOS to the common stage root.
  if (socketIdentity(lease, &supervisor) && imageAt(supervisor,
      launchSibling(@"../../../chrome-pair/Reader Launcher.app/Contents/MacOS/desktop-read-launcher"),
      hashRule(@DRAGONS_TAB_LAUNCHER_CDHASH), false) &&
      receiveBytes(lease, -1, &attested, sizeof attested) && !memcmp(&attested, &gui, sizeof gui)) return lease;
  close(lease); return -1;
}

// Once the frame is complete, either stream becoming readable (including
// EOF, a second request, or an unexpected lease byte) revokes the operation.
// A separate native thread can stop even a blocked OSA/TCC call. Never reuse
// or close these descriptors while the watchdog exists; the process exits.
static struct { int gui, lease; } peers;
static bool live(int timeout) {
  struct pollfd p[] = {{peers.gui, POLLIN, 0}, {peers.lease, POLLIN, 0}};
  return poll(p, 2, timeout) == 0;
}
static void *watchPeers(void *unused) {
  (void)unused; live(-1); _exit(1);
}

static NSDictionary *record(NSData *data) {
  if (!data.length || memchr(data.bytes, 0, data.length) ||
      ![[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]) return nil;
  id value = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
  return [value isKindOfClass:NSDictionary.class] ? value : nil;
}
static bool goodOrigin(id value) {
  if (![value isKindOfClass:NSString.class] || [value length] > 261) return false;
  return [value rangeOfString:@"\\Ahttps://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\\z"
                     options:NSRegularExpressionSearch].location != NSNotFound;
}
static bool goodID(id value) {
  if (![value isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID()) return false;
  double n = [value doubleValue]; return n >= 1 && n <= 9007199254740991.0 && floor(n) == n;
}
static bool goodURL(id url, NSString *origin) {
  return [url isKindOfClass:NSString.class] && [url length] <= 2048 &&
    [url hasPrefix:[origin stringByAppendingString:@"/"]] &&
    [url rangeOfString:@"[\\s\\\\\\p{C}]" options:NSRegularExpressionSearch].location == NSNotFound;
}
static bool validRequest(NSDictionary *request) {
  if (!goodOrigin(request[@"origin"])) return false;
  if ([request[@"op"] isEqual:@"list"]) return request.count == 2;
  return request.count == 5 && [request[@"op"] isEqual:@"select"] &&
    goodID(request[@"windowId"]) && goodID(request[@"tabId"]) && goodURL(request[@"url"], request[@"origin"]);
}
static bool validReply(NSDictionary *reply, NSDictionary *request) {
  if (reply.count != 1) return false;
  if (reply[@"error"]) return [@[@"denied", @"not_running", @"stale", @"unavailable"] containsObject:reply[@"error"]] ||
    ([request[@"op"] isEqual:@"select"] && [@[@"switch_command_failed", @"switch_unverified"] containsObject:reply[@"error"]]);
  NSArray *rows = reply[@"tabs"];
  if (![rows isKindOfClass:NSArray.class] || rows.count > 16) return false;
  bool select = [request[@"op"] isEqual:@"select"];
  if (select && rows.count != 1) return false;
  for (NSDictionary *row in rows) {
    if (![row isKindOfClass:NSDictionary.class] || row.count != 4 || !goodID(row[@"windowId"]) || !goodID(row[@"tabId"]) ||
        ![row[@"title"] isKindOfClass:NSString.class] || [row[@"title"] length] > 160 || !goodURL(row[@"url"], request[@"origin"])) return false;
    if (select && (![row[@"windowId"] isEqual:request[@"windowId"]] || ![row[@"tabId"] isEqual:request[@"tabId"]] ||
                   ![row[@"url"] isEqual:request[@"url"]])) return false;
  }
  return true;
}

static NSData *perform(NSDictionary *request) {
  if (!validRequest(request) || !live(0)) return nil;
  NSData *json = [NSJSONSerialization dataWithJSONObject:request options:0 error:NULL];
  NSString *text = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
  OSALanguage *js = [OSALanguage languageForName:@"JavaScript"];
  if (!text || !js) return nil;
  OSAScript *script = [[OSAScript alloc] initWithSource:DGTabScript language:js];
  if (![script compileAndReturnError:NULL] || !live(0)) return nil;
  NSAppleEventDescriptor *arg = [NSAppleEventDescriptor descriptorWithString:text];
  NSAppleEventDescriptor *result = [script executeHandlerWithName:@"run" arguments:@[arg] error:NULL];
  NSString *s = result.stringValue;
  if (!live(0) || !s.length || s.length > maxReply || [s lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > maxReply) return nil;
  NSData *bytes = [s dataUsingEncoding:NSUTF8StringEncoding];
  return validReply(record(bytes), request) ? bytes : nil;
}

static bool sendBytes(int fd, const void *src, size_t size) {
  while (size && live(0)) {
    ssize_t n = send(fd, src, size, 0);
    if (n <= 0) return false;
    src = (const char *)src + n; size -= (size_t)n;
  }
  return size == 0;
}

static int serveGui(int fd) {
  int lease = attestGui(fd); uint32_t size;
  if (lease < 0 || !receiveBytes(fd, lease, &size, sizeof size)) return 1;
  size = OSSwapLittleToHostInt32(size);
  if (!size || size > maxRequest) return 1;
  NSMutableData *frame = [NSMutableData dataWithLength:size];
  if (!receiveBytes(fd, lease, frame.mutableBytes, size)) return 1;
  peers.gui = fd; peers.lease = lease;
  pthread_t watcher;
  if (!live(0) || pthread_create(&watcher, NULL, watchPeers, NULL)) return 1;
  NSData *reply = perform(record(frame)) ?: [@"{\"error\":\"unavailable\"}" dataUsingEncoding:NSUTF8StringEncoding];
  size = OSSwapHostToLittleInt32((uint32_t)reply.length);
  return sendBytes(fd, &size, sizeof size) && sendBytes(fd, reply.bytes, reply.length) ? 0 : 1;
}

// Absolute bound also covers backlog waits, signature checks, incomplete frames,
// a wedged script, and a peer which never drains the response.
static bool armDeadline(void) {
  sigset_t mask; sigemptyset(&mask);
  if (signal(SIGALRM, SIG_DFL) == SIG_ERR || sigprocmask(SIG_SETMASK, &mask, NULL)) return false;
  alarm(8); return true;
}

int main(int argc, char **argv) { @autoreleasepool {
  (void)argv;
  if (argc != 1 || getppid() != 1 || geteuid() == 0 || geteuid() != getuid() || chdir("/") || !armDeadline()) return 1;
  struct sockaddr_un addr = {.sun_family = AF_UNIX};
  int n = snprintf(addr.sun_path, sizeof addr.sun_path, "/private/tmp/dg-tabs-%u.sock", geteuid());
  if (n <= 0 || n >= (int)sizeof addr.sun_path) return 1;
  int fd = connectPeer(&addr);
  _exit(fd < 0 ? 1 : serveGui(fd));
} }
