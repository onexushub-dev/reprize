package expo.modules.replaycamera.core

import kotlin.math.roundToInt

/**
 * The microphone's mute while a game records (2026-12-02, MicGate.swift): muted, the recording gets silence in place
 * of the sound, so the audio track goes on unbroken and every cut, join and share works as before. The sound fades out
 * and back in over [rampSeconds] so a mute never clicks. Only the recording is muted: the voice command still hears
 * the microphone (it reads each chunk before the gate).
 *
 * One audio thread owns it; [muted] may be set from anywhere and is read per chunk.
 */
class MicGate(sampleRate: Int, rampSeconds: Double = 0.05) {
  enum class Pass { OPEN, SILENT, RAMP }

  @Volatile var muted = false
  /** The gain of the last frame given out, 1 (open) to 0 (silent). */
  var gain = 1f
    private set
  private val step = (1.0 / maxOf(1.0, sampleRate * rampSeconds)).toFloat()

  val pass: Pass
    get() = passFor(muted)

  private fun passFor(mute: Boolean): Pass =
    if (mute) { if (gain <= 0f) Pass.SILENT else Pass.RAMP } else { if (gain >= 1f) Pass.OPEN else Pass.RAMP }

  /** Silent at once, no fade: a recording that starts muted has no sound to fade out. */
  fun closeNow() { gain = 0f }

  /** Applies the gate in place to [count] 16-bit mono samples of [samples]. */
  fun apply(samples: ShortArray, count: Int = samples.size) {
    val mute = muted
    when (passFor(mute)) {
      Pass.OPEN -> return
      Pass.SILENT -> samples.fill(0, 0, count)
      Pass.RAMP -> {
        val target = if (mute) 0f else 1f
        for (i in 0 until count) {
          if (gain != target) gain = if (mute) maxOf(0f, gain - step) else minOf(1f, gain + step)
          samples[i] = if (gain == 0f) 0 else (samples[i] * gain).roundToInt().toShort()
        }
      }
    }
  }

  /** The same on little-endian 16-bit mono PCM: the first [bytes] bytes of [buf] from index 0, its position untouched. */
  fun apply(buf: java.nio.ByteBuffer, bytes: Int) {
    if (passFor(muted) == Pass.OPEN || bytes <= 0) return
    val shorts = buf.duplicate().order(java.nio.ByteOrder.LITTLE_ENDIAN).apply { position(0); limit(bytes) }.asShortBuffer()
    val samples = ShortArray(shorts.remaining())
    shorts.get(samples)
    apply(samples)
    shorts.rewind()
    shorts.put(samples)
  }
}
