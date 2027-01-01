package io.github.daaniv.concertmidistudio

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.hardware.usb.UsbDevice
import android.media.midi.MidiDevice
import android.media.midi.MidiDeviceInfo
import android.media.midi.MidiInputPort
import android.media.midi.MidiManager
import android.media.midi.MidiOutputPort
import android.media.midi.MidiReceiver
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.IOException
import java.util.UUID

@CapacitorPlugin(
    name = "StudioMidi",
    permissions = [
        Permission(alias = "nearbyMidi", strings = [Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT]),
        Permission(alias = "legacyMidiScan", strings = [Manifest.permission.ACCESS_FINE_LOCATION]),
    ],
)
class StudioMidiPlugin : Plugin() {
    private data class OpenDevice(
        val device: MidiDevice,
        val fromDevice: MutableList<MidiOutputPort> = mutableListOf(),
        val toDevice: MutableMap<Int, MidiInputPort> = mutableMapOf(),
        val activeChannels: MutableMap<Int, MutableSet<Int>> = mutableMapOf(),
    )

    private val main = Handler(Looper.getMainLooper())
    private val midi get() = context.getSystemService(MidiManager::class.java)
    private val devices = mutableMapOf<Int, OpenDevice>()
    private val opening = mutableSetOf<Int>()
    private var watching = false
    private var paused = false
    private var generation = 0
    private var bluetoothScan: (() -> Unit)? = null
    private var chooser: AlertDialog? = null
    private var bluetoothCall: PluginCall? = null
    private var directPedal: DirectUsbPedal? = null

    private val callback = object : MidiManager.DeviceCallback() {
        override fun onDeviceAdded(info: MidiDeviceInfo) = openDevice(info)
        override fun onDeviceRemoved(info: MidiDeviceInfo) {
            closeDevice(info.id)
            publishPorts()
        }
    }

    @PluginMethod
    fun connect(call: PluginCall) = onMain {
        val manager = midi ?: return@onMain call.reject("Android MIDI is unavailable", "UNAVAILABLE")
        if (!watching) {
            watching = true
            if (Build.VERSION.SDK_INT >= 33) {
                manager.registerDeviceCallback(MidiManager.TRANSPORT_MIDI_BYTE_STREAM, context.mainExecutor, callback)
            } else {
                @Suppress("DEPRECATION")
                manager.registerDeviceCallback(callback, main)
            }
        }
        scanMidiDevices()
        call.resolve(JSObject().put("ports", ports()).put("uptimeMs", System.nanoTime() / 1e6))
    }

    @PluginMethod
    fun disconnect(call: PluginCall) = onMain {
        clear()
        call.resolve()
    }

    @PluginMethod
    fun connectDirectUsbPedal(call: PluginCall) = onMain {
        if (!watching) return@onMain call.reject("Open MIDI before connecting the USB pedal adapter.")
        val pedal = directPedal ?: DirectUsbPedal(context, main, ::systemProvidesUsbPort, ::publishPorts) { id, message, uptime ->
            if (!paused) publishInput(id, message, uptime)
        }.also { directPedal = it }
        pedal.connect { error ->
            if (error == null) {
                scanMidiDevices()
                call.resolve(JSObject().put("portId", pedal.portId))
            } else call.reject(error)
        }
    }

    @PluginMethod
    fun send(call: PluginCall) = onMain {
        if (paused) return@onMain call.resolve()
        val parts = call.getString("portId")?.split(':').orEmpty()
        val device = parts.getOrNull(1)?.toIntOrNull()?.let(devices::get)
        val number = parts.getOrNull(3)?.toIntOrNull()
        if (device == null || number == null || parts.getOrNull(2) != "out") {
            return@onMain call.reject("MIDI output is unavailable", "UNAVAILABLE")
        }
        val data = call.getArray("data") ?: return@onMain call.reject("Missing MIDI data")
        if (data.length() !in 1..3) return@onMain call.reject("Expected a short MIDI message")
        val bytes = ByteArray(data.length())
        for (index in bytes.indices) {
            val value = data.optInt(index, -1)
            if (value !in 0..255) return@onMain call.reject("Invalid MIDI byte")
            bytes[index] = value.toByte()
        }
        val port = device.toDevice[number] ?: device.device.openInputPort(number)?.also {
            device.toDevice[number] = it
        } ?: return@onMain call.reject("MIDI output is busy", "UNAVAILABLE")
        try {
            port.send(bytes, 0, bytes.size)
            val status = bytes[0].toInt() and 255
            if (status in 0x80..0xEF) {
                device.activeChannels.getOrPut(number) { mutableSetOf() }.add(status and 15)
            }
            call.resolve()
        } catch (error: IOException) {
            call.reject("MIDI output failed", "UNAVAILABLE", error)
        }
    }

    @PluginMethod
    fun connectBluetooth(call: PluginCall) {
        val alias = if (Build.VERSION.SDK_INT >= 31) "nearbyMidi" else "legacyMidiScan"
        if (getPermissionState(alias) == PermissionState.GRANTED) startBluetoothScan(call)
        else requestPermissionForAlias(alias, call, "bluetoothPermission")
    }

    @PermissionCallback
    private fun bluetoothPermission(call: PluginCall) {
        val alias = if (Build.VERSION.SDK_INT >= 31) "nearbyMidi" else "legacyMidiScan"
        if (getPermissionState(alias) == PermissionState.GRANTED) startBluetoothScan(call)
        else call.reject("Bluetooth MIDI permission denied", "PERMISSION_DENIED")
    }

    @SuppressLint("MissingPermission")
    private fun startBluetoothScan(call: PluginCall) = onMain {
        if (bluetoothCall != null) return@onMain call.reject("A Bluetooth MIDI scan is already open")
        val manager = midi ?: return@onMain call.reject("Android MIDI is unavailable", "UNAVAILABLE")
        val scanner = context.getSystemService(BluetoothManager::class.java)?.adapter?.bluetoothLeScanner
            ?: return@onMain call.reject("Turn on Bluetooth to scan for MIDI devices", "UNAVAILABLE")
        val found = linkedMapOf<BluetoothDevice, String>()
        bluetoothCall = call
        val scan = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) = onMain {
                val name = result.scanRecord?.deviceName ?: result.device.name ?: "Bluetooth MIDI"
                found[result.device] = name
            }

            override fun onScanFailed(errorCode: Int) = onMain {
                finishBluetooth("Bluetooth MIDI scan failed ($errorCode)")
            }
        }
        val timeout = Runnable {
            stopScan()
            if (found.isEmpty()) {
                finishBluetooth("No Bluetooth MIDI devices found")
            } else {
                val options = found.entries.toList()
                chooser = AlertDialog.Builder(activity)
                    .setTitle("Connect Bluetooth MIDI")
                    .setItems(options.map { it.value }.toTypedArray()) { _, which ->
                        val selected = options[which].key
                        manager.openBluetoothDevice(selected, { device ->
                            if (device == null) finishBluetooth("Could not open Bluetooth MIDI")
                            else if (bluetoothCall !== call || paused) closeQuietly(device)
                            else {
                                attachDevice(device)
                                finishBluetooth()
                            }
                        }, main)
                    }
                    .setOnCancelListener { finishBluetooth("Bluetooth MIDI selection cancelled") }
                    .show()
            }
        }
        bluetoothScan = {
            main.removeCallbacks(timeout)
            runCatching { scanner.stopScan(scan) }
        }
        val filter = ScanFilter.Builder()
            .setServiceUuid(ParcelUuid(UUID.fromString("03b80e5a-ede8-4b33-a751-6ce34ec4c700")))
            .build()
        try {
            scanner.startScan(listOf(filter), ScanSettings.Builder().build(), scan)
            main.postDelayed(timeout, 4500)
        } catch (error: SecurityException) {
            finishBluetooth("Bluetooth MIDI permission denied")
        }
    }

    @PluginMethod
    fun disconnectBluetooth(call: PluginCall) = onMain {
        if (bluetoothCall != null) finishBluetooth("Bluetooth MIDI disconnected")
        devices.values.filter { it.device.info.type == MidiDeviceInfo.TYPE_BLUETOOTH }
            .map { it.device.info.id }.forEach(::closeDevice)
        publishPorts()
        call.resolve()
    }

    private fun stopScan() {
        bluetoothScan?.invoke()
        bluetoothScan = null
    }

    private fun finishBluetooth(error: String? = null) {
        stopScan()
        chooser?.dismiss()
        chooser = null
        val call = bluetoothCall ?: return
        bluetoothCall = null
        if (error == null) call.resolve() else call.reject(error)
    }

    private fun midiDevices(): Collection<MidiDeviceInfo> {
        val manager = midi ?: return emptyList()
        return if (Build.VERSION.SDK_INT >= 33) {
            manager.getDevicesForTransport(MidiManager.TRANSPORT_MIDI_BYTE_STREAM)
        } else {
            @Suppress("DEPRECATION")
            manager.devices.toList()
        }
    }

    private fun midiUsbDevice(info: MidiDeviceInfo): UsbDevice? =
        if (Build.VERSION.SDK_INT >= 33) info.properties.getParcelable(MidiDeviceInfo.PROPERTY_USB_DEVICE, UsbDevice::class.java)
        else {
            @Suppress("DEPRECATION")
            info.properties.getParcelable(MidiDeviceInfo.PROPERTY_USB_DEVICE)
        }

    private fun systemProvidesUsbPort(device: UsbDevice): Boolean =
        devices.values.any { opened ->
            val info = opened.device.info
            info.type == MidiDeviceInfo.TYPE_USB && opened.fromDevice.isNotEmpty() && (
                midiUsbDevice(info)?.let { it.deviceName == device.deviceName } ?: isDirectUsbPedalName(
                    "${info.properties.getString(MidiDeviceInfo.PROPERTY_NAME).orEmpty()} " +
                        info.properties.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER).orEmpty(),
                )
            )
        }

    private fun scanMidiDevices() {
        val attached = midiDevices()
        val attachedIds = attached.mapTo(mutableSetOf()) { it.id }
        opening.retainAll(attachedIds)
        val removed = devices.values.map { it.device.info }
            .filter { it.type != MidiDeviceInfo.TYPE_BLUETOOTH && it.id !in attachedIds }
        removed.forEach { closeDevice(it.id) }
        if (removed.isNotEmpty()) publishPorts()
        attached.forEach(::openDevice)
    }

    private fun openDevice(info: MidiDeviceInfo) {
        // BLE devices opened by this app are already attached through the Bluetooth chooser.
        if (!watching || info.type == MidiDeviceInfo.TYPE_BLUETOOTH || devices.containsKey(info.id) || !opening.add(info.id)) return
        val attempt = generation
        midi?.openDevice(info, { device ->
            if (attempt == generation && opening.remove(info.id) && device != null) attachDevice(device)
            else if (device != null) closeQuietly(device)
        }, main)
    }

    private fun attachDevice(device: MidiDevice) {
        val id = device.info.id
        if (devices.containsKey(id)) {
            closeQuietly(device)
            return
        }
        val opened = OpenDevice(device)
        devices[id] = opened
        for (info in device.info.ports) {
            if (info.type != MidiDeviceInfo.PortInfo.TYPE_OUTPUT) continue
            val port = device.openOutputPort(info.portNumber) ?: continue
            val portId = portId(id, "in", info.portNumber)
            val framer = MidiFramer()
            port.connect(object : MidiReceiver() {
                override fun onSend(data: ByteArray, offset: Int, count: Int, timestamp: Long) {
                    val uptime = (if (timestamp > 0) timestamp else System.nanoTime()) / 1e6
                    framer.push(data, offset, count) { message ->
                        onMain {
                            if (!paused && devices[id] === opened) {
                                publishInput(portId, message, uptime)
                            }
                        }
                    }
                }
            })
            opened.fromDevice.add(port)
        }
        if (device.info.type == MidiDeviceInfo.TYPE_USB && opened.fromDevice.isNotEmpty()) {
            midiUsbDevice(device.info)?.let { directPedal?.useSystemPort(it) }
        }
        publishPorts()
    }

    private fun ports(): JSArray {
        val result = JSArray()
        for ((id, opened) in devices) {
            val info = opened.device.info
            val name = info.properties.getString(MidiDeviceInfo.PROPERTY_NAME) ?: "MIDI device"
            val manufacturer = info.properties.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER).orEmpty()
            val transport = when (info.type) {
                MidiDeviceInfo.TYPE_USB -> "usb"
                MidiDeviceInfo.TYPE_BLUETOOTH -> "bluetooth"
                else -> "virtual"
            }
            for (port in info.ports) {
                val input = port.type == MidiDeviceInfo.PortInfo.TYPE_OUTPUT
                result.put(JSObject()
                    .put("id", portId(id, if (input) "in" else "out", port.portNumber))
                    .put("type", if (input) "input" else "output")
                    .put("name", if (port.name.isNullOrBlank() || port.name == name) name else "$name · ${port.name}")
                    .put("manufacturer", manufacturer)
                    .put("transport", transport))
            }
        }
        directPedal?.let { pedal ->
            pedal.portId?.let { id ->
                result.put(JSObject()
                    .put("id", id)
                    .put("type", "input")
                    .put("name", pedal.portName)
                    .put("manufacturer", "DOREMiDi")
                    .put("transport", "usb"))
            }
        }
        return result
    }

    private fun publishInput(id: String, message: List<Int>, uptime: Double) =
        notifyListeners("midiInput", JSObject().put("portId", id).put("data", JSArray(message)).put("uptimeMs", uptime))

    private fun publishPorts() = notifyListeners("midiPortsChanged", JSObject().put("ports", ports()))

    private fun portId(device: Int, direction: String, port: Int) = "android:$device:$direction:$port"

    private fun release(opened: OpenDevice) {
        for ((number, channels) in opened.activeChannels) {
            val port = opened.toDevice[number] ?: continue
            for (channel in channels) {
                for (controller in listOf(64, 66, 67, 123)) {
                    val message = byteArrayOf((0xB0 or channel).toByte(), controller.toByte(), 0)
                    runCatching { port.send(message, 0, message.size) }
                }
            }
        }
        opened.activeChannels.clear()
    }

    private fun closeDevice(id: Int) {
        opening.remove(id)
        val opened = devices.remove(id) ?: return
        release(opened)
        opened.fromDevice.forEach(::closeQuietly)
        opened.toDevice.values.forEach(::closeQuietly)
        closeQuietly(opened.device)
    }

    private fun clear() {
        generation++
        if (bluetoothCall != null) finishBluetooth("Bluetooth MIDI disconnected")
        directPedal?.close()
        directPedal = null
        if (watching) midi?.unregisterDeviceCallback(callback)
        watching = false
        opening.clear()
        devices.keys.toList().forEach(::closeDevice)
    }

    private fun closeQuietly(value: AutoCloseable) {
        runCatching { value.close() }
    }

    private fun onMain(task: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) task()
        else main.post { task() }
    }

    override fun handleOnPause() {
        paused = true
        if (bluetoothCall != null) finishBluetooth("Bluetooth MIDI scan interrupted")
        devices.values.forEach(::release)
    }

    override fun handleOnResume() {
        paused = false
        if (watching) scanMidiDevices()
    }

    override fun handleOnDestroy() = clear()
}
