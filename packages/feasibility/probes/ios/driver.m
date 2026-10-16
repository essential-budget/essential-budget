#import "FixtureExport.h"
#import "FixturePressure.h"
#import <CommonCrypto/CommonDigest.h>
#import <UIKit/UIKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

@interface ArchiveImportController : UIViewController <UIDocumentPickerDelegate>
@property(nonatomic, strong) UILabel *status;
@property(nonatomic, strong) FixturePressure *pressure;
@property(nonatomic, strong) UILabel *pressureStatus;
@property(nonatomic, strong) UILabel *pressureReceipt;
@property(nonatomic, strong) UILabel *reserveCount;
@property(nonatomic, strong) UILabel *releaseCount;
@property(nonatomic) NSUInteger reserveClicks;
@property(nonatomic) NSUInteger releaseClicks;
@property(nonatomic) BOOL storageBusy;
@property(nonatomic, strong) dispatch_queue_t storageQueue;
@end
@implementation ArchiveImportController
- (void)viewDidLoad {
  [super viewDidLoad];
  self.view.backgroundColor = UIColor.systemBackgroundColor;
  UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
  [button setTitle:@"Import fixture archive" forState:UIControlStateNormal];
  [button addTarget:self
                action:@selector(importArchive)
      forControlEvents:UIControlEventTouchUpInside];
  self.status = [UILabel new];
  self.status.text = @"Waiting for synthetic archive";
  self.status.accessibilityIdentifier = @"import-status";
  self.status.numberOfLines = 0;
  UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[ button, self.status ]];
  NSArray<NSString *> *arguments = NSProcessInfo.processInfo.arguments;
  NSUInteger index = [arguments indexOfObject:@"--storage-pressure"];
  NSString *token = index != NSNotFound && index + 1 < arguments.count ? arguments[index + 1] : nil;
  if (token && [[NSUUID alloc] initWithUUIDString:token]) {
    NSURL *support = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory
                                                          inDomains:NSUserDomainMask]
                         .firstObject;
    self.pressure = [[FixturePressure alloc]
        initWithRoot:[support URLByAppendingPathComponent:@"pressure-fixture" isDirectory:YES]
               token:token];
    self.storageQueue = dispatch_queue_create("fixture.pressure", DISPATCH_QUEUE_SERIAL);
    __weak ArchiveImportController *weakSelf = self;
    self.pressure.progress = ^(NSDictionary *receipt) {
      NSData *json = [NSJSONSerialization dataWithJSONObject:receipt
                                                     options:NSJSONWritingSortedKeys
                                                       error:NULL];
      NSURL *documents = [NSFileManager.defaultManager URLsForDirectory:NSDocumentDirectory
                                                              inDomains:NSUserDomainMask]
                             .firstObject;
      [json writeToURL:[documents URLByAppendingPathComponent:@"pressure-progress.json"]
               options:NSDataWritingAtomic
                 error:NULL];
      dispatch_async(dispatch_get_main_queue(), ^{
        weakSelf.pressureReceipt.text = [[NSString alloc] initWithData:json
                                                              encoding:NSUTF8StringEncoding];
      });
    };
    self.pressureStatus = [UILabel new];
    self.pressureStatus.text = @"Storage pressure idle";
    self.pressureReceipt = [UILabel new];
    self.pressureReceipt.numberOfLines = 0;
    self.pressureReceipt.accessibilityIdentifier = @"pressure-receipt";
    UIButton *reserve = [UIButton buttonWithType:UIButtonTypeSystem];
    [reserve setTitle:@"Reserve synthetic storage" forState:UIControlStateNormal];
    [reserve addTarget:self
                  action:@selector(reserveStorage)
        forControlEvents:UIControlEventTouchUpInside];
    UIButton *release = [UIButton buttonWithType:UIButtonTypeSystem];
    [release setTitle:@"Release synthetic storage" forState:UIControlStateNormal];
    [release addTarget:self
                  action:@selector(releaseStorage)
        forControlEvents:UIControlEventTouchUpInside];
    for (UIView *view in @[ reserve, release, self.pressureStatus, self.pressureReceipt ])
      [stack addArrangedSubview:view];
    self.reserveCount = [UILabel new];
    self.reserveCount.text = @"Reserve click count: 0";
    self.releaseCount = [UILabel new];
    self.releaseCount.text = @"Release click count: 0";
    [stack addArrangedSubview:self.reserveCount];
    [stack addArrangedSubview:self.releaseCount];
  }
  stack.axis = UILayoutConstraintAxisVertical;
  stack.spacing = 20;
  stack.translatesAutoresizingMaskIntoConstraints = NO;
  [self.view addSubview:stack];
  [NSLayoutConstraint activateConstraints:@[
    [stack.topAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.topAnchor constant:30],
    [stack.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:20],
    [stack.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-20]
  ]];
}
- (void)changeStorage:(BOOL)reserve {
  if (self.storageBusy && reserve)
    return;
  if (!reserve)
    [self.pressure requestCancellation];
  self.storageBusy = YES;
  self.pressureStatus.text = reserve ? @"Reserving storage" : @"Releasing storage";
  // Both device families can complete preparation with about 700 MiB free. Use a tighter
  // actual-disk boundary on that disposable device without a quota override.
  uint64_t remaining = 192ULL * 1024 * 1024;
  dispatch_async(self.storageQueue, ^{
    NSError *error = nil;
    NSDictionary *receipt = reserve ? [self.pressure reserveLeavingBytes:remaining
                                                            maximumBytes:128ULL * 1024 * 1024 * 1024
                                                                   error:&error]
                                    : [self.pressure releaseReservation:&error];
    NSData *json = receipt ? [NSJSONSerialization dataWithJSONObject:receipt
                                                             options:NSJSONWritingSortedKeys
                                                               error:&error]
                           : nil;
    if (json) {
      NSURL *documents = [NSFileManager.defaultManager URLsForDirectory:NSDocumentDirectory
                                                              inDomains:NSUserDomainMask]
                             .firstObject;
      [json writeToURL:[documents URLByAppendingPathComponent:reserve ? @"pressure-reserve.json"
                                                                      : @"pressure-release.json"]
               options:NSDataWritingAtomic
                 error:&error];
    }
    dispatch_async(dispatch_get_main_queue(), ^{
      self.storageBusy = NO;
      if (!receipt || error)
        self.pressureStatus.text =
            [NSString stringWithFormat:@"Storage failed: %@ %ld", error.domain ?: @"MissingReceipt",
                                       (long)error.code];
      else {
        self.pressureStatus.text = reserve ? @"Storage reserved" : @"Storage released";
        self.pressureReceipt.text = [[NSString alloc] initWithData:json
                                                          encoding:NSUTF8StringEncoding];
        NSLog(@"Synthetic pressure receipt: %@", self.pressureReceipt.text);
      }
    });
  });
}
- (void)reserveStorage {
  self.reserveClicks++;
  self.reserveCount.text =
      [NSString stringWithFormat:@"Reserve click count: %lu", (unsigned long)self.reserveClicks];
  [self changeStorage:YES];
}
- (void)releaseStorage {
  self.releaseClicks++;
  self.releaseCount.text =
      [NSString stringWithFormat:@"Release click count: %lu", (unsigned long)self.releaseClicks];
  [self changeStorage:NO];
}
- (void)importArchive {
  UIDocumentPickerViewController *picker =
      [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:@[ UTTypeZIP ] asCopy:NO];
  picker.delegate = self;
  picker.allowsMultipleSelection = NO;
  [self presentViewController:picker animated:YES completion:nil];
}
- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller {
  self.status.text = @"Import canceled";
}
- (void)documentPicker:(UIDocumentPickerViewController *)controller
    didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
  NSArray<NSString *> *arguments = NSProcessInfo.processInfo.arguments;
  NSUInteger expectedIndex = [arguments indexOfObject:@"--expected-download"];
  NSString *expected = expectedIndex != NSNotFound && expectedIndex + 1 < arguments.count
                           ? arguments[expectedIndex + 1]
                           : nil;
  if (urls.count != 1 || !expected || ![expected hasPrefix:@"synthetic-recovery-"] ||
      ![expected hasSuffix:@".zip"] || ![urls.firstObject.lastPathComponent isEqual:expected]) {
    self.status.text = @"Unexpected fixture selection";
    return;
  }
  self.status.text = @"Importing synthetic archive";
  NSURL *source = urls.firstObject;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    BOOL scoped = [source startAccessingSecurityScopedResource];
    __block NSError *failure;
    __block NSDictionary *receipt;
    @try {
      NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
      [coordinator
          coordinateReadingItemAtURL:source
                             options:0
                               error:&failure
                          byAccessor:^(NSURL *readable) {
                            NSDictionary *attributes =
                                [NSFileManager.defaultManager attributesOfItemAtPath:readable.path
                                                                               error:&failure];
                            unsigned long long expectedBytes =
                                [attributes[NSFileSize] unsignedLongLongValue];
                            if (!attributes ||
                                ![attributes[NSFileType] isEqual:NSFileTypeRegular] ||
                                expectedBytes < 134217728ULL || expectedBytes > 1100000000ULL) {
                              failure = failure
                                            ?: [NSError errorWithDomain:@"FixtureSourceBounds"
                                                                   code:1
                                                               userInfo:nil];
                              return;
                            }
                            NSURL *documents =
                                [NSFileManager.defaultManager URLsForDirectory:NSDocumentDirectory
                                                                     inDomains:NSUserDomainMask]
                                    .firstObject;
                            if ([arguments containsObject:@"--nested-export"]) {
                              documents = [documents URLByAppendingPathComponent:@"fixture-output"
                                                                     isDirectory:YES];
                              if (![NSFileManager.defaultManager
                                             createDirectoryAtURL:documents
                                      withIntermediateDirectories:NO
                                                       attributes:@{
                                                         NSFilePosixPermissions : @0700
                                                       }
                                                            error:&failure])
                                return;
                            }
                            NSURL *destination =
                                [documents URLByAppendingPathComponent:@"download.zip"];
                            if ([NSFileManager.defaultManager fileExistsAtPath:destination.path]) {
                              failure = [NSError errorWithDomain:@"FixtureDestinationExists"
                                                            code:1
                                                        userInfo:nil];
                              return;
                            }
                            if (![NSFileManager.defaultManager copyItemAtURL:readable
                                                                       toURL:destination
                                                                       error:&failure])
                              return;
                            NSInputStream *stream = [NSInputStream inputStreamWithURL:destination];
                            [stream open];
                            CC_SHA256_CTX context;
                            CC_SHA256_Init(&context);
                            uint8_t buffer[262144];
                            unsigned long long total = 0;
                            BOOL signature = NO;
                            NSInteger count;
                            while ((count = [stream read:buffer maxLength:sizeof(buffer)]) > 0) {
                              if (total == 0)
                                signature = count >= 4 && memcmp(buffer, "PK\003\004", 4) == 0;
                              CC_SHA256_Update(&context, buffer, (CC_LONG)count);
                              total += (unsigned long long)count;
                            }
                            NSError *readError = stream.streamError;
                            [stream close];
                            if (count < 0 || readError || !signature || total != expectedBytes) {
                              failure = readError
                                            ?: [NSError errorWithDomain:@"FixtureArchiveRead"
                                                                   code:1
                                                               userInfo:nil];
                              return;
                            }
                            unsigned char digest[CC_SHA256_DIGEST_LENGTH];
                            CC_SHA256_Final(digest, &context);
                            NSMutableString *sha = [NSMutableString string];
                            for (NSUInteger i = 0; i < sizeof(digest); i++)
                              [sha appendFormat:@"%02x", digest[i]];
                            receipt = @{
                              @"proof" : @"physical-safari-file-import",
                              @"bytes" : @(total),
                              @"sha256" : sha,
                              @"zipSignature" : @YES,
                              @"filename" : expected
                            };
                            NSData *json =
                                [NSJSONSerialization dataWithJSONObject:receipt
                                                                options:NSJSONWritingSortedKeys
                                                                  error:&failure];
                            if (json)
                              [json writeToURL:[documents URLByAppendingPathComponent:
                                                              @"download-receipt.json"]
                                       options:NSDataWritingAtomic
                                         error:&failure];
                            NSDictionary *environment = NSProcessInfo.processInfo.environment;
                            NSString *archiveSession = environment[@"EB_FIXTURE_EXPORT_ARCHIVE"];
                            NSString *receiptSession = environment[@"EB_FIXTURE_EXPORT_RECEIPT"];
                            if (!failure && (archiveSession || receiptSession)) {
                              FixtureExport *export = [FixtureExport new];
                              if (![export uploadFile:destination
                                            toSession:archiveSession
                                                error:&failure])
                                return;
                              if (![export uploadFile:[documents URLByAppendingPathComponent:
                                                                     @"download-receipt.json"]
                                            toSession:receiptSession
                                                error:&failure])
                                return;
                              NSLog(@"Synthetic archive and receipt uploaded to the isolated test "
                                    @"bucket");
                            }
                          }];
    } @finally {
      if (scoped)
        [source stopAccessingSecurityScopedResource];
    }
    dispatch_async(dispatch_get_main_queue(), ^{
      if (failure || !receipt)
        self.status.text =
            [NSString stringWithFormat:@"Import failed: %@ %ld",
                                       failure.domain ?: @"MissingReceipt", (long)failure.code];
      else {
        self.status.text = @"Archive imported";
        NSLog(@"Synthetic archive import receipt: %@",
              [[NSString alloc]
                  initWithData:[NSJSONSerialization dataWithJSONObject:receipt
                                                               options:NSJSONWritingSortedKeys
                                                                 error:nil]
                      encoding:NSUTF8StringEncoding]);
      }
    });
  });
}
@end
@interface AccessFixtureDelegate : UIResponder <UIApplicationDelegate>
@property(strong, nonatomic) UIWindow *window;
@end
@implementation AccessFixtureDelegate
- (BOOL)application:(UIApplication *)application
    didFinishLaunchingWithOptions:(NSDictionary *)options {
  self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
  self.window.rootViewController = [ArchiveImportController new];
  [self.window makeKeyAndVisible];
  return YES;
}
@end
int main(int argc, char *argv[]) {
  @autoreleasepool {
    return UIApplicationMain(argc, argv, nil, NSStringFromClass(AccessFixtureDelegate.class));
  }
}
