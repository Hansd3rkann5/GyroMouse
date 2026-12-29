import AppKit
import ApplicationServices
import ServiceManagement

/// App state: relay connection, paired phones and permissions.
@MainActor
final class Model: ObservableObject {
    struct Peer {
        var session: Session?
        var name: String?
        var lastSeen = Date()
        var apps = ""
        var icons: Set<pid_t> = []
    }

    @Published private(set) var online = false
    @Published private(set) var devices: [String] = []
    @Published private(set) var trusted = false
    @Published private(set) var pairing = Pairing.load()
    @Published private(set) var launchAtLogin = SMAppService.mainApp.status == .enabled
    @Published var paused = false {
        didSet {
            injector.releaseAll()
            broadcastStatus()
        }
    }

    /// Address of the relay; everyone runs their own, so there is no default.
    @Published private(set) var server: URL?
    private let relay = Relay()
    private let injector = Injector()
    private var peers: [UInt32: Peer] = [:]
    private var timer: Timer?
    private var activity: NSObjectProtocol?

    var link: String? { server.map { "\($0.absoluteString)/#k=\(pairing.token)" } }

    init() {
        server = [ProcessInfo.processInfo.environment["GYROMOUSE_SERVER"],
                  UserDefaults.standard.string(forKey: "server"),
                  Bundle.main.object(forInfoDictionaryKey: "GyroMouseServer") as? String]
            .lazy.compactMap { $0.flatMap(Self.address) }.first

        // App Nap would delay input while the app has no window
        activity = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep,
                                                         reason: "Remote control")
        relay.onConnected = { [weak self] connected in
            guard let self else { return }
            self.online = connected
            if !connected { self.dropAll() }
        }
        relay.onControl = { [weak self] in self?.control($0) }
        relay.onFrame = { [weak self] in self?.frame(from: $0, $1) }

        trusted = AXIsProcessTrusted()
        if !trusted, ProcessInfo.processInfo.environment["GYROMOUSE_DRYRUN"] == nil { requestAccess() }
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil,
                                                          queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.relay.restart() }
        }
        for name in [NSWorkspace.didActivateApplicationNotification, NSWorkspace.didLaunchApplicationNotification,
                     NSWorkspace.didTerminateApplicationNotification] {
            NSWorkspace.shared.notificationCenter.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.publishApps() }
            }
        }
        connect()
        if ProcessInfo.processInfo.environment["GYROMOUSE_DRYRUN"] != nil {
            FileHandle.standardError.write(Data("LINK \(link ?? "-")\n".utf8))
        }
    }

    /// Accepts what people paste: with or without https://, with a path or a pairing key.
    static func address(_ text: String) -> URL? {
        var text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return nil }
        if !text.contains("://") { text = "https://" + text }
        guard let input = URLComponents(string: text), let scheme = input.scheme?.lowercased(),
              let host = input.host, host.contains(".") || host == "localhost" else { return nil }
        // the key travels in the link, so plain http is only for local development
        guard scheme == "https" || (scheme == "http" && host == "localhost") else { return nil }
        var parts = URLComponents()
        parts.scheme = scheme
        parts.host = host
        parts.port = input.port
        return parts.url
    }

    /// Returns false if the text is not a usable server address.
    func setServer(_ text: String) -> Bool {
        guard let url = Self.address(text) else { return false }
        UserDefaults.standard.set(url.absoluteString, forKey: "server")
        dropAll()
        online = false
        server = url
        connect()
        return true
    }

    private func connect() {
        guard let server else { return }
        var parts = URLComponents(url: server, resolvingAgainstBaseURL: false)!
        parts.scheme = server.scheme == "http" ? "ws" : "wss"
        parts.path = "/ws/\(pairing.roomID)"
        parts.queryItems = [URLQueryItem(name: "role", value: "host")]
        relay.connect(to: parts.url!)
    }

    func newPairing() {
        dropAll()
        pairing = Pairing.create()
        connect()
    }

    func requestAccess() {
        _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
    }

    func openAccessSettings() {
        requestAccess()
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }

    func setLaunchAtLogin(_ on: Bool) {
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
        } catch {
            NSLog("Login item: \(error.localizedDescription)")
        }
        launchAtLogin = SMAppService.mainApp.status == .enabled
    }

    private func control(_ message: [String: Any]) {
        guard let type = message["t"] as? String, let id = (message["id"] as? NSNumber)?.uint32Value else { return }
        if type == "join" {
            peers[id] = Peer()
            publishDevices()
        } else if type == "leave" {
            peers[id] = nil
            injector.releaseAll()
            publishDevices()
        }
    }

    private func frame(from id: UInt32, _ data: Data) {
        var peer = peers[id] ?? Peer()
        if data.count == 17, data.first == 1 {
            // handshake: a fresh nonce from us makes recorded traffic worthless
            var nonce = [UInt8](repeating: 0, count: 16)
            guard SecRandomCopyBytes(kSecRandomDefault, 16, &nonce) == errSecSuccess else { return }
            peer.session = Session(pairing: pairing, clientNonce: Data(data.dropFirst()), hostNonce: Data(nonce))
            peer.name = nil
            peer.apps = ""
            peer.icons = []
            peers[id] = peer
            relay.send(Data([2] + nonce), to: id)
            publishDevices()
            return
        }
        guard let plain = peer.session?.open(data),
              let command = try? JSONSerialization.jsonObject(with: plain) as? [String: Any],
              let type = command["t"] as? String else { return }
        peer.lastSeen = Date()
        peers[id] = peer

        switch type {
        case "hello":
            peers[id]?.name = String((command["name"] as? String ?? "Gerät").prefix(40))
            publishDevices()
            trusted = AXIsProcessTrusted()
            reply(status(type: "welcome"), to: id)
            publishApps()
        case "p":
            reply(["t": "q", "ts": command["ts"] ?? 0], to: id)
        case "release":
            injector.releaseAll()
        case "focus":
            let pid = (command["id"] as? NSNumber)?.int32Value ?? 0
            if ProcessInfo.processInfo.environment["GYROMOUSE_DRYRUN"] != nil {
                FileHandle.standardError.write(Data("FOCUS \(pid)\n".utf8))
            } else if !paused {
                Apps.focus(pid)
            }
        default:
            if !paused { injector.handle(command) }
        }
    }

    private func status(type: String) -> [String: Any] {
        ["t": type, "name": Host.current().localizedName ?? "Mac", "trusted": trusted, "paused": paused]
    }

    private func reply(_ message: [String: Any], to id: UInt32) {
        guard let data = try? JSONSerialization.data(withJSONObject: message),
              let frame = peers[id]?.session?.seal(data) else { return }
        relay.send(frame, to: id)
    }

    /// Sends each phone the list of open apps when it changed, and every icon once.
    private func publishApps() {
        guard peers.values.contains(where: { $0.name != nil }) else { return }
        let apps = Apps.running()
        let front = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
        let signature = apps.map { String($0.processIdentifier) }.joined(separator: ",") + "|\(front)"
        for (id, peer) in peers where peer.name != nil && peer.apps != signature {
            peers[id]?.apps = signature
            for app in apps where !peer.icons.contains(app.processIdentifier) {
                guard let png = Apps.icon(of: app) else { continue }
                peers[id]?.icons.insert(app.processIdentifier)
                reply(["t": "icon", "id": app.processIdentifier, "png": png], to: id)
            }
            let list = apps.map { ["id": $0.processIdentifier, "name": $0.localizedName ?? "App"] as [String: Any] }
            reply(["t": "apps", "apps": list, "front": front], to: id)
        }
    }

    private func broadcastStatus() {
        for (id, peer) in peers where peer.name != nil { reply(status(type: "status"), to: id) }
    }

    private func dropAll() {
        peers.removeAll()
        injector.releaseAll()
        publishDevices()
    }

    private func publishDevices() {
        let names = peers.values.compactMap(\.name).sorted()
        if names != devices { devices = names }
    }

    private func tick() {
        publishApps()
        let now = AXIsProcessTrusted()
        if now != trusted {
            trusted = now
            broadcastStatus()
        }
        // a phone that went silent must not leave a button stuck
        if injector.holdingButtons, !peers.values.contains(where: { Date().timeIntervalSince($0.lastSeen) < 5 }) {
            injector.releaseAll()
        }
    }
}
