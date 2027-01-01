package io.github.daaniv.concertmidistudio

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.os.Handler
import androidx.core.content.ContextCompat
import kotlin.concurrent.thread

internal fun isDirectUsbPedalName(name: String) =
    directUsbPedalNamePattern.containsMatchIn(name.replace('_', ' '))

private val directUsbPedalNamePattern = Regex("""\b(?:dore[\s-]*midi|mpc[\s-]*10)\b""", RegexOption.IGNORE_CASE)

/** Read USB MIDI 1.0 channel-voice events. Each event occupies four bytes on USB. */
internal fun readUsbPedalMessages(bytes: ByteArray, count: Int, emit: (List<Int>) -> Unit) {
    for (index in 0 until count - 3 step 4) {
        val code = bytes[index].toInt() and 0x0F
        val status = bytes[index + 1].toInt() and 0xFF
        val first = bytes[index + 2].toInt() and 0xFF
        if (code !in 0x8..0xE || status shr 4 != code || first >= 0x80) continue
        if (code == 0xC || code == 0xD) emit(listOf(status, first))
        else {
            val second = bytes[index + 3].toInt() and 0xFF
            if (second < 0x80) emit(listOf(status, first, second))
        }
    }
}

/** Input-only opt-in for a pedal adapter the system MIDI service did not expose. */
internal class DirectUsbPedal(
    private val context: Context,
    private val main: Handler,
    private val systemProvides: (UsbDevice) -> Boolean,
    private val onPortsChanged: () -> Unit,
    private val onMessage: (String, List<Int>, Double) -> Unit,
) : AutoCloseable {
    private data class Input(val device: UsbDevice, val intf: UsbInterface, val endpoint: UsbEndpoint) {
        val id = "android:usb-pedal:${device.deviceId}"
        val name = device.productName?.takeIf { isDirectUsbPedalName(it) } ?: "DOREMiDi USB pedal adapter"
    }

    private class Reader(val input: Input) {
        @Volatile var reading = true
    }

    private class Request(val input: Input, val finish: (String?) -> Unit)
    private val usb = context.getSystemService(UsbManager::class.java)
    private val permissionAction = "${context.packageName}.DIRECT_USB_PEDAL_PERMISSION"
    private var request: Request? = null
    private var reader: Reader? = null
    private val permissionTimeout = Runnable { finishRequest("USB permission timed out. Try connecting the adapter again.") }
    val portId: String? get() = reader?.input?.id
    val portName: String? get() = reader?.input?.name

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                permissionAction -> {
                    val pending = request ?: return
                    val device = pending.input.device
                    val error = when {
                        usb?.deviceList?.containsKey(device.deviceName) != true -> "The USB pedal adapter was unplugged."
                        !usb.hasPermission(device) -> "USB permission was denied for the pedal adapter."
                        else -> start(pending.input)
                    }
                    finishRequest(error)
                }
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    val active = reader
                    if (active != null && usb?.deviceList?.containsKey(active.input.device.deviceName) != true) {
                        removeReader(active)
                    }
                    val pending = request
                    if (pending != null && usb?.deviceList?.containsKey(pending.input.device.deviceName) != true) {
                        finishRequest("The USB pedal adapter was unplugged.")
                    }
                }
            }
        }
    }

    init {
        ContextCompat.registerReceiver(context, receiver, IntentFilter(permissionAction), ContextCompat.RECEIVER_NOT_EXPORTED)
        ContextCompat.registerReceiver(context, receiver, IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED), ContextCompat.RECEIVER_EXPORTED)
    }

    fun connect(finish: (String?) -> Unit) {
        if (reader != null) return finish(null)
        if (request != null) return finish("A USB pedal permission request is already open.")
        val manager = usb ?: return finish("USB host access is unavailable on this Android device.")
        val devices = manager.deviceList.values.filter { isDirectUsbPedalName("${it.productName.orEmpty()} ${it.manufacturerName.orEmpty()}") }
        if (devices.isEmpty()) return finish("Android USB did not list a DOREMiDi pedal adapter. Check that it appears in Android Connected devices.")
        if (devices.size != 1) return finish("Leave only the DOREMiDi pedal adapter you want to connect plugged in, then try again.")
        val device = devices.single()
        if (systemProvides(device)) return finish(null)
        val input = findInput(device) ?: return finish("Android sees the adapter, but it did not expose a USB MIDI 1.0 input interface.")
        if (manager.hasPermission(device)) return finish(start(input))
        request = Request(input, finish)
        val permission = PendingIntent.getBroadcast(
            context, device.deviceId, Intent(permissionAction).setPackage(context.packageName),
            PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE,
        )
        try {
            manager.requestPermission(device, permission)
            main.postDelayed(permissionTimeout, 60_000)
        } catch (_: SecurityException) {
            finishRequest("Android could not request USB permission for the pedal adapter.")
        }
    }

    private fun findInput(device: UsbDevice): Input? {
        for (index in 0 until device.interfaceCount) {
            val intf = device.getInterface(index)
            if (intf.interfaceClass != UsbConstants.USB_CLASS_AUDIO || intf.interfaceSubclass != 3 ||
                intf.alternateSetting != 0 || intf.interfaceProtocol != 0) continue
            for (number in 0 until intf.endpointCount) {
                val endpoint = intf.getEndpoint(number)
                if (endpoint.type == UsbConstants.USB_ENDPOINT_XFER_BULK && endpoint.direction == UsbConstants.USB_DIR_IN) {
                    return Input(device, intf, endpoint)
                }
            }
        }
        return null
    }

    private fun start(input: Input): String? {
        if (systemProvides(input.device)) return null
        val connection = runCatching { usb?.openDevice(input.device) }.getOrNull()
            ?: return "Android could not open the USB pedal adapter."
        val claimed = runCatching { connection.claimInterface(input.intf, true) }.getOrDefault(false)
        if (!claimed) {
            connection.close()
            return "The pedal adapter's USB MIDI interface is busy or reserved by Android."
        }
        val active = Reader(input)
        reader = active
        onPortsChanged()
        thread(name = "Studio USB pedal") {
            val buffer = ByteArray(input.endpoint.maxPacketSize.coerceIn(4, 1024))
            try {
                while (active.reading) {
                    val count = connection.bulkTransfer(input.endpoint, buffer, buffer.size, 200)
                    val uptime = System.nanoTime() / 1e6
                    if (count <= 0) {
                        Thread.sleep(10)
                        continue
                    }
                    readUsbPedalMessages(buffer, count) { message ->
                        main.post {
                            if (reader === active) onMessage(input.id, message, uptime)
                        }
                    }
                }
            } catch (_: Exception) {
                // Android can invalidate the USB connection during a transfer.
            } finally {
                runCatching { connection.releaseInterface(input.intf) }
                connection.close()
                main.post { removeReader(active) }
            }
        }
        return null
    }

    fun useSystemPort(device: UsbDevice) {
        reader?.takeIf { it.input.device.deviceName == device.deviceName }?.let(::removeReader)
    }

    private fun finishRequest(error: String?) {
        main.removeCallbacks(permissionTimeout)
        val pending = request ?: return
        request = null
        pending.finish(error)
    }

    private fun removeReader(active: Reader) {
        active.reading = false
        if (reader !== active) return
        reader = null
        onPortsChanged()
    }

    override fun close() {
        finishRequest("USB pedal connection closed.")
        context.unregisterReceiver(receiver)
        reader?.let(::removeReader)
    }
}
