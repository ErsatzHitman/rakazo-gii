package com.rakazo.voicestream

import java.io.ByteArrayOutputStream
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Converts 16-bit little-endian mono PCM from one sample rate to another, one chunk at a time.
 *
 * Each output sample is a windowed-sinc interpolation of the input around its position. When the
 * rate goes down the sinc is narrowed to the new Nyquist, which is the low-pass that keeps what is
 * above it from folding back into speech. The filter history, the position and an odd trailing
 * byte are all kept between calls, so cutting the input anywhere gives the same output as feeding
 * it whole.
 */
class StreamResampler(private val inputRate: Int, private val outputRate: Int) {
  init {
    require(inputRate > 0 && outputRate > 0) { "Sample rates must be positive" }
  }

  private val divisor = gcd(inputRate, outputRate)
  private val phases = outputRate / divisor

  // The kernel reaches this many input samples to each side of a position.
  private val reach = (ZERO_CROSSINGS / minOf(1.0, outputRate.toDouble() / inputRate)).toInt() + 1
  private val kernel = Array(phases) { phase -> kernelFor(phase.toDouble() / phases) }

  private var samples = FloatArray(0)
  // The absolute index of samples[0]; input before the first sample counts as silence.
  private var first = 0L
  private var received = 0L
  private var produced = 0L
  private var carry = -1

  /** Feeds the first [length] bytes of [pcm] and returns the output that is now complete. */
  fun process(pcm: ByteArray, length: Int = pcm.size): ByteArray {
    append(pcm, length)
    val out = ByteArrayOutputStream()
    while (true) {
      val position = produced * inputRate
      val index = position / outputRate
      if (index + reach > received - 1) break
      val weights = kernel[((position % outputRate) / divisor).toInt()]
      var sum = 0f
      for (tap in weights.indices) sum += weights[tap] * sampleAt(index - reach + 1 + tap)
      val value = sum.roundToInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
      out.write(value and 0xFF)
      out.write((value shr 8) and 0xFF)
      produced += 1
    }
    discardUsed()
    return out.toByteArray()
  }

  private fun append(pcm: ByteArray, length: Int) {
    val joined = if (carry >= 0) 1 else 0
    val pairs = (length + joined) / 2
    val grown = samples.copyOf(samples.size + pairs)
    var at = samples.size
    var pending = carry
    for (i in 0 until length) {
      val byte = pcm[i].toInt() and 0xFF
      if (pending < 0) {
        pending = byte
      } else {
        grown[at++] = ((byte shl 8) or pending).toShort().toFloat()
        pending = -1
      }
    }
    carry = pending
    samples = grown
    received += pairs
  }

  private fun sampleAt(absolute: Long): Float {
    val at = absolute - first
    return if (absolute < 0 || at >= samples.size) 0f else samples[at.toInt()]
  }

  /** Keeps only the history the next output still reaches. */
  private fun discardUsed() {
    val keepFrom = (produced * inputRate) / outputRate - reach + 1
    val drop = (keepFrom - first).coerceIn(0L, samples.size.toLong()).toInt()
    if (drop == 0) return
    samples = samples.copyOfRange(drop, samples.size)
    first += drop
  }

  /** The weights for a position [fraction] of a sample past an input sample, summing to one. */
  private fun kernelFor(fraction: Double): FloatArray {
    val cutoff = minOf(1.0, outputRate.toDouble() / inputRate)
    val weights = DoubleArray(reach * 2) { tap ->
      val distance = (tap - reach + 1) - fraction
      val window = if (abs(distance) >= reach) 0.0 else 0.5 + 0.5 * cos(PI * distance / reach)
      cutoff * sinc(cutoff * distance) * window
    }
    val total = weights.sum()
    return FloatArray(weights.size) { (weights[it] / total).toFloat() }
  }

  private fun sinc(x: Double) = if (x == 0.0) 1.0 else sin(PI * x) / (PI * x)

  private fun gcd(a: Int, b: Int): Int = if (b == 0) a else gcd(b, a % b)

  private companion object {
    const val ZERO_CROSSINGS = 8.0
  }
}
