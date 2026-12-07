package com.rakazo.voicestream

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Process
import kotlin.math.sqrt

class VoiceStreamException(val code: String, message: String) : Exception(message)

/**
 * The microphone as 24 kHz mono PCM16 chunks of [chunkMs]. It records from the voice communication
 * source, so the platform's echo canceler and noise suppressor can be attached, and falls back to
 * a rate the device does support, resampled to 24 kHz.
 */
class VoiceCapture(
  private val chunkMs: Int,
  private val onChunk: (ByteArray) -> Unit,
  private val onError: (String) -> Unit,
) {
  /** True only when the platform's echo canceler is attached and on. */
  var echoCancellation = false
    private set

  /** 0..1 level of the latest chunk. */
  @Volatile var level = 0f
    private set

  private val gate = Any()
  private var muted = false
  @Volatile private var running = false
  private var record: AudioRecord? = null
  private var resampler: StreamResampler? = null
  private var echoCanceler: AcousticEchoCanceler? = null
  private var suppressor: NoiseSuppressor? = null
  private var thread: Thread? = null
  private var inputRate = OUTPUT_RATE

  /** Once this returns, no chunk is handed on until the microphone is unmuted. */
  fun setMuted(value: Boolean) {
    synchronized(gate) {
      muted = value
      if (value) level = 0f
    }
  }

  @SuppressLint("MissingPermission")
  fun start() {
    var source: AudioRecord? = null
    for (rate in RATES) {
      source = open(rate)
      if (source != null) {
        inputRate = rate
        break
      }
    }
    if (source == null) throw VoiceStreamException("capture", "No microphone input is available")
    record = source
    resampler = if (inputRate == OUTPUT_RATE) null else StreamResampler(inputRate, OUTPUT_RATE)
    attachEffects(source.audioSessionId)
    try {
      source.startRecording()
    } catch (error: IllegalStateException) {
      release()
      throw VoiceStreamException("capture", error.message ?: "The microphone did not start")
    }
    if (source.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
      release()
      throw VoiceStreamException("capture", "The microphone is in use by another app")
    }
    running = true
    thread = Thread({ readLoop(source) }, "rakazo-voice-capture").also { it.start() }
  }

  fun stop() {
    running = false
    runCatching { record?.stop() }
    thread?.join(JOIN_MS)
    thread = null
    release()
  }

  @SuppressLint("MissingPermission")
  private fun open(rate: Int): AudioRecord? {
    val minimum = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (minimum <= 0) return null
    val size = maxOf(minimum * 2, bytesFor(rate) * 4)
    val candidate = try {
      AudioRecord(
        MediaRecorder.AudioSource.VOICE_COMMUNICATION,
        rate,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
        size,
      )
    } catch (_: IllegalArgumentException) {
      return null
    }
    if (candidate.state == AudioRecord.STATE_INITIALIZED) return candidate
    candidate.release()
    return null
  }

  private fun attachEffects(sessionId: Int) {
    if (AcousticEchoCanceler.isAvailable()) {
      echoCanceler = runCatching { AcousticEchoCanceler.create(sessionId) }.getOrNull()
      echoCancellation = echoCanceler?.let { runCatching { it.setEnabled(true) == 0 && it.enabled }.getOrDefault(false) } ?: false
    }
    if (NoiseSuppressor.isAvailable()) {
      suppressor = runCatching { NoiseSuppressor.create(sessionId) }.getOrNull()
      suppressor?.let { runCatching { it.setEnabled(true) } }
    }
  }

  private fun readLoop(source: AudioRecord) {
    Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
    val input = ByteArray(bytesFor(inputRate))
    val chunkBytes = bytesFor(OUTPUT_RATE)
    var pending = ByteArray(chunkBytes * 4)
    var filled = 0
    while (running) {
      val read = source.read(input, 0, input.size)
      if (read < 0) {
        if (running) onError("The microphone stopped (code $read)")
        return
      }
      if (read == 0) continue
      if (isMuted()) {
        filled = 0
        continue
      }
      val converted = resampler?.process(input, read) ?: input.copyOf(read)
      if (filled + converted.size > pending.size) pending = pending.copyOf(filled + converted.size)
      System.arraycopy(converted, 0, pending, filled, converted.size)
      filled += converted.size
      while (filled >= chunkBytes) {
        emit(pending.copyOfRange(0, chunkBytes))
        System.arraycopy(pending, chunkBytes, pending, 0, filled - chunkBytes)
        filled -= chunkBytes
      }
    }
  }

  private fun isMuted() = synchronized(gate) { muted }

  private fun emit(chunk: ByteArray) {
    synchronized(gate) {
      if (muted) return
      level = levelOf(chunk)
      onChunk(chunk)
    }
  }

  private fun release() {
    echoCanceler?.let { runCatching { it.release() } }
    suppressor?.let { runCatching { it.release() } }
    echoCanceler = null
    suppressor = null
    record?.let { runCatching { it.release() } }
    record = null
    level = 0f
  }

  /** Bytes of PCM16 mono in one chunk at [rate]. */
  private fun bytesFor(rate: Int) = rate * 2 * chunkMs / 1000

  companion object {
    const val OUTPUT_RATE = 24_000
    private val RATES = intArrayOf(OUTPUT_RATE, 48_000, 16_000)
    private const val JOIN_MS = 500L
    private const val LEVEL_GAIN = 4f

    fun levelOf(pcm: ByteArray): Float {
      val count = pcm.size / 2
      if (count == 0) return 0f
      var sum = 0.0
      for (i in 0 until count) {
        val sample = ((pcm[i * 2 + 1].toInt() shl 8) or (pcm[i * 2].toInt() and 0xFF)).toShort() / 32768.0
        sum += sample * sample
      }
      return minOf(1f, (sqrt(sum / count) * LEVEL_GAIN).toFloat())
    }
  }
}
