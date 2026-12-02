// Two fixed roles: a Chrome-parent-constrained Native Messaging host, and a Desktop socket peer verifier.
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <CommonCrypto/CommonDigest.h>
#include <CommonCrypto/CommonHMAC.h>
#include <fcntl.h>
#include <libproc.h>
#include <libkern/OSByteOrder.h>
#include <poll.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <mach/message.h>
#include <mach-o/dyld.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

#ifdef DRAGONS_LAUNCHER_CDHASH
#import "launch-identity.h"
#ifdef CHROME_READ_PARENT
#error Do not combine the development-only Electron fixture and authenticated reader
#endif
#define CHROME_READ_PARENT DRAGONS_AUTHORITY_PARENT
// One Native Messaging connection per process. Loss of the launcher ends even
// an idle or partially received operation; there is no direct-Electron fallback.
static int launchLease = -1;
#else
#define launchLease (-1)
#endif

static bool peerMatches(int fd, NSString *relative) {
  audit_token_t token; socklen_t len = sizeof token;
  if (getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &len) || len != sizeof token) return false;
  uid_t uid; gid_t gid;
  if (getpeereid(fd, &uid, &gid) || uid != geteuid()) return false;
  char image[PATH_MAX], canonical[PATH_MAX]; uint32_t cap = sizeof image;
  if (_NSGetExecutablePath(image, &cap) || !realpath(image, canonical)) return false;
  NSString *dir = [[NSString stringWithUTF8String:canonical] stringByDeletingLastPathComponent];
  NSURL *target = [NSURL fileURLWithPath:[[dir stringByAppendingPathComponent:relative] stringByStandardizingPath]];
  // cdhash alone also matches a byte-identical binary copied outside the installed bundle.
  // Ask the kernel about this socket's audit token, never a peer-provided pid or path.
  char actual[PROC_PIDPATHINFO_MAXSIZE], installed[PATH_MAX], peerPath[PATH_MAX];
  if (proc_pidpath_audittoken(&token, actual, sizeof actual) <= 0 ||
      !realpath(actual, peerPath) || !realpath(target.fileSystemRepresentation, installed) || strcmp(peerPath, installed)) return false;
  SecStaticCodeRef disk = NULL; CFDictionaryRef info = NULL; SecCodeRef running = NULL; SecRequirementRef req = NULL;
  bool ok = false;
  NSDictionary *attrs = @{ (__bridge NSString *)kSecGuestAttributeAudit: [NSData dataWithBytes:&token length:sizeof token] };
  if (SecStaticCodeCreateWithPath((__bridge CFURLRef)target, 0, &disk) == 0 &&
      SecCodeCopySigningInformation(disk, kSecCSSigningInformation, &info) == 0 &&
      SecCodeCopyGuestWithAttributes(NULL, (__bridge CFDictionaryRef)attrs, 0, &running) == 0) {
    NSData *hash = ((__bridge NSDictionary *)info)[(__bridge NSString *)kSecCodeInfoUnique];
    if (hash.length == 20) {
      NSMutableString *rule = [NSMutableString stringWithString:@"cdhash H\""];
      const unsigned char *bytes = hash.bytes;
      for (NSUInteger i = 0; i < hash.length; i++) [rule appendFormat:@"%02x", bytes[i]];
      [rule appendString:@"\""];
      ok = SecRequirementCreateWithString((__bridge CFStringRef)rule, 0, &req) == 0 && SecCodeCheckValidity(running, kSecCSStrictValidate, req) == 0;
    }
  }
  if (disk) CFRelease(disk); if (info) CFRelease(info); if (running) CFRelease(running); if (req) CFRelease(req);
  return ok;
}
#ifndef DESKTOP_VERIFIER
static bool expectedOrigin(const char *origin) {
  char image[PATH_MAX], canonical[PATH_MAX]; uint32_t cap = sizeof image;
  if (!origin || _NSGetExecutablePath(image, &cap) || !realpath(image, canonical)) return false;
  NSString *dir = [[NSString stringWithUTF8String:canonical] stringByDeletingLastPathComponent];
  if (!realpath([[dir stringByAppendingPathComponent:@"extension"] fileSystemRepresentation], canonical)) return false;
  unsigned char digest[32]; CC_SHA256(canonical, (CC_LONG)strlen(canonical), digest);
  char id[33] = {0}, expected[64];
  for (size_t i=0; i<16; i++) { id[2*i]='a'+(digest[i]>>4); id[2*i+1]='a'+(digest[i]&15); }
  snprintf(expected,sizeof expected,"chrome-extension://%s/",id);
  return strcmp(origin,expected)==0;
}
static bool transfer(int fd, void *buf, size_t size, bool send) {
  for (size_t off = 0; off < size;) {
    ssize_t n = send ? write(fd, (char *)buf + off, size-off) : read(fd, (char *)buf + off, size-off);
    if (n <= 0) return false;
    off += n;
  }
  return true;
}
static int digit(char c) { return c >= '0' && c <= '9' ? c-'0' : c >= 'a' && c <= 'f' ? c-'a'+10 : -1; }
// Only fixed protocol literals may cross the native port, never OS errors, paths or keys.
static int receipt(const char *json) {
  uint32_t n = (uint32_t)strlen(json);
  return !(transfer(1,&n,4,true) && transfer(1,(void *)json,n,true));
}
static int pair(const char *input) {
  uint8_t key[16], digest[32], msg[33], response[32], proof[32], ack;
  if (input[0]!='"' || input[33]!='"') return 1;
  for (int i=0; i<16; i++) { int a=digit(input[1+i*2]), b=digit(input[2+i*2]); if (a<0 || b<0) return 1; key[i]=(a<<4)|b; }
  CC_SHA256(key,sizeof key,digest);
  struct sockaddr_un addr = { .sun_family=AF_UNIX };
  snprintf(addr.sun_path,sizeof addr.sun_path,"/private/tmp/dg-%02x%02x%02x%02x%02x%02x%02x%02x",digest[0],digest[1],digest[2],digest[3],digest[4],digest[5],digest[6],digest[7]);
  int fd=socket(AF_UNIX,SOCK_STREAM,0);
  if (fd<0 || connect(fd,(struct sockaddr *)&addr,sizeof addr)) return receipt("\"no-session\"");
  if (!peerMatches(fd,@"../../MacOS/Dragons Agent")) return receipt("\"desktop-identity\"");
  arc4random_buf(msg+1,32); msg[0]='D'; CCHmac(kCCHmacAlgSHA256,key,sizeof key,msg,sizeof msg,proof);
  if (!transfer(fd,msg+1,32,true) || !transfer(fd,response,32,false)) return receipt("\"helper-rejected\"");
  if (timingsafe_bcmp(proof,response,32)) return receipt("\"proof\"");
  msg[0]='C'; CCHmac(kCCHmacAlgSHA256,key,sizeof key,msg,sizeof msg,proof);
  if (!transfer(fd,proof,32,true) || !transfer(fd,&ack,1,false) || ack!=1) return receipt("\"ack\"");
  close(fd); return receipt("\"paired\"");
}
// Native Messaging and the private socket both use a 32-bit little-endian byte count.
// The other descriptor must stay quiet: EOF, unsolicited or pipelined bytes end the relay.
static uint64_t millis(void) { return clock_gettime_nsec_np(CLOCK_MONOTONIC) / 1000000; }
static bool boundedIO(int fd, int other, void *bytes, size_t size, uint64_t deadline, bool send) {
  size_t off = 0;
  while (off < size) {
    uint64_t now = millis();
    struct pollfd p[3] = {{fd, send ? POLLOUT : POLLIN, 0}, {other, POLLIN, 0}, {launchLease, POLLIN, 0}};
    if (now >= deadline || poll(p, 3, (int)(deadline - now)) < 1 || p[1].revents || p[2].revents || !(p[0].revents & p[0].events)) return false;
    ssize_t count = send ? write(fd, (char *)bytes + off, size - off) : read(fd, (char *)bytes + off, size - off);
    if (count <= 0) return false;
    off += count;
  }
  return true;
}
static NSData *frame(int fd, int other, uint32_t limit, int timeout) {
  uint32_t size; struct pollfd p[3] = {{fd, POLLIN, 0}, {other, POLLIN, 0}, {launchLease, POLLIN, 0}};
  if (poll(p, 3, timeout) < 1 || p[1].revents || p[2].revents || !(p[0].revents & POLLIN)) return nil;
  uint64_t deadline = millis() + 5000;
  if (!boundedIO(fd, other, &size, sizeof size, deadline, false)) return nil;
  size = OSSwapLittleToHostInt32(size);
  if (size == 0 || size > limit) return nil;
  NSMutableData *data = [NSMutableData dataWithLength:size];
  return boundedIO(fd, other, data.mutableBytes, size, deadline, false) ? data : nil;
}
// Default build is pairing-only. Reader builds bind every connection to a
// suspended-child launch attestation; CHROME_READ_PARENT alone is synthetic.
#ifdef CHROME_READ_PARENT
static bool authorizedDesktop(int fd) {
#ifdef DRAGONS_LAUNCHER_CDHASH
  audit_token_t desktop, supervisor, attested; struct sockaddr_un addr;
  if (!socketIdentity(fd, &desktop) || !launchAddress(&desktop, &addr)) return false;
  int lease = socket(AF_UNIX, SOCK_STREAM, 0);
  if (lease < 0) return false;
  if (!connect(lease, (struct sockaddr *)&addr, sizeof addr) && socketIdentity(lease, &supervisor) &&
      imageAt(supervisor, launchSibling(@"Reader Launcher.app/Contents/MacOS/desktop-read-launcher"), hashRule(@DRAGONS_LAUNCHER_CDHASH), false) &&
      boundedIO(lease, 0, &attested, sizeof attested, millis() + 2000, false) &&
      !memcmp(&attested, &desktop, sizeof desktop)) { launchLease = lease; return true; }
  close(lease); return false;
#else
  // Existing isolated native protocol fixtures only. Never accept the shipped
  // rendezvous (or a symlink to its directory) using executable identity alone.
  char parent[PATH_MAX];
  return realpath(CHROME_READ_PARENT, parent) && strcmp(parent, "/private/tmp") &&
    peerMatches(fd, @"../../MacOS/Dragons Agent");
#endif
}
static NSDictionary *record(NSData *data) {
  if (!data.length || memchr(data.bytes, 0, data.length) || ![[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]) return nil;
  id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
  return [obj isKindOfClass:NSDictionary.class] ? obj : nil;
}
static bool forwardRecord(int fd, NSDictionary *obj) {
  // Re-encode the parsed, allowlisted object; don't pass raw JSON with duplicate keys/trailing data.
  NSData *bytes = [NSJSONSerialization dataWithJSONObject:obj options:0 error:NULL];
  if (!bytes.length || bytes.length > 100000) return false;
  uint32_t n = OSSwapHostToLittleInt32((uint32_t)bytes.length);
  uint64_t deadline = millis() + 5000;
  return boundedIO(fd, -1, &n, sizeof n, deadline, true) && boundedIO(fd, -1, (void *)bytes.bytes, bytes.length, deadline, true);
}
static bool matches(id s, NSString *pattern, NSUInteger limit) {
  return [s isKindOfClass:NSString.class] && [s length] <= limit &&
         [s rangeOfString:pattern options:NSRegularExpressionSearch].location != NSNotFound;
}
static int relay(int fd) {
  alarm(900); // absolute connection bound, including incomplete frames and blocked writes
  if (fcntl(fd, F_SETFL, O_NONBLOCK) < 0 || fcntl(STDOUT_FILENO, F_SETFL, O_NONBLOCK) < 0) return 1;
  NSString *selected = nil;
  for (unsigned i = 0; i < 64; i++) { @autoreleasepool {
    NSDictionary *request = record(frame(fd, 0, 256, 900000));
    bool select = request.count == 1 && [request[@"type"] isEqual:@"select"];
    bool read = request.count == 2 && [request[@"type"] isEqual:@"read"] && selected && [request[@"selectionId"] isEqual:selected];
    selected = nil;
    if ((!select && !read) || !forwardRecord(1, request)) return 1;
    NSDictionary *response = record(frame(0, fd, select ? 4096 : 100000, 10000));
    bool unavailable = response.count == 1 && [response[@"type"] isEqual:@"unavailable"];
    if (!unavailable) {
      if (select && response.count == 3 && [response[@"type"] isEqual:@"selection"] &&
          matches(response[@"selectionId"], @"\\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\z", 36) &&
          matches(response[@"origin"], @"\\Ahttps://[a-z0-9.-]+\\z", 2048)) selected = response[@"selectionId"];
      else if (!(read && response.count == 2 && [response[@"type"] isEqual:@"result"] &&
                 [response[@"text"] isKindOfClass:NSString.class] && [response[@"text"] length] <= 16384)) return 1;
    }
    if (!forwardRecord(fd, response)) return 1;
  } }
  return 0;
}
static int readHost(NSData *first, const char *parent) {
  alarm(10); // Bound connect/backlog waits and code checks as well as framed I/O.
  NSDictionary *hello = record(first);
  bool link = [hello[@"type"] isEqual:@"chrome-link-v1"];
  if (hello.count != 2 || (!link && ![hello[@"type"] isEqual:@"chrome-read-v2"]) ||
      !matches(hello[@"installation"], @"\\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\z", 36)) return 1;
  char dir[PATH_MAX]; struct stat st;
  if (snprintf(dir, sizeof dir, "%s/dg-cr-%u", parent, geteuid()) >= sizeof dir || lstat(dir, &st) ||
      !S_ISDIR(st.st_mode) || st.st_uid != geteuid() || (st.st_mode & 077)) return 1;
  struct sockaddr_un addr = { .sun_family=AF_UNIX };
  if (snprintf(addr.sun_path, sizeof addr.sun_path, "%s/read", dir) >= sizeof addr.sun_path || lstat(addr.sun_path, &st) ||
      !S_ISSOCK(st.st_mode) || st.st_uid != geteuid()) return 1;
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) return 1;
  int status = 1;
  if (!connect(fd, (struct sockaddr *)&addr, sizeof addr) && authorizedDesktop(fd) && forwardRecord(fd, hello)) {
    NSDictionary *ack = record(frame(fd, 0, 64, 5000));
    if (ack.count == 1 && [ack[@"type"] isEqual:(link ? @"linked" : @"ready")])
      status = link ? (forwardRecord(1, ack) ? 0 : 1) : relay(fd);
  }
  close(fd); return status;
}
#endif
static int host(void) {
  NSData *first = frame(0, -1, 256, 5000);
  if (first.length == 34 && ((const char *)first.bytes)[0] == '"') return pair(first.bytes);
#ifdef CHROME_READ_PARENT
  return readHost(first, CHROME_READ_PARENT);
#else
  return 1;
#endif
}
#endif
int main(int argc, char **argv) { @autoreleasepool {
  alarm(5);
#ifdef DESKTOP_VERIFIER
#ifdef DRAGONS_VERIFY_TAB_AGENT
  if (argc == 2 && !strcmp(argv[1], "--tab-agent")) return peerMatches(3, @"../../../../Dragons Tab Control.app/Contents/MacOS/tab-agent") ? 0 : 1;
#endif
#ifndef DRAGONS_PAIRING_ONLY
  // flock belongs to the open file description inherited from Desktop. It survives our exit
  // and is released on Desktop crash without ever trusting a PID or stale lockfile.
  if (argc == 2 && !strcmp(argv[1], "--lock-directory")) {
    struct stat st;
    return fstat(3, &st) || !S_ISDIR(st.st_mode) || st.st_uid != geteuid() || (st.st_mode & 077) || flock(3, LOCK_EX | LOCK_NB) ? 1 : 0;
  }
#endif
  return argc == 1 && peerMatches(3,@"read-review-helper") ? 0 : 1;
#else
  return argc >= 2 && expectedOrigin(argv[1]) ? host() : 1;
#endif
} }
