import AVFoundation
import Capacitor
import CoreAudioKit
import Darwin
import UIKit
import WebKit

@objc(StudioMidiPlugin)
final class StudioMidiPlugin: CAPPlugin, CAPBridgedPlugin, UIAdaptivePresentationControllerDelegate {
    let identifier = "StudioMidiPlugin"
    let jsName = "StudioMidi"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connectBluetooth", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnectBluetooth", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setScreenAwake", returnType: CAPPluginReturnPromise)
    ]

    private let midi = CoreMidiConnection()
    private var pickerCall: CAPPluginCall?
    private weak var picker: UINavigationController?
    private var wakeRequested = false
    private var active = true
    private var audioInterrupted = false

    override func load() {
        midi.onPortsChanged = { [weak self] ports in
            self?.notifyListeners("midiPortsChanged", data: ["ports": ports])
        }
        midi.onInput = { [weak self] port, message in
            self?.notifyListeners("midiInput", data: [
                "portId": port, "data": message.data.map(Int.init), "uptimeMs": message.uptimeMs
            ])
        }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(resignActive), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(becomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(audioInterruption(_:)), name: AVAudioSession.interruptionNotification, object: nil)
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        midi.close()
    }

    @objc func connect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let status = self.midi.open()
            guard status == noErr else {
                call.reject("Unable to open Core MIDI (\(status))")
                return
            }
            call.resolve(["ports": self.midi.ports,
                          "uptimeMs": StudioMidiMessage.milliseconds(mach_absolute_time())])
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.midi.close()
            call.resolve()
        }
    }

    @objc func send(_ call: CAPPluginCall) {
        guard let id = call.getString("portId"), let ints = call.getArray("data") as? [Int],
              ints.allSatisfy({ (0...255).contains($0) }) else {
            call.reject("Invalid MIDI message")
            return
        }
        DispatchQueue.main.async {
            let status = self.midi.send(to: id, data: ints.map(UInt8.init))
            if status == noErr { call.resolve() } else { call.reject("MIDI output unavailable (\(status))") }
        }
    }

    @objc func connectBluetooth(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.pickerCall == nil, let host = self.bridge?.viewController,
                  host.presentedViewController == nil else {
                call.reject("A system picker is already open")
                return
            }
            let devices = CABTMIDICentralViewController()
            devices.navigationItem.rightBarButtonItem = UIBarButtonItem(
                barButtonSystemItem: .done, target: self, action: #selector(self.dismissPicker))
            let nav = UINavigationController(rootViewController: devices)
            nav.modalPresentationStyle = .formSheet
            nav.presentationController?.delegate = self
            self.picker = nav
            self.pickerCall = call
            host.present(nav, animated: true)
        }
    }

    @objc func disconnectBluetooth(_ call: CAPPluginCall) {
        call.resolve()
    }

    @MainActor @objc private func dismissPicker() {
        picker?.dismiss(animated: true) { [weak self] in self?.finishPicker() }
    }

    @MainActor func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finishPicker()
    }

    private func finishPicker() {
        let call = pickerCall
        pickerCall = nil
        picker = nil
        midi.refresh()
        call?.resolve(["connected": midi.ports.contains { $0["transport"] == "bluetooth" }])
    }

    @objc func setScreenAwake(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.wakeRequested = call.getBool("enabled") ?? false
            self.updateWakeState()
            call.resolve()
        }
    }

    @MainActor private func updateWakeState() {
        UIApplication.shared.isIdleTimerDisabled = wakeRequested && active && !audioInterrupted
    }

    @MainActor @objc private func resignActive() {
        active = false
        updateAvailability()
    }

    @MainActor @objc private func becomeActive() {
        active = true
        updateAvailability()
    }

    @objc private func audioInterruption(_ notification: Notification) {
        guard let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let interruption = AVAudioSession.InterruptionType(rawValue: type) else { return }
        DispatchQueue.main.async {
            self.audioInterrupted = interruption == .began
            self.updateAvailability()
        }
    }

    @MainActor private func updateAvailability() {
        let paused = !active || audioInterrupted
        midi.setSuspended(paused)
        updateWakeState()
        bridge?.triggerWindowJSEvent(eventName: paused ? "studio-native-suspend" : "studio-native-resume")
    }
}

final class StudioBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(StudioMidiPlugin())
        bridge?.registerPluginInstance(StudioGoogleSyncPlugin())
        #if DEBUG && targetEnvironment(simulator)
        if ProcessInfo.processInfo.environment["STUDIO_IOS_SMOKE"] == "1", let webView {
            StudioSimulatorSmoke.configure(webView)
        }
        #endif
    }
}

#if DEBUG && targetEnvironment(simulator)
private final class StudioSimulatorSmoke: NSObject, WKScriptMessageHandler {
    @MainActor static func configure(_ webView: WKWebView) {
        let controller = webView.configuration.userContentController
        controller.add(StudioSimulatorSmoke(), name: "studioSimulatorReady")
        let script = """
        location.hash = '#train';
        const studioSmoke = setInterval(() => {
          if (document.querySelector('.osmd-engraved-host svg') &&
              document.querySelector('[aria-label="Jump to measure 1"]') &&
              window.Capacitor?.isPluginAvailable('StudioMidi')) {
            clearInterval(studioSmoke);
            window.webkit.messageHandlers.studioSimulatorReady.postMessage('ready');
          }
        }, 100);
        """
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, (message.body as? String) == "ready" else { return }
        let marker = FileManager.default.temporaryDirectory.appendingPathComponent("studio-simulator-ready")
        try? Data("ready".utf8).write(to: marker, options: .atomic)
    }
}
#endif
