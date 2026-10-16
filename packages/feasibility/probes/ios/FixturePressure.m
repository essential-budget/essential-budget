#import "FixturePressure.h"
#import <fcntl.h>
#import <sys/stat.h>
#import <sys/statvfs.h>
#import <unistd.h>
@interface FixturePressure ()
@property(nonatomic, strong) NSURL *root;
@property(nonatomic, strong) NSURL *directory;
@property(nonatomic, copy) NSString *token;
@property(atomic) BOOL canceled;
@property(nonatomic) BOOL released;
@end
@implementation FixturePressure
- (instancetype)initWithRoot:(NSURL *)root token:(NSString *)token {
  if (!root.isFileURL || ![[NSUUID alloc] initWithUUIDString:token])
    return nil;
  self = [super init];
  if (self) {
    _root = root;
    _token = token;
    _directory = [root URLByAppendingPathComponent:[@"eb-pressure-" stringByAppendingString:token]
                                       isDirectory:YES];
  }
  return self;
}
- (void)requestCancellation {
  self.canceled = YES;
}
- (BOOL)refuse:(NSString *)stage code:(NSInteger)code error:(NSError **)error {
  if (error)
    *error = [NSError errorWithDomain:[@"FixturePressure." stringByAppendingString:stage]
                                 code:code
                             userInfo:nil];
  return NO;
}
- (BOOL)available:(uint64_t *)bytes error:(NSError **)error {
  struct statvfs space;
  if (statvfs(self.root.fileSystemRepresentation, &space) || space.f_frsize == 0)
    return [self refuse:@"space" code:errno error:error];
  if (space.f_bavail > UINT64_MAX / space.f_frsize)
    return [self refuse:@"space-overflow" code:1 error:error];
  *bytes = (uint64_t)space.f_bavail * space.f_frsize;
  return YES;
}
- (BOOL)guard:(NSError **)error {
  struct stat folder;
  if (lstat(self.directory.fileSystemRepresentation, &folder) || !S_ISDIR(folder.st_mode) ||
      folder.st_uid != geteuid())
    return [self refuse:@"directory-identity" code:1 error:error];
  NSURL *marker = [self.directory URLByAppendingPathComponent:@"ownership"];
  int fd = open(marker.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW);
  if (fd < 0)
    return [self refuse:@"marker-open" code:errno error:error];
  struct stat info;
  NSData *expected = [self.token dataUsingEncoding:NSUTF8StringEncoding];
  char buffer[64];
  BOOL matched = fstat(fd, &info) == 0 && S_ISREG(info.st_mode) && info.st_uid == geteuid() &&
                 info.st_size == (off_t)expected.length && expected.length < sizeof(buffer) &&
                 read(fd, buffer, sizeof(buffer)) == (ssize_t)expected.length &&
                 memcmp(buffer, expected.bytes, expected.length) == 0;
  close(fd);
  if (!matched)
    return [self refuse:@"marker-identity" code:1 error:error];
  NSArray *children = [NSFileManager.defaultManager contentsOfDirectoryAtPath:self.directory.path
                                                                        error:error];
  if (!children)
    return NO;
  for (NSString *name in children)
    if (![@[ @"ownership", @"padding.bin" ] containsObject:name])
      return [self refuse:@"unexpected-child" code:1 error:error];
  return YES;
}
- (NSDictionary *)reserveLeavingBytes:(uint64_t)remaining
                         maximumBytes:(uint64_t)maximum
                                error:(NSError **)error {
  if (remaining < 128ULL * 1024 * 1024 || maximum == 0 || maximum > 128ULL * 1024 * 1024 * 1024) {
    [self refuse:@"bounds" code:1 error:error];
    return nil;
  }
  if (![NSFileManager.defaultManager createDirectoryAtURL:self.root
                              withIntermediateDirectories:YES
                                               attributes:@{NSFilePosixPermissions : @0700}
                                                    error:error])
    return nil;
  struct stat rootInfo;
  if (lstat(self.root.fileSystemRepresentation, &rootInfo) || !S_ISDIR(rootInfo.st_mode) ||
      rootInfo.st_uid != geteuid()) {
    [self refuse:@"root-identity" code:1 error:error];
    return nil;
  }
  uint64_t before;
  if (![self available:&before error:error])
    return nil;
  if (before <= remaining || before - remaining < 8ULL * 1024 * 1024 ||
      before - remaining > maximum) {
    [self refuse:@"capacity-bounds" code:1 error:error];
    return nil;
  }
  if (mkdir(self.directory.fileSystemRepresentation, 0700)) {
    [self refuse:@"create-exclusive-directory" code:errno error:error];
    return nil;
  }
  self.released = NO;
  NSURL *marker = [self.directory URLByAppendingPathComponent:@"ownership"];
  int markerFD =
      open(marker.fileSystemRepresentation, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
  NSData *identity = [self.token dataUsingEncoding:NSUTF8StringEncoding];
  BOOL markerWritten =
      markerFD >= 0 && write(markerFD, identity.bytes, identity.length) == (ssize_t)identity.length;
  NSInteger markerError = errno ?: EIO;
  struct stat createdMarker = {0};
  BOOL markerOwned = markerFD >= 0 && fstat(markerFD, &createdMarker) == 0;
  if (markerFD >= 0)
    close(markerFD);
  if (!markerWritten) {
    // Clean only the marker inode created by this exclusive call.
    struct stat observedMarker;
    if (markerOwned && lstat(marker.fileSystemRepresentation, &observedMarker) == 0 &&
        observedMarker.st_dev == createdMarker.st_dev &&
        observedMarker.st_ino == createdMarker.st_ino)
      unlink(marker.fileSystemRepresentation);
    rmdir(self.directory.fileSystemRepresentation); // Refuses a nonempty directory.
    [self refuse:@"create-marker" code:markerError error:error];
    return nil;
  }
  NSURL *file = [self.directory URLByAppendingPathComponent:@"padding.bin"];
  int fd = open(file.fileSystemRepresentation, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
  if (fd < 0) {
    [self refuse:@"create-filler" code:errno error:error];
    [self releaseReservation:NULL];
    return nil;
  }
  uint64_t requested = 0;
  uint64_t after = before;
  BOOL allocated = YES;
  BOOL allocationLimitReached = NO;
  NSInteger allocationError = 0;
  NSUInteger attempts = 0;
  NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:540];
  while (after > remaining + 8ULL * 1024 * 1024 && attempts < 512) {
    if (self.canceled || deadline.timeIntervalSinceNow <= 0) {
      allocated = NO;
      allocationError = self.canceled ? ECANCELED : ETIMEDOUT;
      break;
    }
    uint64_t chunk = MIN(after - remaining, 512ULL * 1024 * 1024);
    BOOL accepted = NO;
    while (chunk >= 8ULL * 1024 * 1024 && attempts++ < 512) {
      if (chunk > maximum || requested > maximum - chunk) {
        allocated = NO;
        allocationError = EFBIG;
        break;
      }
      fstore_t store = {.fst_flags = F_ALLOCATEALL,
                        .fst_posmode = F_PEOFPOSMODE,
                        .fst_offset = 0,
                        .fst_length = (off_t)chunk};
      if (fcntl(fd, F_PREALLOCATE, &store) == 0) {
        accepted = YES;
        break;
      }
      allocationError = errno;
      if (allocationError != ENOSPC)
        break;
      chunk /= 2;
    }
    if (!accepted) {
      allocated = NO;
      allocationLimitReached = allocationError == ENOSPC && chunk < 8ULL * 1024 * 1024;
      break;
    }
    requested += chunk;
    if (ftruncate(fd, (off_t)requested) || fsync(fd)) {
      allocated = NO;
      allocationError = errno;
      break;
    }
    if (![self available:&after error:error]) {
      allocated = NO;
      allocationError = EIO;
      break;
    }
    if (self.progress)
      self.progress(@{
        @"proof" : @"physical-storage-reservation-progress",
        @"availableBefore" : @(before),
        @"availableDuring" : @(after),
        @"logicalBytes" : @(requested),
        @"attempts" : @(attempts)
      });
  }
  struct stat physical = {0};
  BOOL measured = fstat(fd, &physical) == 0;
  close(fd);
  if ((!allocated && !allocationLimitReached) || !measured || requested == 0 ||
      physical.st_size != (off_t)requested || (uint64_t)physical.st_blocks * 512 < requested ||
      (!allocationLimitReached && after > remaining + 32ULL * 1024 * 1024)) {
    NSDictionary *failed = @{
      @"proof" : @"physical-storage-reservation-failed",
      @"availableBefore" : @(before),
      @"availableDuring" : @(after),
      @"logicalBytes" : @(requested),
      @"allocatedBytes" : @((uint64_t)physical.st_blocks * 512),
      @"attempts" : @(attempts),
      @"errorCode" : @(allocationError)
    };
    NSLog(@"Synthetic pressure allocation failure: %@",
          [[NSString alloc]
              initWithData:[NSJSONSerialization dataWithJSONObject:failed
                                                           options:NSJSONWritingSortedKeys
                                                             error:NULL]
                  encoding:NSUTF8StringEncoding]);
    NSError *cleanupError = nil;
    NSDictionary *cleanup = [self releaseReservation:&cleanupError];
    NSLog(@"Synthetic failed-reservation cleanup: %@",
          cleanup ? [[NSString alloc]
                        initWithData:[NSJSONSerialization dataWithJSONObject:cleanup
                                                                     options:NSJSONWritingSortedKeys
                                                                       error:NULL]
                            encoding:NSUTF8StringEncoding]
                  : [NSString stringWithFormat:@"refused %@ %ld", cleanupError.domain,
                                               (long)cleanupError.code]);
    [self refuse:@"allocation" code:allocationError error:error];
    return nil;
  }
  return @{
    @"proof" : @"physical-storage-reserved",
    @"allocationLimitReached" : @(allocationLimitReached),
    @"availableBefore" : @(before),
    @"availableAfter" : @(after),
    @"logicalBytes" : @((uint64_t)physical.st_size),
    @"allocatedBytes" : @((uint64_t)physical.st_blocks * 512)
  };
}
- (NSDictionary *)releaseReservation:(NSError **)error {
  if (self.released) {
    struct stat absent;
    uint64_t available;
    if (lstat(self.directory.fileSystemRepresentation, &absent) < 0 && errno == ENOENT &&
        [self available:&available error:error])
      return @{
        @"proof" : @"physical-storage-released",
        @"availableBefore" : @(available),
        @"availableAfter" : @(available),
        @"ownedDirectoryAbsent" : @YES
      };
    [self refuse:@"released-identity" code:1 error:error];
    return nil;
  }
  if (![self guard:error])
    return nil;
  uint64_t before;
  if (![self available:&before error:error])
    return nil;
  NSURL *file = [self.directory URLByAppendingPathComponent:@"padding.bin"];
  struct stat info;
  if (lstat(file.fileSystemRepresentation, &info) == 0) {
    if (!S_ISREG(info.st_mode) || info.st_uid != geteuid()) {
      [self refuse:@"filler-identity" code:1 error:error];
      return nil;
    }
    if (unlink(file.fileSystemRepresentation)) {
      [self refuse:@"unlink-filler" code:errno error:error];
      return nil;
    }
  } else if (errno != ENOENT) {
    [self refuse:@"inspect-filler" code:errno error:error];
    return nil;
  }
  NSURL *marker = [self.directory URLByAppendingPathComponent:@"ownership"];
  if (unlink(marker.fileSystemRepresentation) || rmdir(self.directory.fileSystemRepresentation)) {
    [self refuse:@"remove-directory" code:errno error:error];
    return nil;
  }
  self.released = YES;
  uint64_t after;
  if (![self available:&after error:error])
    return nil;
  return @{
    @"proof" : @"physical-storage-released",
    @"availableBefore" : @(before),
    @"availableAfter" : @(after),
    @"ownedDirectoryAbsent" : @YES
  };
}
@end
