package io.github.daaniv.concertmidistudio

/** Tracks the reset messages owed to a single physical MIDI output. */
internal class MidiOutputCleanup {
    private val activeChannels = mutableSetOf<Int>()
    private val disabledLocalControl = mutableSetOf<Int>()
    private val mutedExpression = mutableSetOf<Int>()

    fun record(bytes: ByteArray) {
        val status = bytes.firstOrNull()?.toInt()?.and(255) ?: return
        if (status !in 0x80..0xEF) return
        val channel = status and 15
        activeChannels.add(channel)
        if (status and 0xF0 != 0xB0 || bytes.size != 3) return
        val value = bytes[2].toInt() and 255
        when (bytes[1].toInt() and 255) {
            122 -> when (value) {
                0 -> disabledLocalControl.add(channel)
                127 -> disabledLocalControl.remove(channel)
            }
            // Handoff uses expression level 1 for its near-silent pre-trigger.
            11 -> if (value <= 1) mutedExpression.add(channel) else mutedExpression.remove(channel)
        }
    }

    fun release(send: (ByteArray) -> Boolean) {
        for (channel in activeChannels) {
            for (cc in listOf(64, 66, 67, 123)) {
                send(controller(channel, cc, 0))
            }
        }
        activeChannels.clear()
        mutedExpression.removeAll { channel -> send(controller(channel, 11, 127)) }
        disabledLocalControl.removeAll { channel -> send(controller(channel, 122, 127)) }
    }

    private fun controller(channel: Int, number: Int, value: Int) =
        byteArrayOf((0xB0 or channel).toByte(), number.toByte(), value.toByte())
}
