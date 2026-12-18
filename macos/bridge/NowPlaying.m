#import <AppKit/AppKit.h>
#import <MediaPlayer/MediaPlayer.h>
#include <node_api.h>

// Commands arrive on arbitrary MediaPlayer threads, never call V8 there.
static napi_threadsafe_function commands;
static NSMutableArray *bindings;
static id powerToken, visibilityToken;
static __weak NSWindow *playerWindow;
static NSImage *lastImage;
static NSString *lastCover;
static MPMediaItemArtwork *lastArtwork;

// The handle comes only from BrowserWindow.getNativeWindowHandle in main.
static napi_value watchWindow(napi_env env, napi_callback_info info) {
    size_t n = 1, length = 0;
    napi_value handle;
    void *data = NULL;
    napi_get_cb_info(env, info, &n, &handle, NULL, NULL);
    if (napi_get_buffer_info(env, handle, &data, &length) == napi_ok && length == sizeof(void *)) {
        NSView *view = (__bridge NSView *)(*(void **)data);
        playerWindow = view.window;
    }
    return NULL;
}
static napi_value obscured(napi_env env, napi_callback_info info) {
    napi_value result;
    NSWindow *window = playerWindow;
    napi_get_boolean(env, window && !(window.occlusionState & NSWindowOcclusionStateVisible), &result);
    return result;
}
static void refreshTile(void) {
    NSWindow *window = playerWindow;
    if (!window) return;
    NSDockTile *tile = window.dockTile;
    if (window.miniaturized && lastImage) {
        NSImageView *view = [[NSImageView alloc] initWithFrame:(NSRect){NSZeroPoint,tile.size}];
        view.imageScaling = NSImageScaleProportionallyUpOrDown;
        view.image = lastImage;
        tile.contentView = view;
    } else if ([tile.contentView isKindOfClass:NSImageView.class]) {
        tile.contentView = nil;
    } else return;
    [tile display];
}
static napi_value updateTile(napi_env env, napi_callback_info info) {
    refreshTile();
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
            lastImage = nil;
            lastCover = nil;
            lastArtwork = nil;
            refreshTile();
            center.nowPlayingInfo = nil;
            center.playbackState = MPNowPlayingPlaybackStateStopped;
            return NULL;
        }
        BOOL playing = [s[@"playing"] boolValue];
        NSMutableDictionary *now = [@{ MPMediaItemPropertyTitle:track[@"name"],
            MPMediaItemPropertyArtist:track[@"artists"], MPMediaItemPropertyAlbumTitle:track[@"album"],
            MPMediaItemPropertyPlaybackDuration:s[@"duration"], MPNowPlayingInfoPropertyElapsedPlaybackTime:s[@"position"],
            MPNowPlayingInfoPropertyPlaybackRate:playing ? @1 : @0 } mutableCopy];
        NSString *cover = [s[@"art"] isKindOfClass:NSString.class] ? s[@"art"] : nil;
        if (lastCover != cover && ![lastCover isEqualToString:cover]) {
            lastCover = cover;
            NSImage *image = cover ? [[NSImage alloc] initWithData:[[NSData alloc] initWithBase64EncodedString:cover options:0]] : nil;
            lastImage = image;
            lastArtwork = image ? [[MPMediaItemArtwork alloc] initWithBoundsSize:image.size requestHandler:^NSImage *(CGSize size) {return image;}] : nil;
            refreshTile();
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
