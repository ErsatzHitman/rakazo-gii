package com.rakazo.voicestream

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.audiofx.AcousticEchoCanceler
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

class StartOptions : Record {
  @Field val chunkMs: Int = 20
  @Field val prebufferMs: Int = 60
}

/**
 * Live call audio for the app: the microphone out as 24 kHz mono PCM16 chunks, and the bot's voice
 * in. Bytes cross the bridge as base64. Version 1 of this API is what the JavaScript wrapper checks
 * for before it offers a live call. The microphone foreground service stays in RakazoNotifications.
 */
class RakazoVoiceStreamModule : Module() {
  private val micMuted = AtomicBoolean(false)
  @Volatile private var session: Session? = null

  override fun definition() = ModuleDefinition {
    Name("RakazoVoiceStream")
    Events("onMicPcm", "onLevel", "onPlayback", "onRoute", "onInterruption", "onError")

    Function("getCapabilities") {
      mapOf(
        "apiVersion" to API_VERSION,
        "echoCancellation" to AcousticEchoCanceler.isAvailable(),
        "sampleRate" to VoiceCapture.OUTPUT_RATE,
      )
    }

    AsyncFunction("start") { options: StartOptions -> start(options) }

    AsyncFunction("stop") { stop() }

    Function("setMicMuted") { muted: Boolean ->
      micMuted.set(muted)
      session?.capture?.setMuted(muted)
      Unit
    }

    Function("enqueuePlayback") { pcmBase64: String, generation: Int ->
      session?.playback?.enqueue(Base64.decode(pcmBase64, Base64.NO_WRAP), generation)
      Unit
    }

    Function("flush") { generation: Int -> session?.playback?.flush(generation) ?: 0 }

    OnDestroy { stop() }
  }

  @Synchronized
  private fun start(options: StartOptions): Map<String, Any> {
    session?.let { return it.state() }
    val context = appContext.reactContext
      ?: throw CodedException("ERR_VOICE_STREAM_ENGINE", "Android application context is unavailable", null)
    if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      throw CodedException("ERR_VOICE_STREAM_CAPTURE", "Microphone permission is not granted", null)
    }
    val next = Session(context, options.chunkMs.coerceIn(20, 100), options.prebufferMs.coerceAtLeast(0))
    try {
      next.open(micMuted.get())
    } catch (error: VoiceStreamException) {
      next.close()
      throw CodedException("ERR_VOICE_STREAM_${error.code.uppercase()}", error.message, null)
    } catch (error: Exception) {
      next.close()
      throw CodedException("ERR_VOICE_STREAM_ENGINE", error.message, error)
    }
    session = next
    // A mute that raced with the start is applied now that the session can be reached.
    next.capture?.setMuted(micMuted.get())
    return next.state()
  }

  @Synchronized
  private fun stop() {
    session?.close()
    session = null
  }

  private inner class Session(context: Context, private val chunkMs: Int, private val prebufferMs: Int) {
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val main = Handler(Looper.getMainLooper())
    private val levels: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
    private var levelTask: ScheduledFuture<*>? = null
    private var previousMode = AudioManager.MODE_NORMAL
    private var previousSpeaker = false
    private var focusRequest: AudioFocusRequest? = null
    private var focusLost = false
    private var opened = false
    private var smoothedMic = 0f
    private var smoothedOut = 0f
    private var reported = Pair(0f, 0f)

    var capture: VoiceCapture? = null
      private set
    var playback: VoicePlayback? = null
      private set

    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
      if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
        focusLost = true
        sendEvent("onInterruption", mapOf("state" to "began"))
      } else if (change == AudioManager.AUDIOFOCUS_GAIN && focusLost) {
        focusLost = false
        sendEvent("onInterruption", mapOf("state" to "ended"))
      }
    }

    private val deviceCallback = object : AudioDeviceCallback() {
      override fun onAudioDevicesAdded(addedDevices: Array<AudioDeviceInfo>) = devicesChanged()
      override fun onAudioDevicesRemoved(removedDevices: Array<AudioDeviceInfo>) = devicesChanged()
    }

    fun open(muted: Boolean) {
      opened = true
      previousMode = audio.mode
      previousSpeaker = audio.isSpeakerphoneOn
      audio.mode = AudioManager.MODE_IN_COMMUNICATION
      chooseRoute()
      requestFocus()
      val microphone = VoiceCapture(
        chunkMs,
        { pcm -> sendEvent("onMicPcm", mapOf("pcm" to Base64.encodeToString(pcm, Base64.NO_WRAP), "seq" to nextSequence())) },
        { message -> sendEvent("onError", mapOf("code" to "capture", "message" to message)) },
      )
      microphone.setMuted(muted)
      capture = microphone
      val speaker = VoicePlayback(
        prebufferMs,
        { state, generation, playedMs ->
          sendEvent("onPlayback", mapOf("state" to state, "generation" to generation, "playedMs" to playedMs))
        },
        { message -> sendEvent("onError", mapOf("code" to "playback", "message" to message)) },
      )
      playback = speaker
      speaker.start()
      microphone.start()
      audio.registerAudioDeviceCallback(deviceCallback, main)
      levelTask = levels.scheduleAtFixedRate({ reportLevels() }, LEVEL_MS, LEVEL_MS, TimeUnit.MILLISECONDS)
    }

    fun state(): Map<String, Any> =
      mapOf("echoCancellation" to (capture?.echoCancellation ?: false), "route" to currentRoute())

    /** Safe to call twice, and after a failed open. */
    fun close() {
      if (!opened) return
      opened = false
      levelTask?.cancel(false)
      levels.shutdown()
      runCatching { audio.unregisterAudioDeviceCallback(deviceCallback) }
      capture?.stop()
      playback?.stop()
      capture = null
      playback = null
      abandonFocus()
      if (Build.VERSION.SDK_INT >= 31) runCatching { audio.clearCommunicationDevice() }
      else audio.isSpeakerphoneOn = previousSpeaker
      audio.mode = previousMode
    }

    private var sequence = 0
    private fun nextSequence() = sequence++

    private fun devicesChanged() {
      chooseRoute()
      sendEvent(
        "onRoute",
        mapOf("route" to currentRoute(), "echoCancellation" to (capture?.echoCancellation ?: false)),
      )
    }

    private fun reportLevels() {
      val mic = capture?.level ?: 0f
      val out = playback?.level ?: 0f
      // Fast attack, slow release, so the orb follows speech without flicker.
      smoothedMic = if (mic > smoothedMic) mic else smoothedMic * 0.8f + mic * 0.2f
      smoothedOut = if (out > smoothedOut) out else smoothedOut * 0.8f + out * 0.2f
      if (abs(smoothedMic - reported.first) <= 0.002f && abs(smoothedOut - reported.second) <= 0.002f) return
      reported = Pair(smoothedMic, smoothedOut)
      sendEvent("onLevel", mapOf("mic" to smoothedMic.toDouble(), "out" to smoothedOut.toDouble()))
    }

    /** A wired or Bluetooth headset when one is connected, else the built-in speaker. */
    private fun chooseRoute() {
      if (Build.VERSION.SDK_INT >= 31) {
        val devices = audio.availableCommunicationDevices
        val target = devices.firstOrNull { routeOf(it) == "wired" }
          ?: devices.firstOrNull { routeOf(it) == "bluetooth" }
          ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        if (target != null) runCatching { audio.setCommunicationDevice(target) }
      } else {
        val headset = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { routeOf(it) == "wired" }
        audio.isSpeakerphoneOn = !headset
      }
    }

    private fun currentRoute(): String {
      if (Build.VERSION.SDK_INT >= 31) {
        return audio.communicationDevice?.let(::routeOf) ?: "other"
      }
      val outputs = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
      return when {
        outputs.any { routeOf(it) == "wired" } -> "wired"
        audio.isSpeakerphoneOn -> "speaker"
        else -> "receiver"
      }
    }

    private fun routeOf(device: AudioDeviceInfo): String = when (device.type) {
      AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
      AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "receiver"
      AudioDeviceInfo.TYPE_WIRED_HEADSET,
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
      AudioDeviceInfo.TYPE_USB_HEADSET -> "wired"
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "bluetooth"
      else -> if (Build.VERSION.SDK_INT >= 31 && device.type == AudioDeviceInfo.TYPE_BLE_HEADSET) "bluetooth" else "other"
    }

    private fun requestFocus() {
      val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
      if (Build.VERSION.SDK_INT >= 26) {
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
          .setAudioAttributes(attributes)
          .setOnAudioFocusChangeListener(focusListener, main)
          .build()
        focusRequest = request
        audio.requestAudioFocus(request)
      } else {
        @Suppress("DEPRECATION")
        audio.requestAudioFocus(focusListener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
      }
    }

    private fun abandonFocus() {
      if (Build.VERSION.SDK_INT >= 26) {
        focusRequest?.let { audio.abandonAudioFocusRequest(it) }
        focusRequest = null
      } else {
        @Suppress("DEPRECATION")
        audio.abandonAudioFocus(focusListener)
      }
    }
  }

  private companion object {
    const val API_VERSION = 1
    const val LEVEL_MS = 35L
  }
}
