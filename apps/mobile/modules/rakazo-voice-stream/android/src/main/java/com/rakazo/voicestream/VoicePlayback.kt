package com.rakazo.voicestream

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Build
import android.os.Process
import java.util.ArrayDeque
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * The bot's voice: 24 kHz mono PCM16 chunks, each tagged with a generation, played through one
 * AudioTrack. One thread feeds the track from a bounded queue. A flush drops what is queued and
 * what the track holds, and raises the floor, so older audio that arrives late is refused.
 *
 * Played time is counted from the track's playback head, which only moves as samples are rendered.
 */
class VoicePlayback(
  private val prebufferMs: Int,
  private val onState: (state: String, generation: Int, playedMs: Int) -> Unit,
  private val onError: (String) -> Unit,
) {
  private class Chunk(val data: ByteArray) {
    var offset = 0
  }

  /** 0..1 level of the audio last handed to the track. */
  @Volatile var level = 0f
    private set

  private val lock = ReentrantLock()
  private val changed = lock.newCondition()
  private val queue = ArrayDeque<Chunk>()
  private var track: AudioTrack? = null
  private var thread: Thread? = null
  private var running = false
  private var started = false
  private var queuedBytes = 0
  private var floor = 0
  private var generation = 0
  private var firstQueuedAt = 0L
  private var overflowReported = false

  // Frames written to the track for the current generation, and the head position they started at.
  private var framesWritten = 0L
  private var base = 0L
  private var lastHead = 0L

  fun start() {
    val format = AudioFormat.Builder()
      .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
      .setSampleRate(SAMPLE_RATE)
      .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
      .build()
    val minimum = AudioTrack.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val builder = AudioTrack.Builder()
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build(),
      )
      .setAudioFormat(format)
      .setTransferMode(AudioTrack.MODE_STREAM)
      .setBufferSizeInBytes(maxOf(minimum, SAMPLE_RATE * 2 * BUFFER_MS / 1000))
    if (Build.VERSION.SDK_INT >= 26) builder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
    val created = try {
      builder.build()
    } catch (error: UnsupportedOperationException) {
      throw VoiceStreamException("playback", error.message ?: "The speaker could not be opened")
    }
    if (created.state != AudioTrack.STATE_INITIALIZED) {
      created.release()
      throw VoiceStreamException("playback", "The speaker could not be opened")
    }
    lock.withLock {
      track = created
      running = true
      base = 0
      lastHead = 0
    }
    thread = Thread(::feed, "rakazo-voice-playback").also { it.start() }
  }

  fun stop() {
    lock.withLock {
      running = false
      changed.signalAll()
    }
    thread?.join(JOIN_MS)
    thread = null
    lock.withLock {
      queue.clear()
      queuedBytes = 0
      track?.let { runCatching { it.pause() }; runCatching { it.flush() }; it.release() }
      track = null
      started = false
      level = 0f
    }
  }

  /** Queues [pcm]. Audio below the floor is dropped, and a newer generation replaces older audio. */
  fun enqueue(pcm: ByteArray, incoming: Int) {
    val even = pcm.size and 1.inv()
    if (even == 0) return
    lock.withLock {
      if (!running || incoming < floor) return
      if (incoming > generation) {
        val ended = dropAudio()
        if (ended.hadAudio) onState("idle", generation, ended.playedMs)
        generation = incoming
        floor = incoming
      }
      if (queuedBytes + even > MAX_QUEUED_BYTES) {
        if (!overflowReported) onError("Playback fell too far behind and dropped audio")
        overflowReported = true
        return
      }
      if (queue.isEmpty() && !started) firstQueuedAt = System.nanoTime()
      queue.addLast(Chunk(if (even == pcm.size) pcm else pcm.copyOf(even)))
      queuedBytes += even
      changed.signalAll()
    }
  }

  /** Drops everything queued and raises the floor. Returns the ms rendered of the generation it ended. */
  fun flush(newFloor: Int): Int = lock.withLock {
    val ended = dropAudio()
    if (ended.hadAudio) onState("idle", generation, ended.playedMs)
    floor = maxOf(floor, newFloor)
    generation = maxOf(generation, newFloor)
    ended.playedMs
  }

  private class Dropped(val playedMs: Int, val hadAudio: Boolean)

  /** Must hold the lock. The track is paused, flushed and left paused until the next prebuffer. */
  private fun dropAudio(): Dropped {
    val dropped = Dropped(playedMs(), queuedBytes > 0 || started)
    queue.clear()
    queuedBytes = 0
    started = false
    level = 0f
    overflowReported = false
    framesWritten = 0
    track?.let {
      runCatching { it.pause() }
      runCatching { it.flush() }
      base = head(it)
    }
    return dropped
  }

  /**
   * The frames the track has rendered. Some devices restart the head at zero after a flush and
   * others keep counting, so a head that goes backwards moves the base to zero.
   */
  private fun head(target: AudioTrack): Long {
    val raw = target.playbackHeadPosition.toLong() and 0xFFFFFFFFL
    if (raw < lastHead) base = 0
    lastHead = raw
    return raw
  }

  private fun renderedFrames(): Long {
    val current = track ?: return 0
    return (head(current) - base).coerceIn(0L, framesWritten)
  }

  private fun playedMs() = (renderedFrames() * 1000 / SAMPLE_RATE).toInt()

  private fun feed() {
    Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
    lock.withLock {
      try {
        while (running) step()
      } catch (_: InterruptedException) {
        // Stopped.
      }
    }
  }

  /** One pass of the playback thread, with the lock held. It always waits or writes. */
  private fun step() {
    val current = track ?: return
    if (!started) {
      if (queue.isEmpty()) {
        changed.await()
        return
      }
      val bufferedMs = queuedBytes * 1000L / (SAMPLE_RATE * 2)
      val waitedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - firstQueuedAt)
      // Audio shorter than the prebuffer still has to be heard, so the wait is bounded.
      if (bufferedMs < prebufferMs && waitedMs < prebufferMs) {
        changed.await(prebufferMs - waitedMs, TimeUnit.MILLISECONDS)
        return
      }
      try {
        current.play()
      } catch (error: IllegalStateException) {
        fail(error.message ?: "The speaker stopped")
        return
      }
      started = true
      onState("playing", generation, playedMs())
      return
    }
    val chunk = queue.peekFirst()
    if (chunk == null) {
      if (framesWritten > 0 && renderedFrames() >= framesWritten) {
        runCatching { current.pause() }
        started = false
        level = 0f
        onState("idle", generation, playedMs())
      } else {
        changed.await(DRAIN_POLL_MS, TimeUnit.MILLISECONDS)
      }
      return
    }
    val written = current.write(chunk.data, chunk.offset, chunk.data.size - chunk.offset, AudioTrack.WRITE_NON_BLOCKING)
    if (written < 0) {
      fail("The speaker stopped (code $written)")
      return
    }
    if (written == 0) {
      // The track's buffer is full; room opens as it plays.
      changed.await(FULL_POLL_MS, TimeUnit.MILLISECONDS)
      return
    }
    level = VoiceCapture.levelOf(chunk.data.copyOfRange(chunk.offset, chunk.offset + written))
    chunk.offset += written
    framesWritten += written / 2
    queuedBytes -= written
    if (chunk.offset >= chunk.data.size) queue.removeFirst()
  }

  private fun fail(message: String) {
    running = false
    onError(message)
  }

  private companion object {
    const val SAMPLE_RATE = VoiceCapture.OUTPUT_RATE
    const val BUFFER_MS = 300
    const val MAX_QUEUED_BYTES = SAMPLE_RATE * 2 * 20
    const val JOIN_MS = 500L
    const val DRAIN_POLL_MS = 10L
    const val FULL_POLL_MS = 5L
  }
}
