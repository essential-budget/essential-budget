#import <Foundation/Foundation.h>
@interface FixturePressure : NSObject
@property(nonatomic, copy) void (^progress)(NSDictionary *);
- (void)requestCancellation;
- (instancetype)initWithRoot:(NSURL *)root token:(NSString *)token;
- (NSDictionary *)reserveLeavingBytes:(uint64_t)remaining
                         maximumBytes:(uint64_t)maximum
                                error:(NSError **)error;
- (NSDictionary *)releaseReservation:(NSError **)error;
@end
