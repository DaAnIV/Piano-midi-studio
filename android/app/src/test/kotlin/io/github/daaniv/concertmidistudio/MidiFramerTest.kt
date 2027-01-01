package io.github.daaniv.concertmidistudio

import org.junit.Assert.assertEquals
import org.junit.Test

class MidiFramerTest {
    @Test
    fun framesRunningStatusAndSystemRealtimeAcrossWrites() {
        val framer = MidiFramer()
        val results = mutableListOf<List<Int>>()
        val first = byteArrayOf(0x90.toByte(), 60, 73, 62)
        val second = byteArrayOf(0xF8.toByte(), 74, 60, 0)
        framer.push(first, 0, first.size) { results.add(it) }
        framer.push(second, 0, second.size) { results.add(it) }
        assertEquals(
            listOf(listOf(0x90, 60, 73), listOf(0xF8), listOf(0x90, 62, 74), listOf(0x90, 60, 0)),
            results,
        )
    }

    @Test
    fun discardsSysexPayloadAndRestartsWithNewStatus() {
        val framer = MidiFramer()
        val results = mutableListOf<List<Int>>()
        val data = byteArrayOf(0xF0.toByte(), 2, 3, 0xF7.toByte(), 0xB0.toByte(), 64, 0)
        framer.push(data, 0, data.size) { results.add(it) }
        assertEquals(listOf(listOf(0xB0, 64, 0)), results)
    }
}
