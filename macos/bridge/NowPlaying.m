#import <AppKit/AppKit.h>
#import <MediaPlayer/MediaPlayer.h>
#import <QuartzCore/QuartzCore.h>
#include <node_api.h>

// Commands arrive on arbitrary MediaPlayer threads, never call V8 there.
static napi_threadsafe_function commands;
static NSMutableArray *bindings;
static id powerToken, visibilityToken;
static __weak NSWindow *playerWindow;
static NSString *lastCover;
static MPMediaItemArtwork *lastArtwork;

// A window-bound link follows the correct monitor. Only ask for a high
// refresh rate while the foreground player is animating. No callbacks cross
// into JS. The one-second sample reports native timing, not presented FPS.
API_AVAILABLE(macos(14.0))
@interface PTDisplayMeter : NSObject
@property(nonatomic, strong) CADisplayLink *link;
@property(nonatomic, weak) NSWindow *window;
@property(nonatomic) NSInteger target;
@property(nonatomic) NSInteger observed;
@property(nonatomic) NSInteger frames;
@property(nonatomic) CFTimeInterval start;
@end

@implementation PTDisplayMeter
- (void)sample:(CADisplayLink *)link API_AVAILABLE(macos(14.0)) {
    CFTimeInterval now = link.timestamp;
    if (!_start || now - _start > 2) {
        _frames = _observed = 0;
        _start = now;
        return;
    }
    _frames++;
    if (now - _start >= 1) {
        _observed = lround(_frames / (now - _start));
        _frames = 0;
        _start = now;
    }
}
@end

// Slots correspond to the main window, mini player and desktop lyrics.
// The main process supplies only handles owned by its own BrowserWindows.
static PTDisplayMeter *meters[3] API_AVAILABLE(macos(14.0));
static void stopDisplayLink(void) {
    if (@available(macOS 14.0, *)) {
        for (int i = 0; i < 3; i++) {
            [meters[i].link invalidate];
            meters[i] = nil;
        }
    }
}
static NSWindow *windowFromHandle(napi_env env, napi_value handle) {
    bool buffer = false;
    void *data = NULL;
    size_t length = 0;
    if (!handle || napi_is_buffer(env, handle, &buffer) != napi_ok || !buffer ||
        napi_get_buffer_info(env, handle, &data, &length) != napi_ok || length != sizeof(void *))
        return nil;
    NSView *view = (__bridge NSView *)(*(void **)data);
    return view.window;
}
API_AVAILABLE(macos(14.0))
static void setDisplayLink(int slot, NSWindow *window, NSInteger limit) {
    PTDisplayMeter *old = meters[slot];
    NSScreen *screen = limit < 0 ? nil : window.screen;
    NSInteger maximum = screen.maximumFramesPerSecond;
    NSInteger target = limit ? MIN(limit, maximum) : maximum;
    // One link per screen, even if all three windows are visible. A change
    // of display or visibility promotes the next active window on that screen.
    for (int i = 0; i < slot && target > 60; i++) {
        if (meters[i] && meters[i].window.screen == screen && meters[i].target >= target)
            target = 0;
    }
    if (old && old.window == window && target == old.target) return;
    [old.link invalidate];
    meters[slot] = nil;
    if (target <= 60) return;
    PTDisplayMeter *meter = [PTDisplayMeter new];
    meter.window = window;
    meter.target = target;
    meter.link = [window displayLinkWithTarget:meter selector:@selector(sample:)];
    meter.link.preferredFrameRateRange = CAFrameRateRangeMake(MIN(120, target), target, target);
    [meter.link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
    meters[slot] = meter;
}
static napi_value preferRefresh(napi_env env, napi_callback_info info) {
    if (@available(macOS 14.0, *)) {
        size_t n = 4;
        napi_value args[4] = { NULL };
        int32_t mainLimit = -1, auxLimit = -1;
        napi_get_cb_info(env, info, &n, args, NULL, NULL);
        if (n) napi_get_value_int32(env, args[0], &mainLimit);
        if (n > 1) napi_get_value_int32(env, args[1], &auxLimit);
        setDisplayLink(0, playerWindow, mainLimit);
        setDisplayLink(1, n > 2 ? windowFromHandle(env, args[2]) : nil, auxLimit);
        setDisplayLink(2, n > 3 ? windowFromHandle(env, args[3]) : nil, auxLimit);
    }
    return NULL;
}
static int meterSlot(napi_env env, napi_callback_info info) {
    size_t n = 1;
    napi_value arg;
    int32_t slot = 0;
    napi_get_cb_info(env, info, &n, &arg, NULL, NULL);
    if (n) napi_get_value_int32(env, arg, &slot);
    return slot >= 0 && slot < 3 ? slot : 0;
}

// A short interaction may finish before the one-second observation window.
// Expose the requested limit separately from the observed display clock.
static napi_value linkTarget(napi_env env, napi_callback_info info) {
    int32_t target = 0;
    if (@available(macOS 14.0, *)) target = (int32_t)meters[meterSlot(env, info)].target;
    napi_value value;
    napi_create_int32(env, target, &value);
    return value;
}

static napi_value linkHz(napi_env env, napi_callback_info info) {
    int32_t rate = 0;
    if (@available(macOS 14.0, *)) rate = (int32_t)meters[meterSlot(env, info)].observed;
    napi_value value;
    napi_create_int32(env, rate, &value);
    return value;
}

// The handle comes only from BrowserWindow.getNativeWindowHandle in main.
static napi_value watchWindow(napi_env env, napi_callback_info info) {
    size_t n = 1;
    napi_value handle;
    if (napi_get_cb_info(env, info, &n, &handle, NULL, NULL) == napi_ok && n) {
        NSWindow *window = windowFromHandle(env, handle);
        if (playerWindow != window) stopDisplayLink();
        playerWindow = window;
    }
    return NULL;
}
// AppKit consumes double-clicks on draggable regions before the renderer.
// Watch only the app's own caption window and leave its controls and resize
// handles to Chromium. This is a local event monitor, removed on close.
static id captionMonitor;
static void stopCaptionMonitor(void) {
    if (captionMonitor) [NSEvent removeMonitor:captionMonitor];
    captionMonitor = nil;
}
static napi_value watchCaption(napi_env env, napi_callback_info info) {
    stopCaptionMonitor();
    size_t n = 1;
    napi_value handle;
    if (napi_get_cb_info(env, info, &n, &handle, NULL, NULL) != napi_ok || !n) return NULL;
    __weak NSWindow *caption = windowFromHandle(env, handle);
    if (!caption) return NULL;
    captionMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown
        handler:^NSEvent *(NSEvent *event) {
            NSWindow *window = caption;
            if (!window || event.window != window || event.clickCount != 2 ||
                !window.visible || window.ignoresMouseEvents || !commands) return event;
            NSSize size = window.contentView.bounds.size;
            NSPoint p = event.locationInWindow;
            if (p.x < 9 || p.x >= size.width - 9 || p.y < 16 || p.y > size.height - 48)
                return event;
            napi_call_threadsafe_function(commands, (void *)"restoreCaption", napi_tsfn_nonblocking);
            return nil;
        }];
    return NULL;
}
static napi_value obscured(napi_env env, napi_callback_info info) {
    napi_value result;
    NSWindow *window = playerWindow;
    napi_get_boolean(env, window && !(window.occlusionState & NSWindowOcclusionStateVisible), &result);
    return result;
}
// Used only when playback visuals are suspended or desktop lyrics need it.
// Read frontmost application identity and window geometry only, never pixels or titles.
static napi_value foreground(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        napi_value output, value;
        napi_create_object(env,&output);
        NSRunningApplication *app = NSWorkspace.sharedWorkspace.frontmostApplication;
        if (!app || app.processIdentifier==NSProcessInfo.processInfo.processIdentifier ||
            app.activationPolicy!=NSApplicationActivationPolicyRegular) return output;
        napi_create_int32(env,app.processIdentifier,&value);
        napi_set_named_property(env,output,"pid",value);
        NSString *name = app.bundleURL.lastPathComponent;
        if (name) {
            napi_create_string_utf8(env,name.UTF8String,NAPI_AUTO_LENGTH,&value);
            napi_set_named_property(env,output,"program",value);
        }
        BOOL fullscreen=NO;
        NSArray *windows=CFBridgingRelease(CGWindowListCopyWindowInfo(
            kCGWindowListOptionOnScreenOnly|kCGWindowListExcludeDesktopElements,kCGNullWindowID));
        for(NSDictionary *w in windows) {
            if([w[(id)kCGWindowOwnerPID] intValue]!=app.processIdentifier ||
                [w[(id)kCGWindowLayer] intValue]!=0 || [w[(id)kCGWindowAlpha] doubleValue]<0.1) continue;
            CGRect bounds;
            if(!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)w[(id)kCGWindowBounds],&bounds))continue;
            for(NSScreen *screen in NSScreen.screens) {
                NSNumber *number=screen.deviceDescription[@"NSScreenNumber"];
                if(!number)continue;
                CGRect area=CGDisplayBounds(number.unsignedIntValue);
                if(!CGRectIsEmpty(area) && CGRectContainsRect(bounds,CGRectInset(area,3,3))) {
                    fullscreen=YES;
                    break;
                }
            }
            if(fullscreen)break;
        }
        napi_get_boolean(env,fullscreen,&value);
        napi_set_named_property(env,output,"fullscreen",value);
        return output;
    }
}
// Match the display that actually contains the player, including ProMotion panels.
static napi_value displayHz(napi_env env,napi_callback_info info) {
    napi_value value;
    size_t n = 1;
    napi_value handle;
    napi_get_cb_info(env, info, &n, &handle, NULL, NULL);
    NSWindow *window = n ? windowFromHandle(env, handle) : playerWindow;
    napi_create_int32(env,(int)window.screen.maximumFramesPerSecond,&value);
    return value;
}
// The minimized window's image is local to the Dock. It must follow the
// current track even when sharing with Now Playing is disabled or deferred.
static napi_value updateTile(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        NSWindow *window = playerWindow;
        if (!window) return NULL;
        NSDockTile *tile = window.dockTile;
        NSImage *image = nil;
        size_t n = 1, length = 0;
        napi_value input;
        void *bytes = NULL;
        bool buffer = false;
        if (window.miniaturized &&
            napi_get_cb_info(env, info, &n, &input, NULL, NULL) == napi_ok && n &&
            napi_is_buffer(env, input, &buffer) == napi_ok && buffer &&
            napi_get_buffer_info(env, input, &bytes, &length) == napi_ok && length)
            image = [[NSImage alloc] initWithData:[NSData dataWithBytes:bytes length:length]];
        if (image) {
            NSImageView *view = [[NSImageView alloc] initWithFrame:(NSRect){NSZeroPoint,tile.size}];
            view.imageScaling = NSImageScaleProportionallyUpOrDown;
            view.image = image;
            tile.contentView = view;
        } else if ([tile.contentView isKindOfClass:NSImageView.class]) {
            tile.contentView = nil;
        } else return NULL;
        [tile display];
    }
    return NULL;
}
static napi_value lowPower(napi_env env, napi_callback_info info) {
    napi_value enabled;
    napi_get_boolean(env, NSProcessInfo.processInfo.isLowPowerModeEnabled, &enabled);
    return enabled;
}
static void sendCommand(napi_env env, napi_value fn, void *ctx, void *data) {
    if (!env) return;
    napi_value action, receiver;
    napi_get_undefined(env, &receiver);
    napi_create_string_utf8(env, data, NAPI_AUTO_LENGTH, &action);
    napi_call_function(env, receiver, fn, 1, &action, NULL);
}
static void bindCommand(MPRemoteCommand *cmd, const char *name) {
    cmd.enabled = YES;
    id token = [cmd addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *event) {
        if (commands && napi_call_threadsafe_function(commands,(void *)name,napi_tsfn_nonblocking)==napi_ok)
            return MPRemoteCommandHandlerStatusSuccess;
        return MPRemoteCommandHandlerStatusCommandFailed;
    }];
    [bindings addObject:@[cmd,token]];
}
static void cleanup(void *ctx) {
    stopCaptionMonitor();
    stopDisplayLink();
    for (NSArray *pair in bindings) [(MPRemoteCommand *)pair[0] removeTarget:pair[1]];
    bindings = nil;
    if (powerToken) [NSNotificationCenter.defaultCenter removeObserver:powerToken];
    if (visibilityToken) [NSNotificationCenter.defaultCenter removeObserver:visibilityToken];
    visibilityToken = nil;
    powerToken = nil;
    if (commands) napi_release_threadsafe_function(commands,napi_tsfn_abort);
    commands = NULL;
}
static napi_value listenMedia(napi_env env, napi_callback_info info) {
    size_t n = 1;
    napi_value fn, label;
    napi_get_cb_info(env,info,&n,&fn,NULL,NULL);
    napi_create_string_utf8(env,"PureTune.MediaKeys",NAPI_AUTO_LENGTH,&label);
    napi_create_threadsafe_function(env,fn,NULL,label,16,1,NULL,NULL,NULL,sendCommand,&commands);
    napi_unref_threadsafe_function(env,commands);
    bindings = [NSMutableArray new];
    powerToken = [NSNotificationCenter.defaultCenter
        addObserverForName:NSProcessInfoPowerStateDidChangeNotification object:nil
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
            if (commands) napi_call_threadsafe_function(commands, (void *)"power", napi_tsfn_nonblocking);
        }];
    visibilityToken = [NSNotificationCenter.defaultCenter
        addObserverForName:NSWindowDidChangeOcclusionStateNotification object:playerWindow
        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
            if (commands) napi_call_threadsafe_function(commands, (void *)"occlusion", napi_tsfn_nonblocking);
        }];
    MPRemoteCommandCenter *c = MPRemoteCommandCenter.sharedCommandCenter;
    bindCommand(c.playCommand,"play");
    bindCommand(c.pauseCommand,"pause");
    bindCommand(c.togglePlayPauseCommand,"toggle");
    bindCommand(c.previousTrackCommand,"previous");
    bindCommand(c.nextTrackCommand,"next");
    napi_add_env_cleanup_hook(env,cleanup,NULL);
    return NULL;
}
static napi_value update(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        size_t n = 1, length;
        napi_value input;
        napi_get_cb_info(env,info,&n,&input,NULL,NULL);
        napi_get_value_string_utf8(env,input,NULL,0,&length);
        NSMutableData *data = [NSMutableData dataWithLength:length+1];
        napi_get_value_string_utf8(env,input,data.mutableBytes,length+1,NULL);
        data.length = length;
        NSDictionary *s = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        MPNowPlayingInfoCenter *center = MPNowPlayingInfoCenter.defaultCenter;
        NSDictionary *track = s[@"track"];
        if (![track isKindOfClass:NSDictionary.class]) {
            lastCover = nil;
            lastArtwork = nil;
            center.nowPlayingInfo = nil;
            center.playbackState = MPNowPlayingPlaybackStateStopped;
            return NULL;
        }
        BOOL playing = [s[@"playing"] boolValue];
        NSMutableDictionary *now = [@{ MPMediaItemPropertyTitle:track[@"name"] ?: @"",
            MPMediaItemPropertyArtist:track[@"artists"] ?: @"", MPMediaItemPropertyAlbumTitle:track[@"album"] ?: @"",
            MPNowPlayingInfoPropertyElapsedPlaybackTime:s[@"position"] ?: @0,
            MPNowPlayingInfoPropertyPlaybackRate:playing && ![s[@"seekPending"] boolValue] ? @1 : @0 } mutableCopy];
        // Keep the real elapsed time and playback state even while the full
        // timeline is pending. A missing duration must never be reported as 0.
        NSNumber *duration = s[@"duration"];
        if ([duration isKindOfClass:NSNumber.class]) now[MPMediaItemPropertyPlaybackDuration] = duration;
        NSString *cover = [s[@"art"] isKindOfClass:NSString.class] ? s[@"art"] : nil;
        if (lastCover != cover && ![lastCover isEqualToString:cover]) {
            lastCover = cover;
            NSImage *image = cover ? [[NSImage alloc] initWithData:[[NSData alloc] initWithBase64EncodedString:cover options:0]] : nil;
            lastArtwork = image ? [[MPMediaItemArtwork alloc] initWithBoundsSize:image.size requestHandler:^NSImage *(CGSize size) {return image;}] : nil;
        }
        if (lastArtwork) now[MPMediaItemPropertyArtwork] = lastArtwork;
        center.nowPlayingInfo = now;
        center.playbackState = playing ? MPNowPlayingPlaybackStatePlaying : MPNowPlayingPlaybackStatePaused;
    }
    return NULL;
}
static napi_value fontFamilies(napi_env env, napi_callback_info info) {
    napi_value names, name;
    napi_create_array(env,&names);
    uint32_t i=0;
    for (NSString *family in NSFontManager.sharedFontManager.availableFontFamilies) {
        if ([family hasPrefix:@"."]) continue;
        napi_create_string_utf8(env,family.UTF8String,NAPI_AUTO_LENGTH,&name);
        napi_set_element(env,names,i++,name);
    }
    return names;
}
NAPI_MODULE_INIT() {
    napi_value fn;
    napi_create_function(env,NULL,0,watchWindow,NULL,&fn);
    napi_set_named_property(env,exports,"watchWindow",fn);
    napi_create_function(env,NULL,0,watchCaption,NULL,&fn);
    napi_set_named_property(env,exports,"watchCaption",fn);
    napi_create_function(env,NULL,0,foreground,NULL,&fn);
    napi_set_named_property(env,exports,"foreground",fn);
    napi_create_function(env,NULL,0,preferRefresh,NULL,&fn);
    napi_set_named_property(env,exports,"preferRefresh",fn);
    napi_create_function(env,NULL,0,linkTarget,NULL,&fn);
    napi_set_named_property(env,exports,"linkTarget",fn);
    napi_create_function(env,NULL,0,linkHz,NULL,&fn);
    napi_set_named_property(env,exports,"linkHz",fn);
    napi_create_function(env,NULL,0,displayHz,NULL,&fn);
    napi_set_named_property(env,exports,"displayHz",fn);
    napi_create_function(env,NULL,0,obscured,NULL,&fn);
    napi_set_named_property(env,exports,"obscured",fn);
    napi_create_function(env,NULL,0,updateTile,NULL,&fn);
    napi_set_named_property(env,exports,"updateTile",fn);
    napi_create_function(env,NULL,0,lowPower,NULL,&fn);
    napi_set_named_property(env,exports,"lowPower",fn);
    napi_create_function(env,NULL,0,listenMedia,NULL,&fn);
    napi_set_named_property(env,exports,"listen",fn);
    napi_create_function(env,NULL,0,update,NULL,&fn);
    napi_set_named_property(env,exports,"update",fn);
    napi_create_function(env,NULL,0,fontFamilies,NULL,&fn);
    napi_set_named_property(env,exports,"fontFamilies",fn);
    return exports;
}
