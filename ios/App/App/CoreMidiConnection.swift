import CoreMIDI
import Darwin
import Foundation

struct StudioMidiEndpoint {
    let ref: MIDIEndpointRef
    let id: String
    let name: String
    let manufacturer: String
    let type: String
    let transport: String

    var payload: [String: String] {
        ["id": id, "name": name, "manufacturer": manufacturer, "type": type, "transport": transport]
    }
}

struct StudioMidiMessage {
    private static let nanosecondsPerTick: Double = {
        var timebase = mach_timebase_info_data_t()
        mach_timebase_info(&timebase)
        return Double(timebase.numer) / Double(timebase.denom)
    }()

    let data: [UInt8]
    let uptimeMs: Double

    init?(_ message: MIDIUniversalMessage, time: MIDITimeStamp) {
        guard message.type == .channelVoice1 else { return nil }
        let voice = message.channelVoice1
        let status = UInt8(voice.status.rawValue << 4) | voice.channel
        switch voice.status {
        case .noteOn, .noteOff:
            data = [status, voice.note.number, voice.note.velocity]
        case .controlChange:
            data = [status, voice.controlChange.index, voice.controlChange.data]
        case .programChange:
            data = [status, voice.program]
        case .polyPressure:
            data = [status, voice.polyPressure.noteNumber, voice.polyPressure.pressure]
        case .channelPressure:
            data = [status, voice.channelPressure]
        case .pitchBend:
            data = [status, UInt8(voice.pitchBend & 0x7f), UInt8((voice.pitchBend >> 7) & 0x7f)]
        default:
            return nil
        }
        uptimeMs = Self.milliseconds(time == 0 ? mach_absolute_time() : time)
    }

    static func milliseconds(_ time: UInt64) -> Double {
        Double(time) * nanosecondsPerTick / 1_000_000
    }
}

private final class StudioMidiMessageBatch {
    var messages: [StudioMidiMessage] = []
}

private struct StudioMidiOutputState {
    var notes: Set<UInt16> = []
    var pedals: Set<UInt16> = []
    var mutedChannels: Set<UInt8> = []

    mutating func record(_ data: [UInt8]) {
        guard data.count == 3 else { return }
        let channel = UInt16(data[0] & 0x0f)
        let address = (channel << 8) | UInt16(data[1])
        switch data[0] & 0xf0 {
        case 0x90 where data[2] > 0: notes.insert(address)
        case 0x90, 0x80: notes.remove(address)
        case 0xb0 where [64, 66, 67].contains(data[1]):
            if data[2] > 0 { pedals.insert(address) } else { pedals.remove(address) }
        case 0xb0 where data[1] == 122:
            if data[2] == 0 { mutedChannels.insert(UInt8(channel)) } else { mutedChannels.remove(UInt8(channel)) }
        default: break
        }
    }

    var releaseMessages: [[UInt8]] {
        let releases: [[UInt8]] = notes.sorted().map { [0x80 | UInt8($0 >> 8), UInt8($0 & 0x7f), 0] }
        let resets: [[UInt8]] = pedals.sorted().map { [0xb0 | UInt8($0 >> 8), UInt8($0 & 0x7f), 0] }
        let localControl: [[UInt8]] = mutedChannels.sorted().map { [0xb0 | $0, 122, 127] }
        return releases + resets + localControl
    }
}

/// State and sends run on the main queue. Core MIDI callbacks copy values before handing them off.
final class CoreMidiConnection {
    private var client: MIDIClientRef = 0
    private var inputPort: MIDIPortRef = 0
    private var outputPort: MIDIPortRef = 0
    private var inputs: [MIDIEndpointRef: StudioMidiEndpoint] = [:]
    private var outputs: [String: StudioMidiEndpoint] = [:]
    private var outputState: [String: StudioMidiOutputState] = [:]
    private var suspended = false
    var onPortsChanged: (([[String: String]]) -> Void)?
    var onInput: ((String, StudioMidiMessage) -> Void)?

    var ports: [[String: String]] {
        (Array(inputs.values) + Array(outputs.values)).sorted { $0.id < $1.id }.map(\.payload)
    }

    func open() -> OSStatus {
        if client != 0 { refresh(); return noErr }
        var status = MIDIClientCreateWithBlock("Concert MIDI Studio" as CFString, &client) { [weak self] _ in
            DispatchQueue.main.async { self?.refresh() }
        }
        if status != noErr { return status }
        status = MIDIInputPortCreateWithProtocol(client, "Studio Input" as CFString, ._1_0, &inputPort) { [weak self] list, context in
            guard let context else { return }
            let source = MIDIEndpointRef(UInt(bitPattern: context))
            let batch = StudioMidiMessageBatch()
            MIDIEventListForEachEvent(list, { context, time, message in
                guard let context, let parsed = StudioMidiMessage(message, time: time) else { return }
                Unmanaged<StudioMidiMessageBatch>.fromOpaque(context).takeUnretainedValue().messages.append(parsed)
            }, Unmanaged.passUnretained(batch).toOpaque())
            guard !batch.messages.isEmpty else { return }
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.suspended, let input = self.inputs[source] else { return }
                for message in batch.messages { self.onInput?(input.id, message) }
            }
        }
        if status == noErr { status = MIDIOutputPortCreate(client, "Studio Output" as CFString, &outputPort) }
        if status != noErr { close(); return status }
        refresh()
        return noErr
    }

    func setSuspended(_ value: Bool) {
        suspended = value
        if value {
            for (id, endpoint) in outputs { release(id, endpoint: endpoint) }
        } else {
            refresh()
        }
    }

    func close() {
        for (id, endpoint) in outputs { release(id, endpoint: endpoint) }
        if inputPort != 0 { MIDIPortDispose(inputPort) }
        if outputPort != 0 { MIDIPortDispose(outputPort) }
        if client != 0 { MIDIClientDispose(client) }
        client = 0
        inputPort = 0
        outputPort = 0
        inputs.removeAll()
        outputs.removeAll()
    }

    func send(to id: String, data: [UInt8]) -> OSStatus {
        guard !suspended, let endpoint = outputs[id] else { return kMIDIUnknownEndpoint }
        let result = transmit(data, to: endpoint.ref)
        if result == noErr { outputState[id, default: StudioMidiOutputState()].record(data) }
        return result
    }

    func refresh() {
        guard inputPort != 0 && outputPort != 0 else { return }
        let previous = ports
        var currentInputs: [MIDIEndpointRef: StudioMidiEndpoint] = [:]
        for index in 0..<MIDIGetNumberOfSources() {
            let ref = MIDIGetSource(index)
            guard let endpoint = Self.endpoint(ref, type: "input") else { continue }
            if inputs[ref] != nil || MIDIPortConnectSource(inputPort, ref, UnsafeMutableRawPointer(bitPattern: UInt(ref))) == noErr {
                currentInputs[ref] = endpoint
            }
        }
        for ref in inputs.keys where currentInputs[ref] == nil { MIDIPortDisconnectSource(inputPort, ref) }
        inputs = currentInputs

        var currentOutputs: [String: StudioMidiEndpoint] = [:]
        for index in 0..<MIDIGetNumberOfDestinations() {
            let ref = MIDIGetDestination(index)
            guard let endpoint = Self.endpoint(ref, type: "output") else { continue }
            currentOutputs[endpoint.id] = endpoint
        }
        for (id, endpoint) in outputs where currentOutputs[id]?.ref != endpoint.ref { release(id, endpoint: endpoint) }
        outputs = currentOutputs
        if ports != previous { onPortsChanged?(ports) }
    }

    private func release(_ id: String, endpoint: StudioMidiEndpoint) {
        guard let state = outputState.removeValue(forKey: id) else { return }
        for data in state.releaseMessages { _ = transmit(data, to: endpoint.ref) }
    }

    private func transmit(_ data: [UInt8], to endpoint: MIDIEndpointRef) -> OSStatus {
        guard [2, 3].contains(data.count), (0x80...0xef).contains(data[0]),
              data.dropFirst().allSatisfy({ $0 < 0x80 }) else { return kMIDIInvalidPort }
        var word = 0x2000_0000 | (UInt32(data[0]) << 16) | (UInt32(data[1]) << 8)
        if data.count == 3 { word |= UInt32(data[2]) }
        var list = MIDIEventList()
        let capacity = MemoryLayout<MIDIEventList>.size
        return withUnsafeMutablePointer(to: &list) { buffer in
            let packet = MIDIEventListInit(buffer, ._1_0)
            _ = MIDIEventListAdd(buffer, capacity, packet, 0, 1, &word)
            return MIDISendEventList(outputPort, endpoint, buffer)
        }
    }

    private static func property(_ object: MIDIObjectRef, _ key: CFString) -> String? {
        var value: Unmanaged<CFString>?
        guard object != 0, MIDIObjectGetStringProperty(object, key, &value) == noErr else { return nil }
        return value?.takeRetainedValue() as String?
    }

    private static func endpoint(_ ref: MIDIEndpointRef, type: String) -> StudioMidiEndpoint? {
        var offline: Int32 = 0
        guard ref != 0, MIDIObjectGetIntegerProperty(ref, kMIDIPropertyOffline, &offline) != noErr || offline == 0 else { return nil }
        var unique: Int32 = 0
        var entity: MIDIEntityRef = 0
        var device: MIDIDeviceRef = 0
        MIDIObjectGetIntegerProperty(ref, kMIDIPropertyUniqueID, &unique)
        MIDIEndpointGetEntity(ref, &entity)
        if entity != 0 { MIDIEntityGetDevice(entity, &device) }
        let bluetooth = [ref, entity, device].contains {
            property($0, kMIDIPropertyDriverOwner)?.localizedCaseInsensitiveContains("bluetooth") == true
        }
        let transport = bluetooth ? "bluetooth" : device != 0 ? "usb" : "virtual"
        let name = property(ref, kMIDIPropertyDisplayName) ?? property(ref, kMIDIPropertyName) ?? "MIDI \(type)"
        return StudioMidiEndpoint(
            ref: ref, id: "ios:\(type):\(unique == 0 ? String(ref) : String(unique))",
            name: name, manufacturer: property(device, kMIDIPropertyManufacturer) ?? "",
            type: type, transport: transport
        )
    }
}
