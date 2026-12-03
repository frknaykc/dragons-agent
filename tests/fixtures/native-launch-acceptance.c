// Disposable acceptance fixture only; never included in the product package.
#include <stdio.h>
#include <unistd.h>

int main(int argc, char **argv) {
  if (argc != 2) return 2;
  printf("{\"nonce\":\"%s\",\"pid\":%d,\"parentPid\":%d}\n", argv[1], getpid(), getppid());
  return 0;
}
