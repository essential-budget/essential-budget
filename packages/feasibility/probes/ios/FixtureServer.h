#import <Foundation/Foundation.h>
@interface FixtureServer : NSObject
@property(nonatomic, readonly) NSURL *URL;
- (instancetype)initWithDirectory:(NSURL *)directory;
- (BOOL)start;
- (void)stop;
@end
