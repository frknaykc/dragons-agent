// Isolated native stand-in for the packaged GUI. Test data only: socket path
// and completion markers are compiled into this disposable binary.
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <pwd.h>
#include <signal.h>
#include <stdbool.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static void marker(const char *name) {
  char p[PATH_MAX]; snprintf(p, sizeof p, "%s/%s", TEST_ROOT, name);
  int f = open(p, O_WRONLY | O_CREAT, 0600); if (f >= 0) close(f);
}
static int exact(int fd, void *b, size_t n) {
  while (n) { ssize_t r = read(fd, b, n); if (r <= 0) return 0; b = (char *)b + r; n -= r; } return 1;
}
static bool message(int fd, const char *json) {
  uint32_t n = (uint32_t)strlen(json); return write(fd,&n,4) == 4 && write(fd,json,n) == n;
}
static bool received(int fd, const char *literal) {
  uint32_t n; char data[257] = {0};
  return exact(fd,&n,4) && n && n < sizeof data && exact(fd,data,n) && strstr(data,literal);
}
int main(int argc, char **argv) {
  alarm(25); signal(SIGPIPE, SIG_IGN);
  if (getenv("DRAGONS_CHROME_READER_LAUNCH") && !getenv("DIRECT_FIXTURE")) {
    const struct passwd *account = getpwuid(geteuid());
    char cwd[PATH_MAX];
    if (argc != 1 || !getcwd(cwd,sizeof cwd) || strcmp(cwd,"/") || fcntl(3, F_GETFD) >= 0 ||
        getenv("ELECTRON_RUN_AS_NODE") || getenv("NODE_OPTIONS") || getenv("DRAGONS_RUNTIME_URL") ||
        !account || !getenv("HOME") || strcmp(getenv("HOME"), account->pw_dir) ||
        getenv("SYNTHETIC_DEBUGGER") || !getenv("PATH") || strcmp(getenv("PATH"), "/usr/bin:/bin:/usr/sbin:/sbin")) return 2;
    marker("sanitized");
  }
  struct sockaddr_un a = {.sun_family=AF_UNIX};
  if (snprintf(a.sun_path,sizeof a.sun_path,"%s/dg-cr-%u/read",TEST_ROOT,geteuid()) >= (int)sizeof a.sun_path) return 3;
  int s = socket(AF_UNIX, SOCK_STREAM, 0);
  if (s < 0 || bind(s,(struct sockaddr *)&a,sizeof a) || listen(s,4)) { marker("collision"); pause(); return 0; }
  marker("listening");
  for (;;) {
    int fd = accept(s, NULL, NULL); if (fd < 0) return 4;
    uint32_t n; char in[257] = {0};
    if (exact(fd,&n,1)) marker("first-byte"); else { marker("empty-close"); close(fd); continue; }
    if (exact(fd,(char *)&n+1,3) && n && n < sizeof in && exact(fd,in,n)) {
      bool link = strstr(in,"chrome-link-v1") != NULL;
      const char *ack = link ? "{\"type\":\"linked\"}" : "{\"type\":\"ready\"}";
      const char *q = "{\"type\":\"select\"}";
      if (message(fd,ack) && !link && message(fd,q) && received(fd,"00000000-0000-4000-8000-000000000001") &&
          message(fd,"{\"type\":\"read\",\"selectionId\":\"00000000-0000-4000-8000-000000000001\"}") && received(fd,"synthetic fixture only")) {
        marker("read");
        if (message(fd,q) && read(fd,in,sizeof in) == 0) { marker("lease-ended"); return 0; }
      }
    }
    close(fd);
  }
}
