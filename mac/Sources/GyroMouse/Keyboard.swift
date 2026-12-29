import Carbon.HIToolbox
import CoreGraphics

/// Key codes for named keys and, via the active keyboard layout, for characters (QWERTZ safe).
@MainActor
enum Keys {
    static let named: [String: Int] = [
        "enter": kVK_Return, "tab": kVK_Tab, "space": kVK_Space, "backspace": kVK_Delete,
        "forwarddelete": kVK_ForwardDelete, "escape": kVK_Escape,
        "left": kVK_LeftArrow, "right": kVK_RightArrow, "up": kVK_UpArrow, "down": kVK_DownArrow,
        "home": kVK_Home, "end": kVK_End, "pageup": kVK_PageUp, "pagedown": kVK_PageDown,
        "f1": kVK_F1, "f2": kVK_F2, "f3": kVK_F3, "f4": kVK_F4, "f5": kVK_F5, "f6": kVK_F6,
        "f7": kVK_F7, "f8": kVK_F8, "f9": kVK_F9, "f10": kVK_F10, "f11": kVK_F11, "f12": kVK_F12,
    ]

    private static var cache: (layout: String, codes: [String: Int]) = ("", [:])

    static func code(for key: String) -> Int? {
        named[key] ?? characters()[key]
    }

    private static func characters() -> [String: Int] {
        guard let source = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(),
              let idPointer = TISGetInputSourceProperty(source, kTISPropertyInputSourceID),
              let dataPointer = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return [:] }
        let id = Unmanaged<CFString>.fromOpaque(idPointer).takeUnretainedValue() as String
        if id == cache.layout { return cache.codes }

        let data = Unmanaged<CFData>.fromOpaque(dataPointer).takeUnretainedValue() as Data
        var codes: [String: Int] = [:]
        data.withUnsafeBytes { raw in
            let layout = raw.baseAddress!.assumingMemoryBound(to: UCKeyboardLayout.self)
            for code in 0..<128 {
                var dead: UInt32 = 0
                var length = 0
                var chars = [UniChar](repeating: 0, count: 4)
                let status = UCKeyTranslate(layout, UInt16(code), UInt16(kUCKeyActionDisplay), 0,
                                            UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask),
                                            &dead, chars.count, &length, &chars)
                guard status == noErr, length == 1 else { continue }
                let character = String(utf16CodeUnits: chars, count: length).lowercased()
                // the first hit is the main keyboard, later ones are the number pad
                if codes[character] == nil { codes[character] = code }
            }
        }
        cache = (id, codes)
        return codes
    }
}
