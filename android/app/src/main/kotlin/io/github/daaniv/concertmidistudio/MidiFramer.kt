package io.github.daaniv.concertmidistudio

/** Frame short MIDI 1.0 messages across Android port writes, preserving running status. */
internal class MidiFramer {
    private var runningStatus = 0
    private var status = 0
    private var expected = 0
    private var inSysex = false
    private val data = mutableListOf<Int>()

    fun push(bytes: ByteArray, offset: Int, count: Int, emit: (List<Int>) -> Unit) {
        for (i in offset until offset + count) {
            val value = bytes[i].toInt() and 255
            when {
                value >= 0xF8 -> emit(listOf(value))
                value == 0xF7 -> inSysex = false
                value == 0xF0 -> {
                    inSysex = true
                    runningStatus = 0
                    status = 0
                    data.clear()
                }
                value >= 0x80 -> {
                    inSysex = false
                    status = value
                    runningStatus = if (value < 0xF0) value else 0
                    expected = size(status)
                    data.clear()
                    if (expected == 0) emit(listOf(status))
                }
                !inSysex -> {
                    if (status == 0) {
                        status = runningStatus
                        expected = size(status)
                    }
                    if (expected == 0) continue
                    data.add(value)
                    if (data.size == expected) {
                        emit(listOf(status) + data)
                        status = 0
                        data.clear()
                    }
                }
            }
        }
    }

    private fun size(command: Int): Int = when {
        command in 0xC0..0xDF || command == 0xF1 || command == 0xF3 -> 1
        command in 0x80..0xEF || command == 0xF2 -> 2
        else -> 0
    }
}
