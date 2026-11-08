#import "FixtureExport.h"
#import <Foundation/Foundation.h>

#define CHECK(condition)                                                                           \
  do {                                                                                             \
    if (!(condition))                                                                              \
      return 1;                                                                                    \
  } while (0)

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    CHECK(argc == 2);
    NSURL *empty = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]]];
    CHECK([[NSData data] writeToURL:empty options:NSDataWritingWithoutOverwriting error:NULL]);
    FixtureExport *export = [FixtureExport new];
    for (
        NSString *destination in @[
          @"", @"http://storage.googleapis.com/upload/storage/v1/b/eb-fixture/o?upload_id=fixture",
          @"https://example.invalid/upload/storage/v1/b/eb-fixture/o?upload_id=fixture",
          @"https://storage.googleapis.com:443/upload/storage/v1/b/eb-fixture/o?upload_id=fixture",
          @"https://user@storage.googleapis.com/upload/storage/v1/b/eb-fixture/o?upload_id=fixture",
          @"https://storage.googleapis.com/upload/storage/v1/b/eb-fixture/o?upload_id=fixture#fragment",
          @"https://storage.googleapis.com/upload/storage/v1/b/eb-fixture/o?upload_id=",
          @"https://storage.googleapis.com/storage/v1/b/eb-fixture/o?upload_id=fixture"
        ]) {
      NSError *error = nil;
      CHECK(![export uploadFile:empty toSession:destination error:&error]);
      CHECK([error.domain isEqual:@"FixtureExportDestination"] && error.userInfo.count == 0);
    }
    NSError *error = nil;
    CHECK(![export uploadFile:empty toSession:nil error:&error]);
    CHECK([error.domain isEqual:@"FixtureExportDestination"]);
    error = nil;
    CHECK(![export
        uploadFile:empty
         toSession:
             @"https://storage.googleapis.com/upload/storage/v1/b/eb-fixture/o?upload_id=fixture"
             error:&error]);
    CHECK([error.domain isEqual:@"FixtureExportFileBounds"]);
    __block BOOL redirectRefused = NO;
    NSURL *redirect = [NSURL URLWithString:@"https://example.invalid/"];
    NSURLSession *transport = [NSURLSession
        sessionWithConfiguration:NSURLSessionConfiguration.ephemeralSessionConfiguration];
    NSURLSessionDataTask *task = [transport dataTaskWithURL:redirect];
    NSHTTPURLResponse *response = [[NSHTTPURLResponse alloc] initWithURL:redirect
                                                              statusCode:307
                                                             HTTPVersion:@"HTTP/1.1"
                                                            headerFields:@{}];
    [export URLSession:transport
                              task:task
        willPerformHTTPRedirection:response
                        newRequest:[NSURLRequest requestWithURL:redirect]
                 completionHandler:^(NSURLRequest *request) {
                   redirectRefused = request == nil;
                 }];
    CHECK(redirectRefused);
    [transport invalidateAndCancel];
    CHECK([NSFileManager.defaultManager removeItemAtURL:empty error:NULL]);
    puts("Export destination, empty-file, credential-redaction, and redirect controls passed");
  }
  return 0;
}
