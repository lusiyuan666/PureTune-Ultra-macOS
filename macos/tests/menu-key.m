// Test fixture only. Ask this app's own NSMenu to handle a key equivalent.
// No accessibility access, system event posting or global shortcuts.
#import <AppKit/AppKit.h>
#import <MediaPlayer/MediaPlayer.h>
#include <node_api.h>

static napi_value press(napi_env env, napi_callback_info info) {
    napi_value args[2], result;
    size_t n = 2;
    uint32_t code = 0;
    bool shift = false;
    napi_get_cb_info(env, info, &n, args, NULL, NULL);
    if (n != 2 || napi_get_value_uint32(env, args[0], &code) != napi_ok ||
        napi_get_value_bool(env, args[1], &shift) != napi_ok || code > 0xffff ||
        !NSThread.isMainThread) {
        napi_throw_error(env, NULL, "Invalid test key");
        return NULL;
    }
    unichar ch = code;
    NSDictionary *codes = @{@('s'):@1, @('l'):@37, @('k'):@40, @('f'):@3, @('p'):@35, @('t'):@17,
                            @(NSLeftArrowFunctionKey):@123, @(NSRightArrowFunctionKey):@124,
                            @(NSDownArrowFunctionKey):@125, @(NSUpArrowFunctionKey):@126};
    NSNumber *keyCode = codes[@(ch)];
    if (!keyCode) {
        napi_throw_error(env, NULL, "Unhandled test key");
        return NULL;
    }

    NSEventModifierFlags flags = NSEventModifierFlagCommand;
    if (shift) flags |= NSEventModifierFlagShift;
    if (code >= NSUpArrowFunctionKey && code <= NSRightArrowFunctionKey)
        flags |= NSEventModifierFlagNumericPad | NSEventModifierFlagFunction;
    CGEventRef input = CGEventCreateKeyboardEvent(NULL, (CGKeyCode)keyCode.unsignedShortValue, true);
    if (!input) {
        napi_throw_error(env, NULL, "Could not construct a local test event");
        return NULL;
    }
    CGEventSetFlags(input, (CGEventFlags)flags);
    NSEvent *event = [NSEvent eventWithCGEvent:input];
    CFRelease(input);
    BOOL handled = [NSApp.mainMenu performKeyEquivalent:event];
    napi_get_boolean(env, handled, &result);
    return result;
}

// Deliver through AppKit's own queue, only to the fixture's NSWindow.
static napi_value doubleClick(napi_env env, napi_callback_info info) {
    napi_value arg, result;
    size_t n = 1, length = 0;
    void *data = NULL;
    napi_get_cb_info(env, info, &n, &arg, NULL, NULL);
    if (!n || napi_get_buffer_info(env, arg, &data, &length) != napi_ok ||
        length != sizeof(void *) || !NSThread.isMainThread) {
        napi_throw_error(env, NULL, "Invalid test window");
        return NULL;
    }
    NSView *view = (__bridge NSView *)(*(void **)data);
    NSWindow *win = view.window;
    NSRect bounds = win.contentView.bounds;
    if (!win.isVisible || win.ignoresMouseEvents) {
        napi_get_boolean(env, false, &result);
        return result;
    }
    NSEvent *event = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
        location:NSMakePoint(NSMidX(bounds), NSMidY(bounds)) modifierFlags:0
        timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:win.windowNumber
        context:nil eventNumber:1 clickCount:2 pressure:1];
    [NSApp postEvent:event atStart:NO];
    napi_get_boolean(env, true, &result);
    return result;
}
// Query only this test application's own MPNowPlayingInfoCenter. Never
// enumerate other players or export artwork, lyrics or system media history.
static napi_value mediaInfo(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        MPNowPlayingInfoCenter *center = MPNowPlayingInfoCenter.defaultCenter;
        NSDictionary *item = center.nowPlayingInfo;
        BOOL hasTile = NO;
        for (NSWindow *window in NSApp.windows) {
            if (window.miniaturized && [window.dockTile.contentView isKindOfClass:NSImageView.class] &&
                [(NSImageView *)window.dockTile.contentView image]) hasTile = YES;
        }
        NSDictionary *result = @{
            @"title": item[MPMediaItemPropertyTitle] ?: @"",
            @"artists": item[MPMediaItemPropertyArtist] ?: @"",
            @"album": item[MPMediaItemPropertyAlbumTitle] ?: @"",
            @"elapsed": item[MPNowPlayingInfoPropertyElapsedPlaybackTime] ?: @(-1),
            @"duration": item[MPMediaItemPropertyPlaybackDuration] ?: @(-1),
            @"playing": center.playbackState == MPNowPlayingPlaybackStatePlaying ? @YES : @NO,
            @"rate": item[MPNowPlayingInfoPropertyPlaybackRate] ?: @0,
            @"art": item[MPMediaItemPropertyArtwork] ? @YES : @NO,
            @"tile": @(hasTile),
        };
        NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
        napi_value text;
        napi_create_string_utf8(env, data.bytes, data.length, &text);
        return text;
    }
}

NAPI_MODULE_INIT() {
    napi_value fn;
    napi_create_function(env, "press", NAPI_AUTO_LENGTH, press, NULL, &fn);
    napi_set_named_property(env, exports, "press", fn);
    napi_create_function(env, "doubleClick", NAPI_AUTO_LENGTH, doubleClick, NULL, &fn);
    napi_set_named_property(env, exports, "doubleClick", fn);
    napi_create_function(env, "mediaInfo", NAPI_AUTO_LENGTH, mediaInfo, NULL, &fn);
    napi_set_named_property(env, exports, "mediaInfo", fn);
    return exports;
}
