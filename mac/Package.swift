// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "GyroMouse",
    platforms: [.macOS(.v26)],
    targets: [
        .executableTarget(name: "GyroMouse", path: "Sources/GyroMouse", swiftSettings: [.swiftLanguageMode(.v5)])
    ]
)
