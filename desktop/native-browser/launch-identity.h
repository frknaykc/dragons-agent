// Native-only protocol. No pid, secret, path or role supplied by JavaScript.
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <CommonCrypto/CommonDigest.h>
#include <libproc.h>
#include <mach/mach.h>
#include <mach-o/dyld.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

#ifndef DRAGONS_TEST_AUTHORITY_PARENT
#define DRAGONS_AUTHORITY_PARENT "/private/tmp"
#else
#define DRAGONS_AUTHORITY_PARENT DRAGONS_TEST_AUTHORITY_PARENT
#endif

static NSString *launchSibling(NSString *relative) {
  char image[PATH_MAX], canon[PATH_MAX]; uint32_t cap = sizeof image;
  if (_NSGetExecutablePath(image, &cap) || !realpath(image, canon)) return nil;
  NSString *dir = [[NSString stringWithUTF8String:canon] stringByDeletingLastPathComponent];
  // Do not standardize by following symlinks. Only these compiled relative paths are used.
  NSString *path = dir;
  for (NSString *component in relative.pathComponents) {
    path = [component isEqual:@".."] ? path.stringByDeletingLastPathComponent : [path stringByAppendingPathComponent:component];
  }
  return realpath(path.fileSystemRepresentation, canon) && !strcmp(canon, path.fileSystemRepresentation) ? path : nil;
}

static bool socketIdentity(int fd, audit_token_t *token) {
  uid_t uid; gid_t gid; socklen_t len = sizeof *token;
  return !getpeereid(fd, &uid, &gid) && uid == geteuid() &&
    !getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, token, &len) && len == sizeof *token;
}

static bool launchAddress(const audit_token_t *token, struct sockaddr_un *addr) {
  unsigned char digest[CC_SHA256_DIGEST_LENGTH]; CC_SHA256(token, sizeof *token, digest);
  // Public address, not a credential. Authorization compares the complete kernel tokens.
  char hex[25]; for (size_t i = 0; i < 12; i++) snprintf(hex + i*2, 3, "%02x", digest[i]);
#if defined(DRAGONS_TEST_AUTHORITY_PARENT) && defined(DRAGONS_TEST_ADDRESS_COLLISION)
  // Force routing collisions in a disposable fixture: the address must grant nothing.
  memset(hex, '0', 24);
#endif
  *addr = (struct sockaddr_un){ .sun_family = AF_UNIX };
  int n = snprintf(addr->sun_path, sizeof addr->sun_path, "%s/dg-a-%s", DRAGONS_AUTHORITY_PARENT, hex);
  return n > 0 && n < (int)sizeof addr->sun_path;
}

static bool allowedSigningPolicy(NSDictionary *d, bool gui) {
  unsigned flags = [d[(__bridge NSString *)kSecCodeInfoFlags] unsignedIntValue];
  NSDictionary *ents = d[(__bridge NSString *)kSecCodeInfoEntitlementsDict];
  if (!(flags & kSecCodeSignatureRuntime) || (ents && ![ents isKindOfClass:NSDictionary.class])) return false;
  // Reject debug, DYLD, library-validation exceptions and future unreviewed entitlements.
  for (NSString *ent in ents) {
#ifdef DRAGONS_TAB_CONTROL
    // The exact GUI pin covers the independently verified library-constraint slot.
    if (@available(macOS 14.0, *)) {
      if (gui && [ent isEqual:@"com.apple.security.cs.disable-library-validation"] && [ents[ent] isEqual:@YES]) continue;
    }
#endif
    if (!gui || ![ent isEqual:@"com.apple.security.cs.allow-jit"]) return false;
  }
  return true;
}

static bool hardenedImage(SecCodeRef code, SecRequirementRef req, bool gui) {
  if (!code || SecCodeCheckValidity(code, kSecCSStrictValidate, req)) return false;
  CFDictionaryRef info = NULL;
  if (SecCodeCopySigningInformation(code, kSecCSSigningInformation | kSecCSDynamicInformation, &info)) return false;
  NSDictionary *d = CFBridgingRelease(info);
  unsigned status = [d[(__bridge NSString *)kSecCodeInfoStatus] unsignedIntValue];
  return (status & kSecCodeStatusValid) && !(status & kSecCodeStatusDebugged) && allowedSigningPolicy(d, gui);
}

static bool imageAt(audit_token_t token, NSString *path, NSString *rule, bool gui) {
  char actual[PROC_PIDPATHINFO_MAXSIZE];
  if (!path || !rule || proc_pidpath_audittoken(&token, actual, sizeof actual) <= 0 || strcmp(actual, path.fileSystemRepresentation)) return false;
  NSDictionary *attrs = @{ (__bridge NSString *)kSecGuestAttributeAudit: [NSData dataWithBytes:&token length:sizeof token] };
  SecCodeRef code = NULL; SecRequirementRef req = NULL;
  bool ok = !SecRequirementCreateWithString((__bridge CFStringRef)rule, 0, &req) &&
    !SecCodeCopyGuestWithAttributes(NULL, (__bridge CFDictionaryRef)attrs, 0, &code) && hardenedImage(code, req, gui);
  if (req) CFRelease(req); if (code) CFRelease(code);
  return ok;
}

static NSString *hashRule(NSString *hex) {
  if (hex.length != 40 || [hex rangeOfString:@"\\A[0-9a-f]{40}\\z" options:NSRegularExpressionSearch].location == NSNotFound) return nil;
  return [NSString stringWithFormat:@"cdhash H\"%@\"", hex];
}