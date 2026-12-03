import AppKit
import CoreGraphics
import Foundation

// Public CoreGraphics modes only: no private virtual displays, persistent defaults,
// extra dependency, sandbox bypass or changes to a developer's physical display.
let configure = CommandLine.arguments.dropFirst() == ["--configure-ci"]
let check = CommandLine.arguments.dropFirst() == ["--check"]
func fail(_ reason: String) -> Never {
  print("ELECTRON_ENVIRONMENT_PRECONDITION: \(reason)")
  exit(1)
}
guard configure || check else { fail("use --check or --configure-ci") }
#if !arch(arm64)
fail("this display setup is for macOS ARM64 only")
#endif
if configure {
  let env = ProcessInfo.processInfo.environment
  guard env["GITHUB_ACTIONS"] == "true", env["RUNNER_OS"] == "macOS", env["RUNNER_ARCH"] == "ARM64" else {
    fail("display changes are restricted to the ephemeral macOS ARM64 Actions runner")
  }
}
let display = CGMainDisplayID()
func dimensions() -> [String: Any] {
  let bounds = CGDisplayBounds(display)
  let screen = NSScreen.screens.first { ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display }
  let area = screen?.visibleFrame ?? .zero
  return ["bounds": ["x": bounds.origin.x, "y": bounds.origin.y, "width": bounds.width, "height": bounds.height],
    "appKitVisibleFrame": ["x": area.origin.x, "y": area.origin.y, "width": area.width, "height": area.height],
    "scaleFactor": screen?.backingScaleFactor ?? 0]
}
func sufficient() -> Bool {
  let screen = NSScreen.screens.first { ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display }
  return (screen?.visibleFrame.width ?? 0) >= 1680 && (screen?.visibleFrame.height ?? 0) >= 900
}
func emit(_ phase: String, _ extra: [String: Any] = [:]) {
  var record: [String: Any] = ["phase": phase, "display": dimensions(), "requiredWorkArea": ["width": 1680, "height": 900]]
  for (key, value) in extra { record[key] = value }
  let data = try! JSONSerialization.data(withJSONObject: record, options: [.sortedKeys])
  print(String(data: data, encoding: .utf8)!)
}
let modes = CGDisplayCopyAllDisplayModes(display, nil) as? [CGDisplayMode] ?? []
emit("before", ["availableModes": modes.map { ["width": $0.width, "height": $0.height, "pixelWidth": $0.pixelWidth, "pixelHeight": $0.pixelHeight] }])
if !sufficient() && configure {
  // Leave room for the menu bar and Dock. Actual workArea is checked afterwards.
  guard let mode = modes.filter({ $0.width >= 1920 && $0.height >= 1080 })
    .sorted(by: { $0.width * $0.height < $1.width * $1.height }).first else {
    fail("no supported display mode can provide the E2E geometry; available modes are logged above")
  }
  var configuration: CGDisplayConfigRef?
  guard CGBeginDisplayConfiguration(&configuration) == .success, let configuration else { fail("cannot begin display configuration") }
  let status = CGConfigureDisplayWithDisplayMode(configuration, display, mode, nil)
  guard status == .success else {
    CGCancelDisplayConfiguration(configuration)
    fail("supported mode configuration failed: \(status.rawValue)")
  }
  guard CGCompleteDisplayConfiguration(configuration, .forSession) == .success else { fail("cannot apply the session-only display mode") }
  let deadline = Date().addingTimeInterval(5)
  while !sufficient() && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.1)) }
}
emit("after")
guard sufficient() else { fail("actual workArea must provide at least 1680×900 points; tests were not run") }
print("ELECTRON_DISPLAY_READY")
