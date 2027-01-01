import CoreMIDI
import Darwin
import Foundation

private final class ReceivedMessages {
    var items: [StudioMidiMessage] = []
}

@main
struct CoreMidiSmoke {
    static func main() {
        let fixture: [UInt32] = [
            MIDI1UPNoteOn(0, 2, 62, 93),
            MIDI1UPControlChange(0, 2, 64, 45),
            MIDI1UPControlChange(0, 2, 66, 127),
            MIDI1UPControlChange(0, 2, 67, 0),
            MIDI1UPNoteOff(0, 2, 62, 7)
        ]
        let tick = mach_absolute_time()
        var list = MIDIEventList()
        let result = ReceivedMessages()
        withUnsafeMutablePointer(to: &list) { buffer in
            let packet = MIDIEventListInit(buffer, ._1_0)
            fixture.withUnsafeBufferPointer { words in
                _ = MIDIEventListAdd(buffer, MemoryLayout<MIDIEventList>.size, packet, tick, words.count, words.baseAddress!)
            }
            MIDIEventListForEachEvent(buffer, { context, time, event in
                guard let context, let message = StudioMidiMessage(event, time: time) else { return }
                Unmanaged<ReceivedMessages>.fromOpaque(context).takeUnretainedValue().items.append(message)
            }, Unmanaged.passUnretained(result).toOpaque())
        }
        precondition(result.items.map(\.data) == [
            [0x92, 62, 93], [0xb2, 64, 45], [0xb2, 66, 127], [0xb2, 67, 0], [0x82, 62, 7]
        ])
        precondition(result.items.allSatisfy { $0.uptimeMs == StudioMidiMessage.milliseconds(tick) })
        print("Core MIDI preserved channel, velocity, three pedal controllers, release, order and host time.")
    }
}
