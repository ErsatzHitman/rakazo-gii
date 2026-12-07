package com.rakazo.voicestream

import java.io.ByteArrayOutputStream
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StreamResamplerTest {
  private fun tone(rate: Int, hertz: Int, samples: Int, amplitude: Int = 10_000): ShortArray =
    ShortArray(samples) { (amplitude * sin(2 * PI * hertz * it / rate)).roundToInt().toShort() }

  private fun bytes(samples: ShortArray): ByteArray {
    val out = ByteArray(samples.size * 2)
    for (i in samples.indices) {
      out[i * 2] = (samples[i].toInt() and 0xFF).toByte()
      out[i * 2 + 1] = (samples[i].toInt() shr 8).toByte()
    }
    return out
  }

  private fun samples(pcm: ByteArray): ShortArray =
    ShortArray(pcm.size / 2) { ((pcm[it * 2 + 1].toInt() shl 8) or (pcm[it * 2].toInt() and 0xFF)).toShort() }

  private fun resampleInPieces(from: Int, input: ByteArray, sizes: List<Int>): ShortArray {
    val resampler = StreamResampler(from, 24_000)
    val out = ByteArrayOutputStream()
    var at = 0
    var next = 0
    while (at < input.size) {
      val size = minOf(sizes[next++ % sizes.size], input.size - at)
      out.write(resampler.process(input.copyOfRange(at, at + size)))
      at += size
    }
    return samples(out.toByteArray())
  }

  private fun rms(values: ShortArray, from: Int) =
    sqrt(values.drop(from).sumOf { it.toDouble() * it } / (values.size - from))

  @Test
  fun `chunk edges leave the output where one pass puts it`() {
    val low = tone(48_000, 1000, 4800)
    val high = tone(48_000, 3500, 4800, 3000)
    val mixed = ShortArray(4800) { (low[it] + high[it]).toShort() }
    val input = bytes(mixed)
    val whole = resampleInPieces(48_000, input, listOf(input.size))
    // Pieces of 1, 7, 480 and 333 bytes cut samples in half as well as between them.
    val pieces = resampleInPieces(48_000, input, listOf(1, 7, 480, 333, 2, 1000, 977))
    assertEquals(whole.size, pieces.size)
    for (i in whole.indices) assertTrue("sample $i", abs(whole[i] - pieces[i]) <= 1)
  }

  @Test
  fun `an odd trailing byte waits for its pair`() {
    val resampler = StreamResampler(16_000, 24_000)
    val input = bytes(tone(16_000, 1000, 1600))
    assertEquals(0, resampler.process(input, 1).size)
    val rest = resampler.process(input.copyOfRange(1, input.size))
    val whole = StreamResampler(16_000, 24_000).process(input)
    assertEquals(whole.size, rest.size)
    assertTrue(whole.contentEquals(rest))
  }

  @Test
  fun `48 kHz down to 24 kHz keeps a tone and drops what is above the new limit`() {
    val kept = samples(StreamResampler(48_000, 24_000).process(bytes(tone(48_000, 1000, 4800))))
    assertTrue("length ${kept.size}", kept.size in 2370..2400)
    for (n in 60 until kept.size - 5) {
      val expected = 10_000 * sin(2 * PI * 1000 * n / 24_000)
      assertTrue("sample $n", abs(kept[n] - expected) < 50)
    }
    val aliased = samples(StreamResampler(48_000, 24_000).process(bytes(tone(48_000, 18_000, 4800))))
    assertTrue(rms(aliased, 60) < 0.01 * 10_000 / sqrt(2.0))
  }

  @Test
  fun `16 kHz up to 24 kHz keeps a tone`() {
    val out = samples(StreamResampler(16_000, 24_000).process(bytes(tone(16_000, 3000, 1600))))
    assertTrue("length ${out.size}", out.size in 2370..2400)
    for (n in 40 until out.size - 5) {
      val expected = 10_000 * sin(2 * PI * 3000 * n / 24_000)
      assertTrue("sample $n", abs(out[n] - expected) < 50)
    }
  }
}
