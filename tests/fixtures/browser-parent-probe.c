// A Native Messaging launch receipt only. No files, sockets, subprocesses or page data.
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

int main(void) {
  uint32_t size;
  char challenge[34], receipt[41] = "\"parent:";
  alarm(5);
  if (fread(&size, sizeof size, 1, stdin) != 1 || size != sizeof challenge ||
      fread(challenge, 1, size, stdin) != size || challenge[0] != '"' || challenge[33] != '"') return 1;
  for (size_t i = 1; i <= 32; ++i) {
    char c = challenge[i];
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return 1;
  }
  memcpy(receipt + 8, challenge + 1, 33);
  size = sizeof receipt;
  return fwrite(&size, sizeof size, 1, stdout) != 1 || fwrite(receipt, 1, size, stdout) != size || fflush(stdout) != 0;
}
