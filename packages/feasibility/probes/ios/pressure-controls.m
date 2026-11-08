#import "FixturePressure.h"
#import <Foundation/Foundation.h>
#import <sys/stat.h>
#import <sys/statvfs.h>
#import <unistd.h>
#define CHECK(condition)                                                                           \
  do {                                                                                             \
    if (!(condition)) {                                                                            \
      fprintf(stderr, "Pressure control failed at line %d\n", __LINE__);                           \
      return 1;                                                                                    \
    }                                                                                              \
  } while (0)
int main(int argc, const char *argv[]) {
  @autoreleasepool {
    CHECK(argc == 2);
    NSURL *root = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]] isDirectory:YES];
    CHECK(![NSFileManager.defaultManager fileExistsAtPath:root.path]);
    CHECK([NSFileManager.defaultManager createDirectoryAtURL:root
                                 withIntermediateDirectories:NO
                                                  attributes:@{
                                                    NSFilePosixPermissions : @0700
                                                  }
                                                       error:NULL]);
    struct statvfs space;
    CHECK(statvfs(root.fileSystemRepresentation, &space) == 0);
    uint64_t available = (uint64_t)space.f_bavail * space.f_frsize;
    CHECK(available > 1024ULL * 1024 * 1024);
    NSString *token = NSUUID.UUID.UUIDString;
    FixturePressure *pressure = [[FixturePressure alloc] initWithRoot:root token:token];
    NSError *error = nil;
    CHECK([pressure reserveLeavingBytes:0 maximumBytes:32 * 1024 * 1024 error:&error] == nil &&
          error != nil);
    error = nil;
    NSDictionary *reserved = [pressure reserveLeavingBytes:available - 16 * 1024 * 1024
                                              maximumBytes:32 * 1024 * 1024
                                                     error:&error];
    CHECK(reserved != nil && error == nil &&
          [reserved[@"allocatedBytes"] unsignedLongLongValue] >= 8 * 1024 * 1024);
    CHECK([pressure reserveLeavingBytes:available - 16 * 1024 * 1024
                           maximumBytes:32 * 1024 * 1024
                                  error:NULL] == nil);
    NSURL *directory =
        [root URLByAppendingPathComponent:[@"eb-pressure-" stringByAppendingString:token]];
    NSURL *marker = [directory URLByAppendingPathComponent:@"ownership"];
    CHECK([@"foreign-token" writeToURL:marker
                            atomically:NO
                              encoding:NSUTF8StringEncoding
                                 error:NULL]);
    CHECK([pressure releaseReservation:NULL] == nil);
    CHECK([token writeToURL:marker atomically:NO encoding:NSUTF8StringEncoding error:NULL]);
    NSURL *unexpected = [directory URLByAppendingPathComponent:@"foreign"];
    CHECK([@"retain" writeToURL:unexpected atomically:NO encoding:NSUTF8StringEncoding error:NULL]);
    CHECK([pressure releaseReservation:NULL] == nil &&
          [NSFileManager.defaultManager fileExistsAtPath:unexpected.path]);
    CHECK([NSFileManager.defaultManager removeItemAtURL:unexpected error:NULL]);
    NSURL *filler = [directory URLByAppendingPathComponent:@"padding.bin"];
    NSURL *renamed = [root URLByAppendingPathComponent:@"reserved.bin"];
    CHECK([NSFileManager.defaultManager moveItemAtURL:filler toURL:renamed error:NULL]);
    CHECK(symlink(renamed.fileSystemRepresentation, filler.fileSystemRepresentation) == 0);
    CHECK([pressure releaseReservation:NULL] == nil);
    CHECK(unlink(filler.fileSystemRepresentation) == 0);
    CHECK([NSFileManager.defaultManager moveItemAtURL:renamed toURL:filler error:NULL]);
    NSDictionary *released = [pressure releaseReservation:&error];
    CHECK(released != nil && [released[@"ownedDirectoryAbsent"] boolValue]);
    CHECK(![NSFileManager.defaultManager fileExistsAtPath:directory.path]);
    CHECK([pressure releaseReservation:NULL] != nil);
    FixturePressure *canceled = [[FixturePressure alloc] initWithRoot:root
                                                                token:NSUUID.UUID.UUIDString];
    [canceled requestCancellation];
    CHECK([canceled reserveLeavingBytes:available - 16 * 1024 * 1024
                           maximumBytes:32 * 1024 * 1024
                                  error:NULL] == nil);
    CHECK([canceled releaseReservation:NULL] != nil);
    CHECK([[NSFileManager.defaultManager contentsOfDirectoryAtURL:root
                                       includingPropertiesForKeys:nil
                                                          options:0
                                                            error:NULL] count] == 0);
    CHECK([NSFileManager.defaultManager removeItemAtURL:root error:NULL]);
    NSDictionary *receipt = @{
      @"proof" : @"pressure-local-controls",
      @"reserved" : reserved,
      @"released" : released,
      @"foreignMarkerRefused" : @YES,
      @"unexpectedChildRefused" : @YES,
      @"symlinkRefused" : @YES,
      @"duplicateReservationRefused" : @YES
    };
    NSData *json = [NSJSONSerialization dataWithJSONObject:receipt
                                                   options:NSJSONWritingSortedKeys
                                                     error:NULL];
    puts([[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding].UTF8String);
    return 0;
  }
}
