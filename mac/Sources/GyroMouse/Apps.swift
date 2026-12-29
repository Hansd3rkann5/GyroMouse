import AppKit

/// The apps that are in the Dock right now, so the phone can switch to them directly.
@MainActor
enum Apps {
    private static var icons: [pid_t: String] = [:]

    static func running() -> [NSRunningApplication] {
        NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !$0.isTerminated }
    }

    /// PNG as base64, small enough to send one per message.
    static func icon(of app: NSRunningApplication) -> String? {
        if let cached = icons[app.processIdentifier] { return cached }
        let size = 96
        guard let image = app.icon,
              let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
                                            samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        image.draw(in: NSRect(x: 0, y: 0, width: size, height: size))
        NSGraphicsContext.restoreGraphicsState()
        guard let png = bitmap.representation(using: .png, properties: [:]) else { return nil }
        let encoded = png.base64EncodedString()
        icons[app.processIdentifier] = encoded
        return encoded
    }

    /// Like a click in the Dock: brings the app forward and reopens a window if it has none.
    static func focus(_ pid: pid_t) {
        guard let app = running().first(where: { $0.processIdentifier == pid }) else { return }
        app.unhide()
        guard let url = app.bundleURL else {
            app.activate()
            return
        }
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        NSWorkspace.shared.openApplication(at: url, configuration: configuration)
    }
}
