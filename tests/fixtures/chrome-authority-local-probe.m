// Static admission only: derive the fixed target from this sidecar's own path.
// Never spawn the fixture's executable or act as a launcher/lease authority.
#define main unusedLauncherMain
#import "../../desktop/native-browser/desktop-read-launcher.m"
#undef main
int main(void) { @autoreleasepool {
  NSString *seal = checkedSeal(targetGUI(), approvedGUI());
  if (!seal) return 1;
  puts(seal.UTF8String); return 0;
} }
