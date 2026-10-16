#import "FixtureServer.h"
#import <XCTest/XCTest.h>
@interface SafariAccessTests : XCTestCase
@end
@implementation SafariAccessTests
- (void)tapButton:(XCUIElement *)button
    inApplication:(XCUIApplication *)application
          counter:(NSString *)counter {
  XCTWaiterResult readiness = [XCTWaiter waitForExpectations:@[
    [[XCTNSPredicateExpectation alloc]
        initWithPredicate:[NSPredicate predicateWithFormat:@"exists == YES AND enabled == YES"]
                   object:button]
  ]
                                                     timeout:20];
  XCTAssertEqual(readiness, XCTWaiterResultCompleted,
                 @"Control readiness failed for %@; hierarchy: %@", counter,
                 application.debugDescription);
  XCUIElement *previous =
      [[application descendantsMatchingType:XCUIElementTypeStaticText]
          matchingPredicate:[NSPredicate predicateWithFormat:@"label BEGINSWITH %@", counter]]
          .firstMatch;
  NSInteger count =
      previous.exists ? [[previous.label substringFromIndex:counter.length] integerValue] : 0;
  [button tap];
  NSPredicate *received =
      [NSPredicate predicateWithFormat:@"label == %@",
                                       [counter stringByAppendingFormat:@"%ld", (long)count + 1]];
  XCUIElement *ack =
      [[application descendantsMatchingType:XCUIElementTypeStaticText] matchingPredicate:received]
          .firstMatch;
  if (![ack waitForExistenceWithTimeout:3]) {
    XCTWaiterResult visible = [XCTWaiter
        waitForExpectations:@[ [[XCTNSPredicateExpectation alloc]
                                initWithPredicate:[NSPredicate
                                                      predicateWithFormat:@"hittable == YES"]
                                           object:button] ]
                    timeout:10];
    XCTAssertEqual(visible, XCTWaiterResultCompleted,
                   @"Fallback control is not hittable for %@; hierarchy: %@", counter,
                   application.debugDescription);
    NSLog(@"Native button tap did not reach the observed handler; retrying once at the observed "
          @"button center: %@",
          button.label);
    [[button coordinateWithNormalizedOffset:CGVectorMake(0.5, 0.5)] tap];
  }
  BOOL delivered = [ack waitForExistenceWithTimeout:10];
  if (!delivered)
    NSLog(@"Input delivery hierarchy: %@", application.debugDescription);
  XCTAssertTrue(delivered, @"Control delivery failed for %@; hierarchy: %@", counter,
                application.debugDescription);
}
- (void)tearDown {
  if (self.testRun.failureCount > 0) {
    XCUIApplication *safari =
        [[XCUIApplication alloc] initWithBundleIdentifier:@"com.apple.mobilesafari"];
    NSLog(@"Failure Safari hierarchy: %@", safari.debugDescription);
  }
  [super tearDown];
}
- (void)testSafariArchiveDownload {
  self.continueAfterFailure = NO;
  NSURL *directory = [[NSBundle bundleForClass:self.class] URLForResource:@"WebFixture"
                                                            withExtension:nil];
  FixtureServer *server = [[FixtureServer alloc] initWithDirectory:directory];
  XCTAssertTrue([server start]);
  XCUIApplication *safari =
      [[XCUIApplication alloc] initWithBundleIdentifier:@"com.apple.mobilesafari"];
  NSString *runToken = NSUUID.UUID.UUIDString.lowercaseString;
  NSString *filename = [@"synthetic-recovery-" stringByAppendingString:runToken];
  NSURL *fixtureURL =
      [NSURL URLWithString:[server.URL.absoluteString stringByAppendingFormat:@"#%@", runToken]];
  @try {
    if (@available(iOS 16.4, *))
      [safari openURL:fixtureURL];
    else
      XCTFail(@"This fixture requires iOS 16.4 or newer");
    XCUIElement *prepare = safari.buttons[@"Prepare near-1 GB archive"];
    BOOL appeared = [prepare waitForExistenceWithTimeout:30];
    if (!appeared)
      NSLog(@"Initial Safari hierarchy: %@", safari.debugDescription);
    XCTAssertTrue(appeared);
    NSPredicate *enabled = [NSPredicate predicateWithFormat:@"enabled == YES"];
    XCTAssertEqual([XCTWaiter waitForExpectations:@[ [[XCTNSPredicateExpectation alloc]
                                                      initWithPredicate:enabled
                                                                 object:prepare] ]
                                          timeout:20],
                   XCTWaiterResultCompleted);
    [self tapButton:prepare inApplication:safari counter:@"Prepare click count: "];
    XCUIElement *save = safari.links[@"Save synthetic archive"];
    BOOL ready = NO;
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:135];
    NSUInteger allowedPrompts = 0;
    while (deadline.timeIntervalSinceNow > 0 && !(ready = save.exists)) {
      XCUIElement *storagePrompt = safari.alerts[@"Increase Storage Size?"];
      if (storagePrompt.exists) {
        NSString *origin = [NSString
            stringWithFormat:@"%@://%@:%@", server.URL.scheme, server.URL.host, server.URL.port];
        XCUIElement *message =
            [storagePrompt.staticTexts
                matchingPredicate:[NSPredicate predicateWithFormat:@"label CONTAINS %@", origin]]
                .firstMatch;
        XCTAssertTrue(message.exists);
        XCTAssertLessThan(allowedPrompts, 3UL);
        allowedPrompts++;
        [storagePrompt.buttons[@"Allow"] tap];
        NSLog(@"Allowed a Safari storage-expansion prompt for the exact synthetic fixture origin");
      } else if ([save waitForExistenceWithTimeout:2]) {
        ready = YES;
        break;
      }
    }
    if (!ready)
      NSLog(@"Safari archive hierarchy: %@", safari.debugDescription);
    XCTAssertTrue(ready);
    [save tap];
    XCUIElement *download = safari.buttons[@"Download"];
    BOOL confirmation = [download waitForExistenceWithTimeout:15];
    NSLog(@"Safari download confirmation present: %d", confirmation);
    if (confirmation)
      [download tap];
    XCUIApplication *fixture = [XCUIApplication new];
    fixture.launchArguments =
        @[ @"--expected-download", [filename stringByAppendingString:@".zip"], @"--nested-export" ];
    NSMutableDictionary *environment = [NSMutableDictionary dictionary];
    for (NSString *key in @[ @"EB_FIXTURE_EXPORT_ARCHIVE", @"EB_FIXTURE_EXPORT_RECEIPT" ]) {
      NSString *value = NSProcessInfo.processInfo.environment[key];
      if (value)
        environment[key] = value;
    }
    fixture.launchEnvironment = environment;
    [fixture launch];
    XCUIElement *import = fixture.buttons[@"Import fixture archive"];
    XCTAssertTrue([import waitForExistenceWithTimeout:20]);
    [import tap];
    NSPredicate *expectedFile =
        [NSPredicate predicateWithFormat:@"label BEGINSWITH[c] %@", filename];
    XCUIElement *file =
        [[fixture descendantsMatchingType:XCUIElementTypeAny] matchingPredicate:expectedFile]
            .firstMatch;
    BOOL available = [file waitForExistenceWithTimeout:60];
    if (!available)
      NSLog(@"Document picker hierarchy: %@", fixture.debugDescription);
    XCTAssertTrue(available);
    [file tap];
    BOOL imported = [fixture.staticTexts[@"Archive imported"] waitForExistenceWithTimeout:660];
    if (!imported)
      NSLog(@"Import result hierarchy: %@", fixture.debugDescription);
    XCTAssertTrue(imported);
    [safari activate];
    XCTAssertTrue([safari waitForState:XCUIApplicationStateRunningForeground timeout:20]);
    [self tapButton:safari.buttons[@"Remove saved fixture"]
        inApplication:safari
              counter:@"Remove click count: "];
    BOOL removed = [safari.staticTexts[@"removed"] waitForExistenceWithTimeout:10];
    if (!removed)
      NSLog(@"Cleanup result hierarchy: %@", safari.debugDescription);
    XCTAssertTrue(removed);
    [safari.buttons[@"Inspect fixture storage"] tap];
    XCTAssertTrue([safari.staticTexts[@"Fixture storage: entries=0; marker=absent"]
        waitForExistenceWithTimeout:10]);
    NSLog(@"Verified physical Safari near-1 GB exact-run download, Files return cleanup, and "
          @"absent staging");
  } @finally {
    [server stop];
  }
}

- (void)testSafariDownloadCancellation {
  self.continueAfterFailure = NO;
  FixtureServer *server = [[FixtureServer alloc]
      initWithDirectory:[[NSBundle bundleForClass:self.class] URLForResource:@"WebFixture"
                                                               withExtension:nil]];
  XCTAssertTrue([server start]);
  XCUIApplication *safari =
      [[XCUIApplication alloc] initWithBundleIdentifier:@"com.apple.mobilesafari"];
  NSString *token = NSUUID.UUID.UUIDString.lowercaseString;
  NSString *filename = [@"synthetic-recovery-" stringByAppendingString:token];
  NSURL *URL =
      [NSURL URLWithString:[server.URL.absoluteString stringByAppendingFormat:@"#%@", token]];
  @try {
    if (@available(iOS 16.4, *))
      [safari openURL:URL];
    else
      XCTFail(@"Requires iOS 16.4");
    XCUIElement *prepare = safari.buttons[@"Prepare near-1 GB archive"];
    XCTAssertTrue([prepare waitForExistenceWithTimeout:30]);
    XCTAssertEqual([XCTWaiter waitForExpectations:@[
                     [[XCTNSPredicateExpectation alloc]
                         initWithPredicate:[NSPredicate predicateWithFormat:@"enabled == YES"]
                                    object:prepare]
                   ]
                                          timeout:20],
                   XCTWaiterResultCompleted);
    [self tapButton:prepare inApplication:safari counter:@"Prepare click count: "];
    NSPredicate *progress = [NSPredicate
        predicateWithFormat:@"label MATCHES %@",
                            @"Archive diagnostic: streaming; error=none; bytes=[1-9][0-9]*"];
    XCUIElement *streaming =
        [[safari descendantsMatchingType:XCUIElementTypeStaticText] matchingPredicate:progress]
            .firstMatch;
    XCTAssertTrue([streaming waitForExistenceWithTimeout:60]);
    [safari.buttons[@"Cancel archive"] tap];
    XCTAssertTrue([safari.staticTexts[@"canceled"] waitForExistenceWithTimeout:10]);
    XCTAssertFalse(safari.links[@"Save synthetic archive"].exists);
    [safari.buttons[@"Inspect fixture storage"] tap];
    XCTAssertTrue([safari.staticTexts[@"Fixture storage: entries=0; marker=absent"]
        waitForExistenceWithTimeout:10]);
    NSLog(@"Verified streaming generation cancellation and absent staging");
    [self tapButton:prepare inApplication:safari counter:@"Prepare click count: "];
    XCUIElement *save = safari.links[@"Save synthetic archive"];
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:135];
    NSUInteger allowedPrompts = 0;
    BOOL ready = NO;
    while (deadline.timeIntervalSinceNow > 0 && !(ready = save.exists)) {
      XCUIElement *prompt = safari.alerts[@"Increase Storage Size?"];
      if (prompt.exists) {
        NSString *origin = [NSString
            stringWithFormat:@"%@://%@:%@", server.URL.scheme, server.URL.host, server.URL.port];
        XCUIElement *originMessage =
            [prompt.staticTexts
                matchingPredicate:[NSPredicate predicateWithFormat:@"label CONTAINS %@", origin]]
                .firstMatch;
        XCTAssertTrue(originMessage.exists);
        XCTAssertLessThan(allowedPrompts, 3UL);
        allowedPrompts++;
        [prompt.buttons[@"Allow"] tap];
      } else if ([save waitForExistenceWithTimeout:2]) {
        ready = YES;
        break;
      }
    }
    XCTAssertTrue(ready);
    [self tapButton:save inApplication:safari counter:@"Save click count: "];
    XCTAssertTrue([safari.buttons[@"Download"] waitForExistenceWithTimeout:15]);
    XCUIElement *dismiss = safari.buttons[@"Close"];
    if (!dismiss.exists)
      dismiss = safari.buttons[@"Cancel"];
    if (!dismiss.exists)
      NSLog(@"Save prompt hierarchy: %@", safari.debugDescription);
    XCTAssertTrue(dismiss.exists);
    [dismiss tap];
    XCUIApplication *check = [XCUIApplication new];
    check.launchArguments = @[ @"--expected-download", [filename stringByAppendingString:@".zip"] ];
    [check launch];
    [check.buttons[@"Import fixture archive"] tap];
    XCUIElement *declinedFile =
        [[check descendantsMatchingType:XCUIElementTypeAny]
            matchingPredicate:[NSPredicate predicateWithFormat:@"label BEGINSWITH[c] %@", filename]]
            .firstMatch;
    XCTAssertFalse([declinedFile waitForExistenceWithTimeout:10]);
    NSLog(@"Verified native download prompt dismissal and no matching Files artifact");
    [safari activate];
    [self tapButton:safari.buttons[@"Remove saved fixture"]
        inApplication:safari
              counter:@"Remove click count: "];
    XCTAssertTrue([safari.staticTexts[@"removed"] waitForExistenceWithTimeout:10]);
    [safari.buttons[@"Inspect fixture storage"] tap];
    XCTAssertTrue([safari.staticTexts[@"Fixture storage: entries=0; marker=absent"]
        waitForExistenceWithTimeout:10]);
    NSLog(@"Verified generation cancellation and native save-prompt cancellation leave no complete "
          @"Files artifact or retained staging");
  } @finally {
    [server stop];
  }
}

- (void)testSafariPhysicalStoragePressure {
  self.continueAfterFailure = NO;
  FixtureServer *server = [[FixtureServer alloc]
      initWithDirectory:[[NSBundle bundleForClass:self.class] URLForResource:@"WebFixture"
                                                               withExtension:nil]];
  XCTAssertTrue([server start]);
  XCUIApplication *safari =
      [[XCUIApplication alloc] initWithBundleIdentifier:@"com.apple.mobilesafari"];
  XCUIApplication *fixture = [XCUIApplication new];
  fixture.launchArguments = @[ @"--storage-pressure", NSUUID.UUID.UUIDString ];
  BOOL reserved = NO;
  BOOL attempted = NO;
  unsigned long long availableBefore = 0;
  NSDictionary *reservationReceipt = nil;
  NSDictionary *releaseReceipt = nil;
  @try {
    @try {
      if (@available(iOS 16.4, *))
        [safari openURL:server.URL];
      else
        XCTFail(@"Requires iOS 16.4");
      XCUIElement *prepare = safari.buttons[@"Prepare near-1 GB archive"];
      XCTAssertTrue([prepare waitForExistenceWithTimeout:30]);
      XCTAssertEqual([XCTWaiter waitForExpectations:@[
                       [[XCTNSPredicateExpectation alloc]
                           initWithPredicate:[NSPredicate predicateWithFormat:@"enabled == YES"]
                                      object:prepare]
                     ]
                                            timeout:20],
                     XCTWaiterResultCompleted);
      [fixture launch];
      attempted = YES;
      [self tapButton:fixture.buttons[@"Reserve synthetic storage"]
          inApplication:fixture
                counter:@"Reserve click count: "];
      reserved = [fixture.staticTexts[@"Storage reserved"] waitForExistenceWithTimeout:600];
      if (!reserved)
        NSLog(@"Reservation hierarchy: %@", fixture.debugDescription);
      XCTAssertTrue(reserved);
      NSDictionary *receipt =
          [NSJSONSerialization JSONObjectWithData:[fixture.staticTexts[@"pressure-receipt"].label
                                                      dataUsingEncoding:NSUTF8StringEncoding]
                                          options:0
                                            error:NULL];
      availableBefore = [receipt[@"availableBefore"] unsignedLongLongValue];
      reservationReceipt = receipt;
      NSLog(@"Physical pressure reservation: %@", fixture.staticTexts[@"pressure-receipt"].label);
      XCTAssertGreaterThan(availableBefore, 2ULL * 1024 * 1024 * 1024);
      XCTAssertTrue([receipt[@"availableAfter"] unsignedLongLongValue] < 900ULL * 1024 * 1024 ||
                    [receipt[@"allocationLimitReached"] boolValue]);
      XCTAssertLessThan([receipt[@"availableAfter"] unsignedLongLongValue],
                        availableBefore - 1024ULL * 1024 * 1024);
      XCTAssertGreaterThan([receipt[@"allocatedBytes"] unsignedLongLongValue],
                           1024ULL * 1024 * 1024);
      [safari activate];
      [self tapButton:prepare inApplication:safari counter:@"Prepare click count: "];
      NSPredicate *failure = [NSPredicate
          predicateWithFormat:@"label MATCHES %@",
                              @"insufficient-storage|storage-write-failed|archive-failed"];
      XCUIElement *refusal =
          [[safari descendantsMatchingType:XCUIElementTypeStaticText] matchingPredicate:failure]
              .firstMatch;
      BOOL refused = NO;
      NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:135];
      NSUInteger allowedPrompts = 0;
      while (deadline.timeIntervalSinceNow > 0 && !(refused = refusal.exists)) {
        XCUIElement *prompt = safari.alerts[@"Increase Storage Size?"];
        if (prompt.exists) {
          NSString *origin = [NSString
              stringWithFormat:@"%@://%@:%@", server.URL.scheme, server.URL.host, server.URL.port];
          XCUIElement *message =
              [prompt.staticTexts
                  matchingPredicate:[NSPredicate predicateWithFormat:@"label CONTAINS %@", origin]]
                  .firstMatch;
          XCTAssertTrue(message.exists);
          XCTAssertLessThan(allowedPrompts, 3UL);
          allowedPrompts++;
          [prompt.buttons[@"Allow"] tap];
        } else if ([refusal waitForExistenceWithTimeout:2]) {
          refused = YES;
          break;
        }
      }
      if (!refused)
        NSLog(@"Pressure result hierarchy: %@", safari.debugDescription);
      XCTAssertTrue(refused, @"Archive refusal missing; reservation: %@; hierarchy: %@", receipt,
                    safari.debugDescription);
      if ([refusal.label isEqual:@"archive-failed"]) {
        NSPredicate *invalidated =
            [NSPredicate predicateWithFormat:@"label MATCHES %@",
                                             @"Archive diagnostic: archive-failed; "
                                             @"error=(InvalidStateError|ArchiveReadbackError|"
                                             @"ArchiveCrcError); bytes=[1-9][0-9]*"];
        XCTAssertTrue([[safari descendantsMatchingType:XCUIElementTypeStaticText]
                          matchingPredicate:invalidated]
                          .firstMatch.exists);
      }
      XCTAssertFalse(safari.links[@"Save synthetic archive"].exists);
      [safari.buttons[@"Inspect fixture storage"] tap];
      XCTAssertTrue([safari.staticTexts[@"Fixture storage: entries=0; marker=absent"]
          waitForExistenceWithTimeout:10]);
    } @finally {
      if (attempted) {
        [fixture activate];
        XCTAssertTrue([fixture waitForState:XCUIApplicationStateRunningForeground timeout:20]);
        [self tapButton:fixture.buttons[@"Release synthetic storage"]
            inApplication:fixture
                  counter:@"Release click count: "];
        BOOL released = [fixture.staticTexts[@"Storage released"] waitForExistenceWithTimeout:30];
        if (!released)
          NSLog(@"Release hierarchy: %@", fixture.debugDescription);
        XCTAssertTrue(released);
        NSDictionary *receipt =
            [NSJSONSerialization JSONObjectWithData:[fixture.staticTexts[@"pressure-receipt"].label
                                                        dataUsingEncoding:NSUTF8StringEncoding]
                                            options:0
                                              error:NULL];
        XCTAssertTrue([receipt[@"ownedDirectoryAbsent"] boolValue]);
        releaseReceipt = receipt;
        NSLog(@"Physical pressure release: %@", fixture.staticTexts[@"pressure-receipt"].label);
        if (availableBefore > 1024ULL * 1024 * 1024)
          XCTAssertGreaterThan([receipt[@"availableAfter"] unsignedLongLongValue],
                               availableBefore - 1024ULL * 1024 * 1024);
      }
    }
    [safari activate];
    XCUIElement *small = safari.buttons[@"Prepare 128 MiB archive"];
    XCTAssertTrue([small waitForExistenceWithTimeout:30]);
    XCTAssertEqual([XCTWaiter waitForExpectations:@[
                     [[XCTNSPredicateExpectation alloc]
                         initWithPredicate:[NSPredicate predicateWithFormat:@"enabled == YES"]
                                    object:small]
                   ]
                                          timeout:20],
                   XCTWaiterResultCompleted);
    [self tapButton:small inApplication:safari counter:@"Prepare click count: "];
    XCTAssertTrue([safari.links[@"Save synthetic archive"] waitForExistenceWithTimeout:135]);
    [self tapButton:safari.buttons[@"Remove saved fixture"]
        inApplication:safari
              counter:@"Remove click count: "];
    XCTAssertTrue([safari.staticTexts[@"removed"] waitForExistenceWithTimeout:10]);
    [safari.buttons[@"Inspect fixture storage"] tap];
    XCTAssertTrue([safari.staticTexts[@"Fixture storage: entries=0; marker=absent"]
        waitForExistenceWithTimeout:10]);
    NSLog(@"Physical storage pressure refused the large archive, removed staging, released owned "
          @"space, and passed the 128 MiB retry");
    NSLog(@"Final physical pressure receipts: reservation=%@; release=%@", reservationReceipt,
          releaseReceipt);
  } @finally {
    [server stop];
  }
}
@end
