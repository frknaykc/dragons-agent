// In-process receiver for the native switch regression. Never addresses another app.
#import <AppKit/AppKit.h>
#import <OSAKit/OSAKit.h>

@interface SwitchReceiver : NSObject
@property NSUInteger received;
@end
@implementation SwitchReceiver
- (void)receive:(NSAppleEventDescriptor *)event reply:(NSAppleEventDescriptor *)reply {
  // Inspect the received event, not the source string. All values are synthetic.
  if ([event paramDescriptorForKeyword:keyAEData].int32Value != 2) { NSLog(@"Unexpected fixture event %@", event); return; }
  puts([event paramDescriptorForKeyword:keyDirectObject].description.UTF8String);
  self.received++;
  if (getenv("DG_FIXTURE_DENY")) [reply setParamDescriptor:[NSAppleEventDescriptor descriptorWithInt32:-1743] forKeyword:keyErrorNumber];
}
@end

int main(int argc, char **argv) { @autoreleasepool {
  if (argc != 2) return 1;
  alarm(8);
  [NSApplication sharedApplication];
  SwitchReceiver *receiver = [SwitchReceiver new];
  [[NSAppleEventManager sharedAppleEventManager] setEventHandler:receiver andSelector:@selector(receive:reply:)
      forEventClass:kAECoreSuite andEventID:kAESetData];
  NSString *src = [NSString stringWithContentsOfFile:[NSString stringWithUTF8String:argv[1]] encoding:NSUTF8StringEncoding error:NULL];
  OSAScript *script = [[OSAScript alloc] initWithSource:src language:[OSALanguage languageForName:@"JavaScript"]];
  NSDictionary *error = nil;
  NSAppleEventDescriptor *result = [script executeHandlerWithName:@"selfTest" arguments:@[] error:&error];
  if (error || !receiver.received) NSLog(@"fixture: reply %@ received %lu error %@", result, (unsigned long)receiver.received, error);
  return !(receiver.received == 1 && [result.stringValue isEqual:@"ok"]);
} }
