#include "bindings/bindings.h"

#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>
#import <objc/runtime.h>

// The Apple Pencil's gestures: iPadOS gives them to apps, not to web pages,
// so they're passed on to the page here as window events, with what
// Settings › Apple Pencil asks each to do and where the Pencil hovers (if it
// does), as GoodNotes and Procreate use them:
//   "pencil-double-tap"  detail {action, x?, y?}  (Pencil 2, Pro)
//   "pencil-squeeze"     detail {action, x?, y?}  (Pencil Pro, when let go)
// action: "eraser", "previous", "palette", "attributes", "contextual",
// "shortcut" or "ignore".

@interface L4APencil : NSObject <UIPencilInteractionDelegate>
@property(nonatomic, weak) WKWebView *webView;
@end

@implementation L4APencil

static NSString *L4APencilAction(UIPencilPreferredAction action) {
  switch (action) {
  case UIPencilPreferredActionSwitchEraser:
    return @"eraser";
  case UIPencilPreferredActionSwitchPrevious:
    return @"previous";
  case UIPencilPreferredActionShowColorPalette:
    return @"palette";
  case UIPencilPreferredActionShowInkAttributes:
    return @"attributes";
  default:
    break;
  }
  if (@available(iOS 17.5, *)) {
    if (action == UIPencilPreferredActionShowContextualPalette)
      return @"contextual";
    if (action == UIPencilPreferredActionRunSystemShortcut)
      return @"shortcut";
  }
  return @"ignore";
}

- (void)send:(NSString *)name
      action:(UIPencilPreferredAction)action
       hover:(UIPencilHoverPose *)pose API_AVAILABLE(ios(17.5)) {
  NSString *where = pose ? [NSString stringWithFormat:@",x:%f,y:%f",
                                                      pose.location.x,
                                                      pose.location.y]
                         : @"";
  NSString *js = [NSString
      stringWithFormat:@"window.dispatchEvent(new CustomEvent('%@',"
                       @"{detail:{action:'%@'%@}}))",
                       name, L4APencilAction(action), where];
  [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)pencilInteraction:(UIPencilInteraction *)interaction
            didReceiveTap:(UIPencilInteractionTap *)tap API_AVAILABLE(ios(17.5)) {
  [self send:@"pencil-double-tap"
      action:UIPencilInteraction.preferredTapAction
       hover:tap.hoverPose];
}

- (void)pencilInteraction:(UIPencilInteraction *)interaction
        didReceiveSqueeze:(UIPencilInteractionSqueeze *)squeeze
    API_AVAILABLE(ios(17.5)) {
  if (squeeze.phase != UIPencilInteractionPhaseEnded)
    return;
  [self send:@"pencil-squeeze"
      action:UIPencilInteraction.preferredSqueezeAction
       hover:squeeze.hoverPose];
}

// Before iPadOS 17.5 (not called when the one above is there).
- (void)pencilInteractionDidTap:(UIPencilInteraction *)interaction {
  NSString *js = [NSString
      stringWithFormat:@"window.dispatchEvent(new CustomEvent("
                       @"'pencil-double-tap',{detail:{action:'%@'}}))",
                       L4APencilAction(UIPencilInteraction.preferredTapAction)];
  [self.webView evaluateJavaScript:js completionHandler:nil];
}

@end

static L4APencil *l4aPencil;

static WKWebView *L4AFindWebView(UIView *view) {
  if ([view isKindOfClass:[WKWebView class]])
    return (WKWebView *)view;
  for (UIView *sub in view.subviews) {
    WKWebView *found = L4AFindWebView(sub);
    if (found)
      return found;
  }
  return nil;
}

// The page drawn at the screen's own rate (120 Hz on ProMotion iPads): WebKit
// holds pages to 60 by default ("Prefer Page Rendering Updates near 60fps",
// a setting of Safari's), which leaves ink a frame behind the Pencil. Its
// switch is in WebKit's feature list, looked up by name: if a later iPadOS
// has no such switch, nothing changes.
// What turning it off found and did (see L4AFullFrameRate).
static NSString *l4aFrameRateSaid = @"not tried";

/** Turns WebKit's 60 fps preference off in `prefs`; says what it did. */
static NSString *L4ADisable60(WKPreferences *prefs) {
  NSMutableArray<NSString *> *said = [NSMutableArray array];
  SEL featuresSel = NSSelectorFromString(@"_features");
  SEL setSel = NSSelectorFromString(@"_setEnabled:forFeature:");
  SEL isSel = NSSelectorFromString(@"_isEnabledForFeature:");
  if (!prefs || ![WKPreferences respondsToSelector:featuresSel] ||
      ![prefs respondsToSelector:setSel])
    return @"no feature list";
  NSArray *features = ((NSArray * (*)(id, SEL)) objc_msgSend)(
      [WKPreferences class], featuresSel);
  for (id feature in features) {
    NSString *key = [feature valueForKey:@"key"];
    if (![key containsString:@"Near60FPS"])
      continue;
    BOOL before = [prefs respondsToSelector:isSel]
                      ? ((BOOL (*)(id, SEL, id))objc_msgSend)(prefs, isSel, feature)
                      : NO;
    ((void (*)(id, SEL, BOOL, id))objc_msgSend)(prefs, setSel, NO, feature);
    BOOL after = [prefs respondsToSelector:isSel]
                     ? ((BOOL (*)(id, SEL, id))objc_msgSend)(prefs, isSel, feature)
                     : NO;
    [said addObject:[NSString stringWithFormat:@"%@ %d->%d", key, before, after]];
  }
  return said.count ? [said componentsJoinedByString:@"; "] : @"no 60fps feature";
}

// The preference has to be in the web view's configuration when it's made:
// set on one already showing a page, it changed nothing (still 60). The web
// view is made by Tauri (wry); its making is caught here (WebKit's own
// -initWithFrame:configuration:), the preference set, and it goes on as
// it would have.
static IMP l4aOriginalWebViewInit;
static id L4AWebViewInit(id me, SEL cmd, CGRect frame,
                         WKWebViewConfiguration *configuration) {
  if (configuration)
    l4aFrameRateSaid = [@"at creation: "
        stringByAppendingString:L4ADisable60(configuration.preferences)];
  return ((id (*)(id, SEL, CGRect, WKWebViewConfiguration *))
              l4aOriginalWebViewInit)(me, cmd, frame, configuration);
}

__attribute__((constructor)) static void L4ACatchWebViewInit(void) {
  Method m = class_getInstanceMethod([WKWebView class],
                                     @selector(initWithFrame:configuration:));
  if (m)
    l4aOriginalWebViewInit =
        method_setImplementation(m, (IMP)L4AWebViewInit);
}

/** Tells the page (for its log) what was found and set. */
static void L4AFullFrameRate(WKWebView *web) {
  NSString *text = l4aFrameRateSaid;
  NSLog(@"Latex4All frame rate: %@", text);
  NSString *quoted = [text stringByReplacingOccurrencesOfString:@"'"
                                                     withString:@""];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 4 * NSEC_PER_SEC),
                 dispatch_get_main_queue(), ^{
                   NSString *js = [NSString
                       stringWithFormat:@"window.__l4aFrameRate = '%@';", quoted];
                   [web evaluateJavaScript:js completionHandler:nil];
                 });
}

// The page's view may come a moment after its window: looked for again a
// few times.
static void L4AAttachPencil(UIWindow *window, int tries) {
  WKWebView *web = L4AFindWebView(window);
  if (!web) {
    if (tries > 0) {
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC),
                     dispatch_get_main_queue(), ^{
                       L4AAttachPencil(window, tries - 1);
                     });
    }
    return;
  }
  if (l4aPencil.webView == web)
    return;
  L4AFullFrameRate(web);
  if (!l4aPencil)
    l4aPencil = [L4APencil new];
  l4aPencil.webView = web;
  UIPencilInteraction *interaction = [UIPencilInteraction new];
  interaction.delegate = l4aPencil;
  [web addInteraction:interaction];
}

__attribute__((constructor)) static void L4AWatchForWindows(void) {
  [[NSNotificationCenter defaultCenter]
      addObserverForName:UIWindowDidBecomeKeyNotification
                  object:nil
                   queue:NSOperationQueue.mainQueue
              usingBlock:^(NSNotification *note) {
                L4AAttachPencil((UIWindow *)note.object, 5);
              }];
}

int main(int argc, char * argv[]) {
	ffi::start_app();
	return 0;
}
