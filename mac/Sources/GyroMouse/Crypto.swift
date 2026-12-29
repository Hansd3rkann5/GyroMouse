import CryptoKit
import Foundation
import Security

/// Pairing secret and the key schedule shared with the web app. The relay never sees the secret.
struct Pairing {
    static let salt = Data("gyromouse-v1".utf8)
    let secret: Data

    private static var file: URL {
        let base = ProcessInfo.processInfo.environment["GYROMOUSE_HOME"].map { URL(fileURLWithPath: $0) }
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("GyroMouse")
        return base.appendingPathComponent("pairing.key")
    }

    static func load() -> Pairing {
        if let data = try? Data(contentsOf: file), data.count == 32 { return Pairing(secret: data) }
        return create()
    }

    /// New secret: every previously paired phone is locked out.
    static func create() -> Pairing {
        var bytes = [UInt8](repeating: 0, count: 32)
        precondition(SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess)
        let pairing = Pairing(secret: Data(bytes))
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true,
                                                 attributes: [.posixPermissions: 0o700])
        FileManager.default.createFile(atPath: file.path, contents: pairing.secret, attributes: [.posixPermissions: 0o600])
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        return pairing
    }

    var token: String {
        secret.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    var roomID: String {
        derive(salt: Self.salt, info: "room", bytes: 16).withUnsafeBytes { $0.map { String(format: "%02x", $0) }.joined() }
    }

    func derive(salt: Data, info: String, bytes: Int = 32) -> SymmetricKey {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: secret), salt: salt, info: Data(info.utf8),
                               outputByteCount: bytes)
    }
}

/// Encrypted channel to one phone. Frames: [3][8 byte counter][ciphertext][16 byte tag].
struct Session {
    private let receiveKey: SymmetricKey
    private let sendKey: SymmetricKey
    private var sendCounter: UInt64 = 0
    private var lastReceived: UInt64?

    init(pairing: Pairing, clientNonce: Data, hostNonce: Data) {
        let salt = clientNonce + hostNonce
        receiveKey = pairing.derive(salt: salt, info: "c2h")
        sendKey = pairing.derive(salt: salt, info: "h2c")
    }

    private static func nonce(_ counter: UInt64) -> AES.GCM.Nonce {
        var data = Data(count: 4)
        withUnsafeBytes(of: counter.bigEndian) { data.append(contentsOf: $0) }
        return try! AES.GCM.Nonce(data: data)
    }

    /// Returns nil for forged, replayed or damaged frames.
    mutating func open(_ frame: Data) -> Data? {
        let bytes = Data(frame)
        guard bytes.count >= 25, bytes[0] == 3 else { return nil }
        let counter = bytes[1..<9].reduce(UInt64(0)) { $0 << 8 | UInt64($1) }
        if let lastReceived, counter <= lastReceived { return nil }
        guard let box = try? AES.GCM.SealedBox(nonce: Self.nonce(counter), ciphertext: bytes[9..<(bytes.count - 16)],
                                               tag: bytes.suffix(16)),
              let plain = try? AES.GCM.open(box, using: receiveKey) else { return nil }
        lastReceived = counter
        return plain
    }

    mutating func seal(_ plain: Data) -> Data? {
        let counter = sendCounter
        sendCounter += 1
        guard let box = try? AES.GCM.seal(plain, using: sendKey, nonce: Self.nonce(counter)) else { return nil }
        var frame = Data([3])
        withUnsafeBytes(of: counter.bigEndian) { frame.append(contentsOf: $0) }
        frame.append(box.ciphertext)
        frame.append(box.tag)
        return frame
    }
}
