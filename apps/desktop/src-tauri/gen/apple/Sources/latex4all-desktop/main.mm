#include "bindings/bindings.h"

#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

// The Apple Pencil's double-tap (Pencil 2, Pro): iPadOS gives it to apps,
// not to web pages, so it's passed on to the page here as a
// "pencil-double-tap" event, with what Settings › Apple Pencil asks it to do
// ("eraser", "previous", "palette" or "ignore"). The reader switches between
// the eraser and the last pen with it, as note-taking apps do.

@interface L4APencil : NSObject <UIPencilInteractionDelegate>
@property(nonatomic, weak) WKWebView *webView;
@end

@implementation L4APencil

static NSString *L4APencilAction(void) {
  switch (UIPencilInteraction.preferredTapAction) {
  case UIPencilPreferredActionSwitchEraser:
    return @"eraser";
  case UIPencilPreferredActionSwitchPrevious:
    return @"previous";
  case UIPencilPreferredActionShowColorPalette:
    return @"palette";
  default:
    return @"ignore";
  }
}

- (void)pencilInteractionDidTap:(UIPencilInteraction *)interaction {
  NSString *js = [NSString
      stringWithFormat:@"window.dispatchEvent(new CustomEvent("
                       @"'pencil-double-tap',{detail:{action:'%@'}}))",
                       L4APencilAction()];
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
