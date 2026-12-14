import AppKit
// Draw the five original waveform bars at each backing resolution.
func render(_ name:String, _ n:Int, tray:Bool = false) {
    let rep = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:n,pixelsHigh:n,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
    let context = NSGraphicsContext(bitmapImageRep: rep)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    let scale = CGFloat(n)/1024
    context.cgContext.scaleBy(x:scale,y:scale)
    if !tray {
        let path = NSBezierPath(roundedRect:CGRect(x:100,y:100,width:824,height:824),xRadius:189,yRadius:189)
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.23)
        shadow.shadowOffset = CGSize(width:0,height:-12*scale)
        shadow.shadowBlurRadius = 24*scale
        NSGraphicsContext.saveGraphicsState()
        shadow.set()
        NSColor.systemRed.setFill()
        path.fill()
        NSGraphicsContext.restoreGraphicsState()
        NSGradient(starting:NSColor(srgbRed:1,green:0.19,blue:0.32,alpha:1),ending:NSColor(srgbRed:0.8,green:0.06,blue:0.19,alpha:1))!.draw(in:path,angle:-70)
    }
    for (i,h) in [180,350,510,310,172].enumerated(){
        let k:CGFloat = tray ? 1.5 : 1
        let w = (tray ? 80 : 74)*k
        (tray ? NSColor.black : NSColor.white.withAlphaComponent(i == 0 || i == 4 ? 0.84 : 1)).setFill()
        NSBezierPath(roundedRect:CGRect(x:512+CGFloat(i-2)*120*k-w/2,y:512-CGFloat(h)*k/2,width:w,height:CGFloat(h)*k),xRadius:w/2,yRadius:w/2).fill()
    }
    NSGraphicsContext.restoreGraphicsState()
    try! rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:name))
}
for n in [16,32,128,256,512] {
    render(".build/App.iconset/icon_\(n)x\(n).png",n)
    render(".build/App.iconset/icon_\(n)x\(n)@2x.png",n*2)
}
render("app/generated/tray.png",68,tray:true)
render("app/generated/brand.png",128)
