// No privileges. The downloaded bundle has already passed the pinned release
// signature, digest, identifier, version and codesign checks in the parent.
import AppKit
import Darwin

let args = CommandLine.arguments
let fs = FileManager.default
guard args.count == 6, let parent = Int32(args[1]), parent == getppid(),
      UUID(uuidString: args[5]) != nil else { exit(2) }
let target = URL(fileURLWithPath: args[2]).standardizedFileURL
let stage = URL(fileURLWithPath: args[3]).standardizedFileURL
let home = URL(fileURLWithPath: args[4])
let nonce = args[5]
let receipt = home.appendingPathComponent("Updates/ready-" + nonce)
let staged = stage.appendingPathComponent("PureTune Ultra.app")
let current = Bundle.main.executableURL!.resolvingSymlinksInPath()
guard target.lastPathComponent == "PureTune Ultra.app",
      current.path == target.appendingPathComponent("Contents/Resources/UpdateHelper").path,
      stage.deletingLastPathComponent().path == target.deletingLastPathComponent().path,
      stage.lastPathComponent.hasPrefix(".PureTune-Update-"),
      stage.resolvingSymlinksInPath().path == stage.path,
      target.resolvingSymlinksInPath().path == target.path,
      staged.resolvingSymlinksInPath().path == staged.path,
      let previous = Bundle(url:target), let next = Bundle(url:staged),
      previous.bundleIdentifier == "com.lusiyuan666.puretune.ultra",
      previous.bundleIdentifier == next.bundleIdentifier else { exit(3) }

func swap() -> Bool {
    renamex_np(target.path, staged.path, UInt32(RENAME_SWAP)) == 0
}
func launch(_ flag: String) async throws -> NSRunningApplication {
    let config = NSWorkspace.OpenConfiguration()
    config.createsNewApplicationInstance = true
    config.arguments = ["--user-data-dir=" + home.path, flag]
    return try await NSWorkspace.shared.openApplication(at:target,configuration:config)
}
func pauseTick() async { try? await Task.sleep(nanoseconds: 100_000_000) }
func clearStage() { try? fs.removeItem(at:stage) }
func restoreLaunch() async {
    _ = try? await launch("--pt-update-failed")
}
FileHandle.standardOutput.write(Data("READY\n".utf8))
for _ in 0..<300 {
    if kill(parent,0) != 0 { break }
    await pauseTick()
}
guard kill(parent,0) != 0 else { clearStage(); exit(4) }
// Atomic exchange means even a power loss cannot leave the application path empty.
guard swap() else { clearStage(); await restoreLaunch(); exit(5) }
do {
    let updated = try await launch("--pt-upgrade=" + nonce)
    for _ in 0..<900 {
        if updated.isTerminated { break }
        if fs.fileExists(atPath: receipt.path) {
            try? fs.removeItem(at:receipt)
            clearStage()
            exit(0)
        }
        await pauseTick()
    }
    if !updated.isTerminated {
        updated.terminate()
        for _ in 0..<80 {
            if updated.isTerminated { break }
            await pauseTick()
        }
        // Never remove an active app or kill a user's new session.
        if !updated.isTerminated { exit(6) }
    }
} catch { /* Launch Services rejected the replacement. Roll back. */ }
guard swap() else { exit(7) }
clearStage()
await restoreLaunch()
exit(8)
