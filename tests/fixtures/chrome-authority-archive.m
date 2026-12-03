// Exercise the release fuse/Info.plist gate without starting Electron or touching any installed app.
#define main unusedLauncherMain
#import "../../desktop/native-browser/desktop-read-launcher.m"
#undef main
int main(int argc, char **argv) { @autoreleasepool {
  if (argc != 2) return 2;
  NSDictionary *info = @{@"ElectronAsarIntegrity": @{@"Resources/app.asar": @{@"algorithm": @"SHA256", @"hash": [@"a" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0]}}};
  return safeArchive([NSString stringWithUTF8String:argv[1]], info) ? 0 : 1;
} }
