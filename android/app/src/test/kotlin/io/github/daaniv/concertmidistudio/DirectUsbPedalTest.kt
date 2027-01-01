package io.github.daaniv.concertmidistudio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DirectUsbPedalTest {
    @Test
    fun decodesPedalControlChangesAndProgramChangeWithoutUsbPadding() {
        val packets = byteArrayOf(
            0x0B, 0xB0.toByte(), 64, 127,
            0x1B, 0xB1.toByte(), 66, 0,
            0x0C, 0xC0.toByte(), 15, 0,
            0x05, 0xF7.toByte(), 0, 0,
            0x0B, 0x90.toByte(), 64, 45,
            0x09, 0x90.toByte(), 64, 0xFF.toByte(),
            0x0B, 0xB0.toByte(), 67,
        )
        val messages = mutableListOf<List<Int>>()
        readUsbPedalMessages(packets, packets.size, messages::add)
        assertEquals(listOf(listOf(0xB0, 64, 127), listOf(0xB1, 66, 0), listOf(0xC0, 15)), messages)
    }

    @Test
    fun matchesDoremidiAdaptersAndLeavesTheRolandOnSystemMidi() {
        assertTrue(isDirectUsbPedalName("DOREMiDi_MPC10"))
        assertTrue(isDirectUsbPedalName("MPC-10"))
        assertFalse(isDirectUsbPedalName("Roland FP-10"))
    }
}
