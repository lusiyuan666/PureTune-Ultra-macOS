// Optional, local measurement for tests/visible-frames.cjs. Only the synthetic
// test window is included. Emit statistics, never image data or window titles.
import AppKit
import CoreMedia
import CoreVideo
import Foundation
import ScreenCaptureKit

enum ProbeError: Error {
    case invalidArguments, captureAccessUnavailable, missingTestWindow, displayChanged
    case noFrameSamples, invalidFormat
}

private struct Frame {
    let ticks: UInt64
    let changed: Bool
}

// All sample handling and reduction are serialized on queue. Keep only the
// previous sparse luminance grid, excluding the cover, titlebar and controls.
private final class LyricSamples: NSObject, SCStreamOutput {
    let queue = DispatchQueue(label: "puretune.visible-frames")
    private var last = [Int]()
    private var samples = [Frame]()
    private var invalid = 0
    private var idle = 0

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer,
                of type: SCStreamOutputType) {
        guard type == .screen, sample.isValid,
              let metadata = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
                as? [[SCStreamFrameInfo: Any]],
              let info = metadata.first,
              let status = info[.status] as? Int else { return }
        if status == SCFrameStatus.idle.rawValue { idle += 1 }
        guard status == SCFrameStatus.complete.rawValue else { return }
        guard let stamp = info[.displayTime] as? UInt64, stamp > (samples.last?.ticks ?? 0),
              let image = CMSampleBufferGetImageBuffer(sample),
              CVPixelBufferGetPixelFormatType(image) == kCVPixelFormatType_32BGRA,
              CVPixelBufferLockBaseAddress(image, .readOnly) == kCVReturnSuccess else {
            invalid += 1
            return
        }
        defer { CVPixelBufferUnlockBaseAddress(image, .readOnly) }
        guard let raw = CVPixelBufferGetBaseAddress(image) else {
            invalid += 1
            return
        }
        let w = CVPixelBufferGetWidth(image), h = CVPixelBufferGetHeight(image)
        let data = raw.assumingMemoryBound(to: UInt8.self)
        let pitch = CVPixelBufferGetBytesPerRow(image)
        var points = 0, index = 0
        for y in stride(from: h * 24 / 100, to: h * 76 / 100, by: 2) {
            for x in stride(from: w * 55 / 100, to: w * 95 / 100, by: 3) {
                let i = y * pitch + x * 4
                let gray = (Int(data[i + 2]) * 2 + Int(data[i + 1]) * 5 + Int(data[i])) / 8
                if index < last.count {
                    if abs(last[index] - gray) > 2 { points += 1 }
                    last[index] = gray
                } else {
                    last.append(gray)
                }
                index += 1
            }
        }
        samples.append(Frame(ticks: stamp, changed: points >= 5))
    }

    func summary(start: UInt64, end: UInt64) throws -> Data {
        var tb = mach_timebase_info_data_t()
        mach_timebase_info(&tb)
        let scale = Double(tb.numer) / Double(tb.denom) / 1e6
        func ms(_ ticks: UInt64) -> Double { Double(ticks) * scale }
        func round3(_ x: Double) -> Double { (x * 1000).rounded() / 1000 }
        guard invalid == 0 else { throw ProbeError.invalidFormat }
        let selected = samples.filter {
            $0.ticks >= start && $0.ticks <= end && ms($0.ticks - start) >= 80 && ms(end - $0.ticks) >= 140
        }
        guard selected.count >= 30, let first = selected.first, let final = selected.last,
              ms(final.ticks - first.ticks) >= ms(end - start) - 450 else { throw ProbeError.noFrameSamples }
        let changes = selected.dropFirst().filter(\.changed)
        let elapsed = ms(final.ticks - first.ticks)
        let intervals = selected.count - 1
        var previous = first.ticks
        var gaps = changes.map { next -> Double in
            defer { previous = next.ticks }
            return ms(next.ticks - previous)
        }
        // A held final frame must also count towards the longest interval.
        if final.ticks > previous { gaps.append(ms(final.ticks - previous)) }
        gaps.sort()
        guard !gaps.isEmpty else { throw ProbeError.noFrameSamples }
        return try JSONSerialization.data(withJSONObject: [
            "recordingMs": round3(ms(end - start)), "milliseconds": round3(elapsed),
            "frameIntervals": intervals,
            "captureHz": round3(1000 * Double(intervals) / elapsed),
            "changes": changes.count, "held": intervals - changes.count,
            "visibleHz": round3(1000 * Double(changes.count) / elapsed),
            "p95": round3(gaps[gaps.count * 95 / 100]), "max": round3(gaps[gaps.count - 1]),
            "idleNotifications": idle, "gridPoints": last.count,
        ], options: [.sortedKeys])
    }
}

@main struct VisibleFrames {
    @MainActor static func main() async {
        do {
            _ = NSApplication.shared
            NSApplication.shared.setActivationPolicy(.prohibited)
            let args = CommandLine.arguments
            guard args.count == 5, let pid = pid_t(args[1]), pid > 0,
                  let number = CGWindowID(args[2]), let seconds = UInt64(args[3]),
                  (3...30).contains(seconds), let nonce = UUID(uuidString: args[4]),
                  let running = NSRunningApplication(processIdentifier: pid),
                  ["com.lusiyuan666.puretune.ultra", "com.github.Electron"].contains(running.bundleIdentifier ?? "")
            else { throw ProbeError.invalidArguments }
            guard CGPreflightScreenCaptureAccess() else { throw ProbeError.captureAccessUnavailable }
            let list = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
            guard let window = list.windows.first(where: {
                $0.windowID == number && $0.owningApplication?.processID == pid &&
                $0.windowLayer == 0 && $0.title == "PureTune test " + nonce.uuidString
            }) else { throw ProbeError.missingTestWindow }
            guard let display = list.displays.first(where: { $0.frame.contains(window.frame) })
            else { throw ProbeError.displayChanged }
            // Restrict the source to the single verified window, even if it
            // becomes obscured. A crop of the whole display is insufficient.
            let filter = SCContentFilter(display: display, including: [window])
            filter.includeMenuBar = false
            let config = SCStreamConfiguration()
            config.includeChildWindows = false
            config.capturesAudio = false
            config.showsCursor = false
            config.ignoreShadowsDisplay = true
            config.sourceRect = window.frame.offsetBy(dx: -display.frame.minX, dy: -display.frame.minY)
            config.width = 768
            config.height = Int((768 * window.frame.height / window.frame.width).rounded())
            config.pixelFormat = kCVPixelFormatType_32BGRA
            config.minimumFrameInterval = .zero
            config.queueDepth = 5
            let stream = SCStream(filter: filter, configuration: config, delegate: nil)
            let meter = LyricSamples()
            try stream.addStreamOutput(meter, type: .screen, sampleHandlerQueue: meter.queue)
            try await stream.startCapture()
            let start = mach_absolute_time()
            try await Task.sleep(nanoseconds: seconds * 1_000_000_000)
            let end = mach_absolute_time()
            try await stream.stopCapture()
            let result = try meter.queue.sync { try meter.summary(start: start, end: end) }
            FileHandle.standardOutput.write(result)
        } catch {
            FileHandle.standardError.write(Data("ScreenCaptureKit probe failed: \(error)\n".utf8))
            exit(1)
        }
    }
}
