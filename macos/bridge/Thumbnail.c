// Decode local tags and manual album art at the destination scale. ImageIO
// downsamples JPEG data before it crosses the core/renderer boundary.
#include <CoreFoundation/CoreFoundation.h>
#include <CoreGraphics/CoreGraphics.h>
#include <ImageIO/ImageIO.h>

// The caller owns image. Managed code copies the encoded data before releasing the handle.
static CFDataRef encodeImage(CGImageRef image, CFStringRef type, CFIndex limit,
                             const UInt8 **result, int *length) {
    CFMutableDataRef buf = CFDataCreateMutable(NULL, 0);
    if (!buf) return NULL;
    CGImageDestinationRef dest = CGImageDestinationCreateWithData(buf, type, 1, NULL);
    bool ok = false;
    if (dest) {
        CGImageDestinationAddImage(dest, image, NULL);
        ok = CGImageDestinationFinalize(dest);
        CFRelease(dest);
    }
    CFIndex count = CFDataGetLength(buf);
    if (!ok || count <= 0 || count > limit) {
        CFRelease(buf);
        return NULL;
    }
    *length = (int)count;
    *result = CFDataGetBytePtr(buf);
    return buf;
}

CFDataRef PTThumbnail(const UInt8 *data, int count, int side, const UInt8 **result, int *length) {
    *result = NULL;
    *length = 0;
    if (!data || count < 12 || count > 16 * 1024 * 1024 || side < 32 || side > 1200) return NULL;
    CFDataRef input = CFDataCreateWithBytesNoCopy(NULL, data, count, kCFAllocatorNull);
    if (!input) return NULL;
    CGImageSourceRef source = CGImageSourceCreateWithData(input, NULL);
    CFRelease(input);
    if (!source) return NULL;

    // Prevent hostile file metadata from forcing an unbounded full image decode.
    CFDictionaryRef info = CGImageSourceCopyPropertiesAtIndex(source, 0, NULL);
    int width = 0, height = 0;
    if (info) {
        CFNumberRef w = CFDictionaryGetValue(info, kCGImagePropertyPixelWidth);
        CFNumberRef h = CFDictionaryGetValue(info, kCGImagePropertyPixelHeight);
        if (w && CFGetTypeID(w) == CFNumberGetTypeID()) CFNumberGetValue(w, kCFNumberIntType, &width);
        if (h && CFGetTypeID(h) == CFNumberGetTypeID()) CFNumberGetValue(h, kCFNumberIntType, &height);
        CFRelease(info);
    }
    if (width < 1 || height < 1 || (int64_t)width * height > 100000000) {
        CFRelease(source);
        return NULL;
    }
    CFNumberRef pixels = CFNumberCreate(NULL, kCFNumberIntType, &side);
    const void *keys[] = { kCGImageSourceCreateThumbnailFromImageAlways, kCGImageSourceThumbnailMaxPixelSize,
                          kCGImageSourceCreateThumbnailWithTransform, kCGImageSourceShouldCacheImmediately };
    const void *values[] = { kCFBooleanTrue, pixels, kCFBooleanTrue, kCFBooleanTrue };
    CFDictionaryRef options = CFDictionaryCreate(NULL, keys, values, 4, &kCFTypeDictionaryKeyCallBacks,
                                                  &kCFTypeDictionaryValueCallBacks);
    CGImageRef image = options ? CGImageSourceCreateThumbnailAtIndex(source, 0, options) : NULL;
    if (options) CFRelease(options);
    CFRelease(pixels);
    CFRelease(source);
    if (!image) return NULL;

    CGImageAlphaInfo alpha = CGImageGetAlphaInfo(image);
    bool opaque = alpha == kCGImageAlphaNone || alpha == kCGImageAlphaNoneSkipLast ||
                  alpha == kCGImageAlphaNoneSkipFirst;
    CFDataRef dataOut = encodeImage(image, opaque ? CFSTR("public.jpeg") : CFSTR("public.png"),
                                    16 * 1024 * 1024, result, length);
    CGImageRelease(image);
    return dataOut;
}

// AlbumBackdrops supplies an opaque, top-down BGRA raster. Encode on the
// core's worker, before the image crosses the process boundary. In particular,
// no PNG compression runs on AppKit's event loop during a track change.
CFDataRef PTBackdropPNG(const UInt8 *bytes, int count, int side, const UInt8 **result, int *length) {
    *result = NULL;
    *length = 0;
    if (!bytes || (side != 512 && side != 576) || count != side * side * 4) return NULL;

    // ImageIO can retain its image during encoding. Give it an owned copy
    // independent of the lifetime of the managed buffer.
    CFDataRef pixels = CFDataCreate(NULL, bytes, count);
    if (!pixels) return NULL;
    CGDataProviderRef provider = CGDataProviderCreateWithCFData(pixels);
    CFRelease(pixels);
    if (!provider) return NULL;
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGImageRef image = space ? CGImageCreate(side, side, 8, 32, side * 4, space,
        kCGBitmapByteOrder32Little | kCGImageAlphaNoneSkipFirst,
        provider, NULL, false, kCGRenderingIntentDefault) : NULL;
    if (space) CGColorSpaceRelease(space);
    CGDataProviderRelease(provider);
    if (!image) return NULL;

    CFDataRef png = encodeImage(image, CFSTR("public.png"), 2 * 1024 * 1024, result, length);
    CGImageRelease(image);
    return png;
}

void PTReleaseThumbnail(CFDataRef data) {
    if (data) CFRelease(data);
}
