import AppKit
import Carbon.HIToolbox
import IOKit.pwr_mgt

/// Turns decoded commands into system events.
@MainActor
final class Injector {
    /// Test mode: print what would happen instead of touching the system.
    private let dryRun = ProcessInfo.processInfo.environment["GYROMOUSE_DRYRUN"] != nil
    private let source = CGEventSource(stateID: .hidSystemState)
    private var held: Set<Int> = []
    private var fraction = CGPoint.zero
    private var clickCount: Int64 = 1
    private var lastClick = (time: Date.distantPast, point: CGPoint.zero, button: -1)
    private var activity: IOPMAssertionID = 0
    private var lastActivity = Date.distantPast

    var holdingButtons: Bool { !held.isEmpty }

    func handle(_ command: [String: Any]) {
        guard let type = command["t"] as? String else { return }
        if dryRun {
            let line = (try? JSONSerialization.data(withJSONObject: command, options: [.sortedKeys, .fragmentsAllowed]))
                .flatMap { String(data: $0, encoding: .utf8) } ?? type
            FileHandle.standardError.write(Data("CMD \(line)\n".utf8))
        }
        wakeDisplay()

        func number(_ key: String) -> Double {
            let value = (command[key] as? NSNumber)?.doubleValue ?? 0
            return value.isFinite ? min(max(value, -4000), 4000) : 0
        }
        let string = command["k"] as? String ?? ""

        switch type {
        case "m": move(dx: number("x"), dy: number("y"))
        case "s": scroll(dx: number("x"), dy: number("y"))
        case "b": button(Int(number("b")), down: number("d") == 1, single: command["single"] as? Bool ?? false)
        case "c":
            let which = Int(number("b"))
            button(which, down: true)
            button(which, down: false)
        case "k": key(string, mods: command["mods"] as? [String] ?? [])
        case "x": type_(command["s"] as? String ?? "")
        case "md": media(string)
        case "a": action(string)
        case "release": releaseAll()
        default: break
        }
    }

    func releaseAll() {
        for which in held { button(which, down: false) }
    }

    // MARK: pointer

    private var location: CGPoint { CGEvent(source: nil)?.location ?? .zero }

    private func move(dx: Double, dy: Double) {
        let now = location
        var target = CGPoint(x: now.x + dx + fraction.x, y: now.y + dy + fraction.y)
        let whole = CGPoint(x: target.x.rounded(), y: target.y.rounded())
        fraction = CGPoint(x: target.x - whole.x, y: target.y - whole.y)
        target = clamp(whole)

        let (type, button): (CGEventType, CGMouseButton) =
            held.contains(0) ? (.leftMouseDragged, .left)
            : held.contains(1) ? (.rightMouseDragged, .right)
            : held.contains(2) ? (.otherMouseDragged, .center)
            : (.mouseMoved, .left)
        guard let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: target,
                                  mouseButton: button) else { return }
        event.setIntegerValueField(.mouseEventDeltaX, value: Int64(dx.rounded()))
        event.setIntegerValueField(.mouseEventDeltaY, value: Int64(dy.rounded()))
        if !held.isEmpty { event.setIntegerValueField(.mouseEventClickState, value: clickCount) }
        post(event)
    }

    /// Keeps the pointer on a screen, also with several displays of different sizes.
    private func clamp(_ point: CGPoint) -> CGPoint {
        var ids = [CGDirectDisplayID](repeating: 0, count: 16)
        var count: UInt32 = 0
        CGGetActiveDisplayList(16, &ids, &count)
        let frames = ids.prefix(Int(count)).map { CGDisplayBounds($0) }
        if frames.contains(where: { $0.contains(point) }) { return point }
        let candidates = frames.map {
            CGPoint(x: min(max(point.x, $0.minX), $0.maxX - 1), y: min(max(point.y, $0.minY), $0.maxY - 1))
        }
        return candidates.min { hypot($0.x - point.x, $0.y - point.y) < hypot($1.x - point.x, $1.y - point.y) } ?? point
    }

    private func button(_ which: Int, down: Bool, single: Bool = false) {
        guard (0...2).contains(which) else { return }
        if down == held.contains(which) { return }
        let point = location
        if down {
            held.insert(which)
            let quick = Date().timeIntervalSince(lastClick.time) < NSEvent.doubleClickInterval
            let near = hypot(point.x - lastClick.point.x, point.y - lastClick.point.y) < 6
            clickCount = !single && quick && near && lastClick.button == which ? clickCount + 1 : 1
            lastClick = (Date(), point, which)
        } else {
            held.remove(which)
        }
        let types: [(CGEventType, CGEventType, CGMouseButton)] = [
            (.leftMouseDown, .leftMouseUp, .left), (.rightMouseDown, .rightMouseUp, .right),
            (.otherMouseDown, .otherMouseUp, .center),
        ]
        let (press, release, mouseButton) = types[which]
        guard let event = CGEvent(mouseEventSource: source, mouseType: down ? press : release,
                                  mouseCursorPosition: point, mouseButton: mouseButton) else { return }
        event.setIntegerValueField(.mouseEventClickState, value: clickCount)
        post(event)
    }

    private func scroll(dx: Double, dy: Double) {
        guard let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2,
                                  wheel1: Int32(dy), wheel2: Int32(dx), wheel3: 0) else { return }
        post(event)
    }

    // MARK: keyboard

    private static let modifiers: [String: (Int, CGEventFlags)] = [
        "cmd": (kVK_Command, .maskCommand), "shift": (kVK_Shift, .maskShift),
        "alt": (kVK_Option, .maskAlternate), "ctrl": (kVK_Control, .maskControl),
    ]

    private func key(_ name: String, mods: [String]) {
        guard let code = Keys.code(for: name) else {
            if mods.isEmpty || mods == ["shift"] { type_(mods.isEmpty ? name : name.uppercased()) }
            return
        }
        press(code, mods: mods)
    }

    private func press(_ code: Int, mods: [String]) {
        let active = mods.compactMap { Self.modifiers[$0] }
        var flags: CGEventFlags = []
        for (modifier, flag) in active {
            flags.insert(flag)
            keyEvent(modifier, down: true, flags: flags)
        }
        // arrows and function keys carry these flags on real keyboards; system shortcuts require them
        var keyFlags = flags
        if [kVK_LeftArrow, kVK_RightArrow, kVK_UpArrow, kVK_DownArrow].contains(code) {
            keyFlags.formUnion([.maskSecondaryFn, .maskNumericPad])
        } else if Keys.named.values.contains(code), ![kVK_Return, kVK_Tab, kVK_Space, kVK_Delete, kVK_Escape].contains(code) {
            keyFlags.insert(.maskSecondaryFn)
        }
        keyEvent(code, down: true, flags: keyFlags)
        keyEvent(code, down: false, flags: keyFlags)
        for (modifier, flag) in active.reversed() {
            flags.remove(flag)
            keyEvent(modifier, down: false, flags: flags)
        }
    }

    private func keyEvent(_ code: Int, down: Bool, flags: CGEventFlags) {
        guard let event = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: down) else { return }
        event.flags = flags
        post(event)
    }

    /// Types arbitrary Unicode, independent of the keyboard layout.
    private func type_(_ text: String) {
        var chunk: [UniChar] = []
        func flush() {
            guard !chunk.isEmpty else { return }
            for down in [true, false] {
                guard let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down) else { continue }
                event.flags = []
                event.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
                post(event)
            }
            chunk.removeAll()
        }
        for character in text.prefix(4000) {
            if character.isNewline {
                flush()
                press(kVK_Return, mods: [])
            } else if character == "\t" {
                flush()
                press(kVK_Tab, mods: [])
            } else {
                let units = Array(String(character).utf16)
                if chunk.count + units.count > 20 { flush() }
                chunk.append(contentsOf: units)
            }
        }
        flush()
    }

    // MARK: media and system

    private static let mediaKeys: [String: Int32] = [
        "volup": 0, "voldown": 1, "briup": 2, "bridown": 3, "mute": 7, "play": 16, "next": 17, "prev": 18,
    ]

    private func media(_ name: String) {
        guard let key = Self.mediaKeys[name] else { return }
        for state in [0xA, 0xB] {
            let event = NSEvent.otherEvent(
                with: .systemDefined, location: .zero, modifierFlags: NSEvent.ModifierFlags(rawValue: UInt(state << 8)),
                timestamp: 0, windowNumber: 0, context: nil, subtype: 8, data1: Int((key << 16) | Int32(state << 8)), data2: -1)
            if let cgEvent = event?.cgEvent { post(cgEvent) }
        }
    }

    private func action(_ name: String) {
        let shortcuts: [String: (String, [String])] = [
            "spaceLeft": ("left", ["ctrl"]), "spaceRight": ("right", ["ctrl"]),
            "appWindows": ("down", ["ctrl"]), "appSwitch": ("tab", ["cmd"]),
            "spotlight": ("space", ["cmd"]), "closeWindow": ("w", ["cmd"]), "quitApp": ("q", ["cmd"]),
            "screenshot": ("4", ["cmd", "shift"]), "lock": ("q", ["cmd", "ctrl"]),
            "zoomIn": ("+", ["cmd"]), "zoomOut": ("-", ["cmd"]),
            "copy": ("c", ["cmd"]), "paste": ("v", ["cmd"]), "undo": ("z", ["cmd"]), "selectAll": ("a", ["cmd"]),
        ]
        switch name {
        case "missionControl": missionControl([])
        case "desktop": missionControl(["1"])
        case "screenshot": press(kVK_ANSI_4, mods: ["cmd", "shift"])
        default:
            guard let (key, mods) = shortcuts[name] else { return }
            if name == "zoomIn", Keys.code(for: key) == nil {
                press(kVK_ANSI_Equal, mods: mods)  // US layouts have "+" on the "=" key
            } else {
                self.key(key, mods: mods)
            }
        }
    }

    /// Calling the app is reliable even if the user changed the keyboard shortcuts. "1" shows the desktop.
    private func missionControl(_ arguments: [String]) {
        guard !dryRun else { return }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/System/Applications/Mission Control.app/Contents/MacOS/Mission Control")
        process.arguments = arguments
        try? process.run()
    }

    private func post(_ event: CGEvent) {
        if !dryRun { event.post(tap: .cghidEventTap) }
    }

    private func wakeDisplay() {
        guard !dryRun, Date().timeIntervalSince(lastActivity) > 5 else { return }
        lastActivity = Date()
        IOPMAssertionDeclareUserActivity("GyroMouse input" as CFString, kIOPMUserActiveLocal, &activity)
    }
}
