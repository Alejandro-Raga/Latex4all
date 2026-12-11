#include "bindings/bindings.h"

#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>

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
static void L4AFullFrameRate(WKWebView *web) {
  // What was found and done, passed to the page for its log (the
  // switch's name has changed between WebKit versions).
  NSMutableArray<NSString *> *said = [NSMutableArray array];
  SEL featuresSel = NSSelectorFromString(@"_features");
  SEL setSel = NSSelectorFromString(@"_setEnabled:forFeature:");
  SEL isSel = NSSelectorFromString(@"_isEnabledForFeature:");
  WKPreferences *prefs = web.configuration.preferences;
  if (![WKPreferences respondsToSelector:featuresSel] ||
      ![prefs respondsToSelector:setSel]) {
    [said addObject:@"no feature list"];
  } else {
    NSArray *features = ((NSArray * (*)(id, SEL)) objc_msgSend)(
        [WKPreferences class], featuresSel);
    for (id feature in features) {
      NSString *key = [feature valueForKey:@"key"];
      NSString *lower = key.lowercaseString;
      if (![lower containsString:@"fps"] && ![lower containsString:@"framerate"] &&
          ![lower containsString:@"60"])
        continue;
      BOOL before = [prefs respondsToSelector:isSel]
                        ? ((BOOL (*)(id, SEL, id))objc_msgSend)(prefs, isSel, feature)
                        : NO;
      if ([key containsString:@"60FPS"] || [key containsString:@"Near60"]) {
        ((void (*)(id, SEL, BOOL, id))objc_msgSend)(prefs, setSel, NO, feature);
      }
      BOOL after = [prefs respondsToSelector:isSel]
                       ? ((BOOL (*)(id, SEL, id))objc_msgSend)(prefs, isSel, feature)
                       : NO;
      [said addObject:[NSString stringWithFormat:@"%@ %d->%d", key, before, after]];
    }
    if (said.count == 0) [said addObject:@"no frame-rate feature"];
  }
  NSString *text = [said componentsJoinedByString:@"; "];
  NSLog(@"Latex4All frame rate: %@", text);
  NSString *quoted = [[text stringByReplacingOccurrencesOfString:@"\\" withString:@""]
      stringByReplacingOccurrencesOfString:@"'" withString:@""];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 4 * NSEC_PER_SEC),
                 dispatch_get_main_queue(), ^{
                   NSString *js = [NSString stringWithFormat:@"window.__l4aFrameRate = '%@';", quoted];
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
