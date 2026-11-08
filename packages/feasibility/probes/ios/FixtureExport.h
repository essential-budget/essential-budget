#import <Foundation/Foundation.h>

// Optional synthetic-artifact transport. Session URLs stay in private test configuration.
@interface FixtureExport : NSObject <NSURLSessionTaskDelegate>
- (BOOL)uploadFile:(NSURL *)file toSession:(NSString *)session error:(NSError **)error;
@end
