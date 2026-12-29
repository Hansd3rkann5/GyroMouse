import CoreImage.CIFilterBuiltins
import SwiftUI

@main
struct GyroMouseApp: App {
    @StateObject private var model = Model()

    var body: some Scene {
        MenuBarExtra {
            MenuView(model: model)
        } label: {
            Image(systemName: model.paused ? "computermouse" : model.devices.isEmpty ? "computermouse.fill" : "cursorarrow.motionlines")
        }
        .menuBarExtraStyle(.window)
    }
}

struct MenuView: View {
    @ObservedObject var model: Model
    @State private var copied = false
    @State private var confirmReset = false
    @State private var editingServer = false
    @State private var serverText = ""
    @State private var serverInvalid = false

    var body: some View {
        GlassEffectContainer(spacing: 10) {
            VStack(spacing: 10) {
                header
                if !model.trusted { permission }
                if model.server == nil || editingServer { serverSetup } else { pairing }
                controls
            }
        }
        .padding(14)
        .frame(width: 300)
    }

    private var header: some View {
        HStack(spacing: 10) {
            Circle().fill(statusColor).frame(width: 9, height: 9)
            VStack(alignment: .leading, spacing: 1) {
                Text("GyroMouse").font(.headline)
                Text(statusText).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            Spacer()
            Toggle("Aktiv", isOn: Binding(get: { !model.paused }, set: { model.paused = !$0 }))
                .toggleStyle(.switch).labelsHidden().controlSize(.small)
                .help("Steuerung ein- oder ausschalten")
        }
        .padding(12)
        .glassEffect(.regular, in: .rect(cornerRadius: 18))
    }

    private var statusColor: Color {
        if !model.online || model.paused { return .orange }
        return model.devices.isEmpty ? .blue : .green
    }

    private var statusText: String {
        if model.server == nil { return "Noch kein Server eingetragen" }
        if !model.online { return "Verbinde mit dem Server…" }
        if model.paused { return "Pausiert" }
        if model.devices.isEmpty { return "Bereit – warte auf dein Smartphone" }
        return "Verbunden: " + model.devices.joined(separator: ", ")
    }

    private var permission: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Bedienungshilfen freigeben", systemImage: "exclamationmark.triangle.fill").font(.subheadline.bold())
            Text("Ohne diese Freigabe kann GyroMouse weder Zeiger noch Tastatur steuern.")
                .font(.caption).fixedSize(horizontal: false, vertical: true)
            Button("Systemeinstellungen öffnen") { model.openAccessSettings() }
                .buttonStyle(.glassProminent)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .glassEffect(.regular.tint(.orange.opacity(0.35)), in: .rect(cornerRadius: 18))
    }

    private var serverSetup: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Eigener Server").font(.subheadline.bold())
            Text("Die Adresse deines Cloudflare-Workers, z. B. gyromouse.dein-name.workers.dev.")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            TextField("Adresse", text: $serverText)
                .textFieldStyle(.roundedBorder)
                .autocorrectionDisabled()
                .onSubmit(saveServer)
            if serverInvalid {
                Text("Das ist keine gültige https-Adresse.").font(.caption).foregroundStyle(.red)
            }
            HStack {
                Button("Speichern", action: saveServer).buttonStyle(.glassProminent)
                if model.server != nil {
                    Button("Abbrechen") { editingServer = false }.buttonStyle(.glass)
                }
                Spacer()
                Link("Anleitung", destination: URL(string: "https://github.com/Hansd3rkann5/GyroMouse#einrichten")!)
                    .font(.caption)
            }
        }
        .padding(12)
        .glassEffect(.regular, in: .rect(cornerRadius: 18))
    }

    private func saveServer() {
        serverInvalid = !model.setServer(serverText)
        if !serverInvalid { editingServer = false }
    }

    private var pairing: some View {
        VStack(spacing: 10) {
            if let link = model.link, let image = qrCode(link) {
                Image(nsImage: image)
                    .interpolation(.none).resizable().frame(width: 190, height: 190)
                    .padding(10)
                    .background(.white, in: .rect(cornerRadius: 14))
            }
            Text("Mit der Handy-Kamera scannen.\nDer Code ist der Schlüssel zu deinem Mac – nicht teilen.")
                .font(.caption).multilineTextAlignment(.center).foregroundStyle(.secondary)
            Button {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(model.link ?? "", forType: .string)
                copied = true
                Task { try? await Task.sleep(for: .seconds(2)); copied = false }
            } label: {
                Label(copied ? "Kopiert" : "Link kopieren", systemImage: copied ? "checkmark" : "link")
            }
            .buttonStyle(.glass)
        }
        .frame(maxWidth: .infinity)
        .padding(12)
        .glassEffect(.regular, in: .rect(cornerRadius: 18))
    }

    private var controls: some View {
        VStack(spacing: 8) {
            Toggle("Bei Anmeldung starten",
                   isOn: Binding(get: { model.launchAtLogin }, set: { model.setLaunchAtLogin($0) }))
                .toggleStyle(.switch).controlSize(.small)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let server = model.server, !editingServer {
                HStack {
                    Text(server.host() ?? server.absoluteString).font(.caption).foregroundStyle(.secondary)
                        .lineLimit(1).truncationMode(.middle)
                    Spacer()
                    Button("Ändern") {
                        serverText = server.absoluteString
                        serverInvalid = false
                        editingServer = true
                    }
                    .buttonStyle(.link).font(.caption)
                }
            }
            if confirmReset {
                Text("Alle gekoppelten Geräte müssen danach neu scannen.").font(.caption)
                HStack {
                    Button("Abbrechen") { confirmReset = false }
                    Button("Neu koppeln", role: .destructive) {
                        confirmReset = false
                        model.newPairing()
                    }
                }
                .buttonStyle(.glass)
            } else {
                HStack {
                    Button("Neuer Code…") { confirmReset = true }
                    Spacer()
                    Button("Beenden") { NSApp.terminate(nil) }.keyboardShortcut("q")
                }
                .buttonStyle(.glass)
            }
        }
        .padding(12)
        .glassEffect(.regular, in: .rect(cornerRadius: 18))
    }

    private func qrCode(_ text: String) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage,
              let image = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return NSImage(cgImage: image, size: NSSize(width: image.width, height: image.height))
    }
}
