#import "FixtureServer.h"
#import <arpa/inet.h>
#import <fcntl.h>
#import <sys/socket.h>
#import <unistd.h>

@interface FixtureServer ()
@property(nonatomic) NSDictionary<NSString *, NSData *> *assets;
@property(nonatomic) dispatch_source_t source;
@property(nonatomic, readwrite) NSURL *URL;
@end
@implementation FixtureServer
- (instancetype)initWithDirectory:(NSURL *)directory {
  self = [super init];
  if (self) {
    NSMutableDictionary *assets = [NSMutableDictionary dictionary];
    NSDirectoryEnumerator *files = [NSFileManager.defaultManager enumeratorAtPath:directory.path];
    NSUInteger examined = 0;
    for (NSString *relative in files) {
      examined++;
      if (![files.fileAttributes[NSFileType] isEqual:NSFileTypeRegular])
        continue;
      NSURL *file = [directory URLByAppendingPathComponent:relative];
      NSError *error;
      NSData *data = [NSData dataWithContentsOfURL:file options:0 error:&error];
      if (data)
        assets[[@"/" stringByAppendingString:relative]] = data;
      else
        NSLog(@"Fixture asset read failed: %@ %ld", error.domain, (long)error.code);
    }
    NSLog(@"Fixture asset enumeration: examined=%lu loaded=%lu", (unsigned long)examined,
          (unsigned long)assets.count);
    _assets = [assets copy];
  }
  return self;
}
- (BOOL)start {
  if (self.source || !self.assets[@"/index.html"]) {
    NSLog(@"Fixture server asset refusal: source=%d count=%lu", self.source != nil,
          (unsigned long)self.assets.count);
    return NO;
  }
  int listener = socket(AF_INET, SOCK_STREAM, 0);
  if (listener < 0) {
    NSLog(@"Fixture server socket failure: %d", errno);
    return NO;
  }
  struct sockaddr_in address = {.sin_len = sizeof(address),
                                .sin_family = AF_INET,
                                .sin_addr.s_addr = htonl(INADDR_LOOPBACK),
                                .sin_port = 0};
  if (bind(listener, (struct sockaddr *)&address, sizeof(address)) || listen(listener, 16) ||
      fcntl(listener, F_SETFL, O_NONBLOCK)) {
    NSLog(@"Fixture server bind/listen failure: %d", errno);
    close(listener);
    return NO;
  }
  socklen_t length = sizeof(address);
  if (getsockname(listener, (struct sockaddr *)&address, &length)) {
    close(listener);
    return NO;
  }
  self.URL = [NSURL
      URLWithString:[NSString stringWithFormat:@"http://127.0.0.1:%u/", ntohs(address.sin_port)]];
  dispatch_queue_t queue = dispatch_queue_create("fixture.loopback", DISPATCH_QUEUE_SERIAL);
  dispatch_source_t source = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, listener, 0, queue);
  self.source = source;
  NSDictionary *assets = self.assets;
  dispatch_source_set_event_handler(source, ^{
    int client;
    while ((client = accept(listener, NULL, NULL)) >= 0) {
      int connection = client;
      if (fcntl(connection, F_SETFL, 0)) {
        close(connection);
        continue;
      }
      dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        @autoreleasepool {
          struct timeval timeout = {.tv_sec = 10};
          setsockopt(connection, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
          setsockopt(connection, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout));
          int yes = 1;
          setsockopt(connection, SOL_SOCKET, SO_NOSIGPIPE, &yes, sizeof(yes));
          NSMutableData *request = [NSMutableData data];
          char buffer[1024];
          while (request.length < 8192) {
            ssize_t count = recv(connection, buffer, MIN(sizeof(buffer), 8192 - request.length), 0);
            if (count <= 0)
              break;
            [request appendBytes:buffer length:(NSUInteger)count];
            NSString *text = [[NSString alloc] initWithData:request encoding:NSUTF8StringEncoding];
            if ([text containsString:@"\r\n\r\n"])
              break;
          }
          NSString *text = [[NSString alloc] initWithData:request encoding:NSUTF8StringEncoding];
          NSArray *parts = [[[text componentsSeparatedByString:@"\r\n"] firstObject]
              componentsSeparatedByString:@" "];
          NSString *path = parts.count == 3 ? parts[1] : @"";
          if ([path isEqual:@"/"])
            path = @"/index.html";
          NSData *body =
              parts.count == 3 && [parts[0] isEqual:@"GET"] && [text containsString:@"\r\n\r\n"]
                  ? assets[path]
                  : nil;
          BOOL found = body != nil;
          if (!body)
            body = [@"Not found" dataUsingEncoding:NSUTF8StringEncoding];
          NSString *type = [path.pathExtension isEqual:@"js"]     ? @"text/javascript"
                           : [path.pathExtension isEqual:@"html"] ? @"text/html; charset=utf-8"
                                                                  : @"application/octet-stream";
          NSString *header = [NSString
              stringWithFormat:@"HTTP/1.1 %@\r\nContent-Length: %lu\r\nContent-Type: "
                               @"%@\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                               found ? @"200 OK" : @"404 Not Found", (unsigned long)body.length,
                               type];
          for (NSData *data in @[ [header dataUsingEncoding:NSUTF8StringEncoding], body ]) {
            NSUInteger offset = 0;
            while (offset < data.length) {
              ssize_t count =
                  send(connection, (const char *)data.bytes + offset, data.length - offset, 0);
              if (count <= 0)
                break;
              offset += (NSUInteger)count;
            }
          }
          close(connection);
        }
      });
    }
  });
  dispatch_source_set_cancel_handler(source, ^{
    close(listener);
  });
  dispatch_resume(source);
  return YES;
}
- (void)stop {
  if (self.source)
    dispatch_source_cancel(self.source);
  self.source = nil;
}
- (void)dealloc {
  [self stop];
}
@end
