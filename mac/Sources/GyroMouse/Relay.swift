import Foundation
import Network

/// WebSocket to the relay with keep-alive and automatic reconnect.
@MainActor
final class Relay: NSObject, URLSessionWebSocketDelegate {
    var onConnected: (Bool) -> Void = { _ in }
    var onControl: ([String: Any]) -> Void = { _ in }
    var onFrame: (UInt32, Data) -> Void = { _, _ in }

    private lazy var session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: .main)
    private var task: URLSessionWebSocketTask?
    private var url: URL?
    private var retry = 0
    private var reconnect: Task<Void, Never>?
    private var heartbeat: Timer?
    private var lastSeen = Date()
    private let monitor = NWPathMonitor()
    private var interfaces = ""

    override init() {
        super.init()
        monitor.pathUpdateHandler = { [weak self] path in
            let now = "\(path.status) " + path.availableInterfaces.map(\.name).joined(separator: ",")
            Task { @MainActor in
                guard let self, self.interfaces != now else { return }
                let first = self.interfaces.isEmpty
                self.interfaces = now
                if !first, path.status == .satisfied { self.restart() }
            }
        }
        monitor.start(queue: .global())
    }

    func connect(to url: URL) {
        self.url = url
        restart()
        heartbeat?.invalidate()
        heartbeat = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.beat() }
        }
    }

    func restart() {
        retry = 0
        open()
    }

    func send(_ data: Data, to peer: UInt32) {
        var frame = Data()
        withUnsafeBytes(of: peer.bigEndian) { frame.append(contentsOf: $0) }
        frame.append(data)
        task?.send(.data(frame)) { _ in }
    }

    private func open() {
        reconnect?.cancel()
        if let old = task {
            task = nil
            old.cancel(with: .goingAway, reason: nil)
            onConnected(false)
        }
        guard let url else { return }
        lastSeen = Date()
        let task = session.webSocketTask(with: url)
        task.maximumMessageSize = 1 << 20
        self.task = task
        task.resume()
        receive(on: task)
    }

    private func beat() {
        if Date().timeIntervalSince(lastSeen) > 25 { return lost(task) }
        task?.send(.string("ping")) { _ in }
    }

    private func lost(_ failed: URLSessionWebSocketTask?) {
        guard let failed, failed === task else { return }
        task = nil
        failed.cancel(with: .goingAway, reason: nil)
        onConnected(false)
        let delay = min(pow(2, Double(retry)) * 0.5, 15)
        retry += 1
        reconnect?.cancel()
        reconnect = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            if !Task.isCancelled { self?.open() }
        }
    }

    private func receive(on task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard let self, task === self.task else { return }
                    switch result {
                    case .failure:
                        self.lost(task)
                    case .success(let message):
                        self.lastSeen = Date()
                        self.handle(message)
                        self.receive(on: task)
                    }
                }
            }
        }
    }

    private func handle(_ message: URLSessionWebSocketTask.Message) {
        switch message {
        case .string(let text):
            guard let data = text.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            onControl(object)
        case .data(let data):
            guard data.count > 4 else { return }
            let peer = data.prefix(4).reduce(UInt32(0)) { $0 << 8 | UInt32($1) }
            onFrame(peer, Data(data.dropFirst(4)))
        @unknown default:
            break
        }
    }

    nonisolated func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                                didOpenWithProtocol protocol: String?) {
        MainActor.assumeIsolated {
            guard webSocketTask === task else { return }
            retry = 0
            lastSeen = Date()
            onConnected(true)
        }
    }

    nonisolated func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                                didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        MainActor.assumeIsolated { lost(webSocketTask) }
    }
}
