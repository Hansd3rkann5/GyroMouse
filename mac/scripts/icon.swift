// Renders the app icon: swift icon.swift <output.png> <size> [rounded]
import AppKit

let args = CommandLine.arguments
let size = CGFloat(Int(args[2])!)
let rounded = args.count > 3
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size), bitsPerSample: 8,
                           samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                           bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let inset = rounded ? size * 0.09 : 0
let box = NSRect(x: inset, y: inset, width: size - 2 * inset, height: size - 2 * inset)
let shape = NSBezierPath(roundedRect: box, xRadius: rounded ? box.width * 0.225 : 0, yRadius: rounded ? box.width * 0.225 : 0)
NSGradient(colors: [NSColor(red: 0.36, green: 0.42, blue: 1, alpha: 1), NSColor(red: 0.62, green: 0.28, blue: 0.95, alpha: 1)])!
    .draw(in: shape, angle: -60)
let config = NSImage.SymbolConfiguration(pointSize: box.width * 0.5, weight: .medium)
    .applying(.init(paletteColors: [.white]))
let symbol = NSImage(systemSymbolName: "computermouse.fill", accessibilityDescription: nil)!.withSymbolConfiguration(config)!
symbol.draw(in: NSRect(x: (size - symbol.size.width) / 2, y: (size - symbol.size.height) / 2,
                       width: symbol.size.width, height: symbol.size.height))
NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[1]))
