#import "FixtureExport.h"

@implementation FixtureExport
- (BOOL)uploadFile:(NSURL *)file toSession:(NSString *)session error:(NSError **)error {
  NSURLComponents *destination = [session isKindOfClass:NSString.class] && session.length > 0
                                     ? [NSURLComponents componentsWithString:session]
                                     : nil;
  BOOL uploadID = NO;
  for (NSURLQueryItem *item in destination.queryItems)
    if ([item.name isEqual:@"upload_id"] && item.value.length > 0)
      uploadID = YES;
  // Never send the upload capability through redirects or to a supplied arbitrary host.
  if (!file.isFileURL || ![destination.scheme isEqual:@"https"] ||
      ![destination.host isEqual:@"storage.googleapis.com"] || destination.port ||
      destination.user || destination.password || destination.fragment || !uploadID ||
      ![destination.path hasPrefix:@"/upload/storage/v1/b/eb-"] ||
      ![destination.path hasSuffix:@"/o"]) {
    if (error)
      *error = [NSError errorWithDomain:@"FixtureExportDestination" code:1 userInfo:nil];
    return NO;
  }
  NSDictionary *attributes = [NSFileManager.defaultManager attributesOfItemAtPath:file.path
                                                                            error:error];
  unsigned long long bytes = [attributes[NSFileSize] unsignedLongLongValue];
  if (!attributes || ![attributes[NSFileType] isEqual:NSFileTypeRegular] || bytes == 0 ||
      bytes > 1100000000ULL) {
    if (error && !*error)
      *error = [NSError errorWithDomain:@"FixtureExportFileBounds" code:1 userInfo:nil];
    return NO;
  }
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:destination.URL];
  request.HTTPMethod = @"PUT";
  [request setValue:[NSString stringWithFormat:@"%llu", bytes]
      forHTTPHeaderField:@"Content-Length"];
  [request setValue:[NSString stringWithFormat:@"bytes 0-%llu/%llu", bytes - 1, bytes]
      forHTTPHeaderField:@"Content-Range"];
  NSURLSessionConfiguration *configuration =
      NSURLSessionConfiguration.ephemeralSessionConfiguration;
  configuration.timeoutIntervalForRequest = 30;
  configuration.timeoutIntervalForResource = 300;
  configuration.HTTPShouldSetCookies = NO;
  configuration.URLCache = nil;
  NSURLSession *transport = [NSURLSession sessionWithConfiguration:configuration
                                                          delegate:self
                                                     delegateQueue:nil];
  dispatch_semaphore_t completed = dispatch_semaphore_create(0);
  __block BOOL accepted = NO;
  __block NSInteger status = 0;
  NSURLSessionUploadTask *task = [transport
      uploadTaskWithRequest:request
                   fromFile:file
          completionHandler:^(NSData *data, NSURLResponse *response, NSError *failure) {
            if ([response isKindOfClass:NSHTTPURLResponse.class])
              status = ((NSHTTPURLResponse *)response).statusCode;
            if (!failure && (status == 200 || status == 201) && data.length <= 16384) {
              id metadata = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
              accepted = [metadata isKindOfClass:NSDictionary.class] &&
                         [metadata[@"size"] isKindOfClass:NSString.class] &&
                         [metadata[@"size"] isEqual:[NSString stringWithFormat:@"%llu", bytes]];
            }
            dispatch_semaphore_signal(completed);
          }];
  [task resume];
  BOOL timedOut =
      dispatch_semaphore_wait(completed, dispatch_time(DISPATCH_TIME_NOW, 310 * NSEC_PER_SEC)) != 0;
  if (timedOut)
    [task cancel];
  [transport invalidateAndCancel];
  if (timedOut || !accepted) {
    // NSError userInfo can contain a credential-bearing URL; never propagate it.
    if (error)
      *error = [NSError errorWithDomain:@"FixtureExportUpload"
                                   code:timedOut ? 408 : status
                               userInfo:nil];
    return NO;
  }
  return YES;
}
- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *))completionHandler {
  completionHandler(nil);
}
@end
