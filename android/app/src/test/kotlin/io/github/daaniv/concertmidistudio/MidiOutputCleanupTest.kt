package io.github.daaniv.concertmidistudio

import org.junit.Assert.assertEquals
import org.junit.Test

class MidiOutputCleanupTest {
    @Test
    fun releasesNotesAndPedalsBeforeUndoingStudioMutes() {
        val cleanup = MidiOutputCleanup()
        cleanup.record(byteArrayOf(0xB0.toByte(), 122, 0))
        cleanup.record(byteArrayOf(0xB3.toByte(), 11, 1))
        cleanup.record(byteArrayOf(0xB3.toByte(), 64, 100))
        val messages = mutableListOf<List<Int>>()
        cleanup.release { messages.add(it.map { byte -> byte.toInt() and 255 }) }
        assertEquals(
            listOf(
                listOf(0xB0, 64, 0), listOf(0xB0, 66, 0), listOf(0xB0, 67, 0), listOf(0xB0, 123, 0),
                listOf(0xB3, 64, 0), listOf(0xB3, 66, 0), listOf(0xB3, 67, 0), listOf(0xB3, 123, 0),
                listOf(0xB3, 11, 127), listOf(0xB0, 122, 127),
            ),
            messages,
        )
        messages.clear()
        cleanup.release { messages.add(it.map { byte -> byte.toInt() and 255 }) }
        assertEquals(emptyList<List<Int>>(), messages)
    }

    @Test
    fun retriesFailedMuteRestoresAndLeavesAlreadyRestoredChannelsAlone() {
        val cleanup = MidiOutputCleanup()
        cleanup.record(byteArrayOf(0xB0.toByte(), 122, 0))
        cleanup.record(byteArrayOf(0xB1.toByte(), 122, 0))
        cleanup.record(byteArrayOf(0xB1.toByte(), 122, 127))
        cleanup.record(byteArrayOf(0xB2.toByte(), 11, 1))
        cleanup.record(byteArrayOf(0xB2.toByte(), 11, 127))
        cleanup.release { it[1].toInt() != 122 }
        val retry = mutableListOf<List<Int>>()
        cleanup.release { retry.add(it.map { byte -> byte.toInt() and 255 }) }
        assertEquals(listOf(listOf(0xB0, 122, 127)), retry)
    }
}
