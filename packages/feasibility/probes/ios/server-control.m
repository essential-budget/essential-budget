#import "FixtureServer.h"
#import <stdio.h>

int main(int argc, char **argv) {
  @autoreleasepool {
    if (argc != 2)
      return 1;
    NSURL *directory = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]]
                                  isDirectory:YES];
    FixtureServer *server = [[FixtureServer alloc] initWithDirectory:directory];
    if (![server start])
      return 1;
    puts(server.URL.absoluteString.UTF8String);
    fflush(stdout);
    [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:30]];
    [server stop];
  }
  return 0;
}
