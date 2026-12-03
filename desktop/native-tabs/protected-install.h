// The local build has no publisher identity. Only a separately administered install
// may supply trusted sidecar bytes. Do not admit Downloads, a build tree or a clone.
#import <Foundation/Foundation.h>
#include <fts.h>
#include <sys/acl.h>
#include <sys/stat.h>
#include <unistd.h>
#define DG_TAB_ROOT "/Library/Application Support/Dragons Tab Control"
#define DG_TAB_AGENT DG_TAB_ROOT "/Dragons Tab Control.app/Contents/MacOS/tab-agent"
#define DG_TAB_GUI DG_TAB_ROOT "/Dragons Agent.app/Contents/MacOS/Dragons Agent"

static bool protectedNode(const char *path, const struct stat *s) {
  if (s->st_uid != 0) return false;
  if (S_ISLNK(s->st_mode)) {
    // Framework aliases may only descend within an already protected directory.
    char target[PATH_MAX]; ssize_t n = readlink(path, target, sizeof target - 1);
    if (n <= 0 || n >= sizeof target - 1 || target[0] == '/') return false;
    target[n] = 0;
    NSString *relative = [NSString stringWithUTF8String:target];
    return relative && ![relative.pathComponents containsObject:@".."];
  }
  if ((!S_ISDIR(s->st_mode) && !S_ISREG(s->st_mode)) || (s->st_mode & 0022)) return false;
  errno = 0; acl_t acl = acl_get_file(path, ACL_TYPE_EXTENDED);
  if (!acl) return errno == ENOENT;
  acl_free(acl); return false;
}

static bool protectedTabInstall(void) {
  struct stat s;
  const char *parents[] = {"/", "/Library", "/Library/Application Support", DG_TAB_ROOT};
  for (size_t i = 0; i < sizeof parents / sizeof *parents; i++) {
    if (lstat(parents[i], &s) || !S_ISDIR(s.st_mode) || !protectedNode(parents[i], &s)) return false;
  }
  char root[] = DG_TAB_ROOT; char *paths[] = {root, NULL};
  FTS *tree = fts_open(paths, FTS_PHYSICAL | FTS_NOCHDIR, NULL);
  if (!tree) return false;
  bool ok = true; size_t count = 0;
  for (;;) { @autoreleasepool {
    errno = 0; FTSENT *p = fts_read(tree);
    if (!p) { ok = errno == 0; break; }
    if (p->fts_info == FTS_DP) continue;
    if (++count > 40000 || (p->fts_info != FTS_F && p->fts_info != FTS_D && p->fts_info != FTS_SL) ||
        !protectedNode(p->fts_path, p->fts_statp)) { ok = false; break; }
  } }
  return fts_close(tree) == 0 && ok;
}
