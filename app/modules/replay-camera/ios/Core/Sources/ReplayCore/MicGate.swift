/// The microphone's mute while a game records (2026-12-02): muted, the recording gets silence in place of the sound,
/// so the audio track goes on unbroken and every cut, join and share works as before. The sound fades out and back in
/// over `rampSeconds` so a mute never clicks. Only the recording is muted: the voice command still hears the microphone.
///
/// Not thread-safe: one audio thread owns it; the wanted state comes from anywhere through `muted`, read per buffer.
public struct MicGate {
  /// What a buffer needs, decided before any sample is touched.
  public enum Pass: Equatable {
    /// Unmuted and fully open: the buffer goes as it is.
    case open
    /// Muted and fully closed: every sample becomes zero.
    case silent
    /// Fading: each frame gets its own gain (`gains(frames:)`).
    case ramp
  }

  public var muted = false
  /// The gain of the last frame given out, 1 (open) to 0 (silent).
  public private(set) var gain: Float = 1
  private let step: Float

  public init(sampleRate: Double, rampSeconds: Double = 0.05) {
    step = Float(1 / max(1, sampleRate * rampSeconds))
  }

  public var pass: Pass {
    if muted { return gain <= 0 ? .silent : .ramp }
    return gain >= 1 ? .open : .ramp
  }

  /// Silent at once, no fade: a recording that starts muted has no sound to fade out.
  public mutating func closeNow() { gain = 0 }

  /// The gain of each of the next `frames` frames, advancing the fade.
  public mutating func gains(frames: Int) -> [Float] {
    let target: Float = muted ? 0 : 1
    var out = [Float](repeating: target, count: max(0, frames))
    for i in 0..<out.count {
      if gain == target { break }
      gain = muted ? max(0, gain - step) : min(1, gain + step)
      out[i] = gain
    }
    return out
  }

  /// Applies the gate to 16-bit PCM in place. `interleaved` with `channels` > 1: frame i is samples i*c..<(i+1)*c;
  /// planar: each channel's plane holds `count / channels` frames in a row.
  public mutating func apply(_ samples: UnsafeMutableBufferPointer<Int16>, channels: Int = 1, interleaved: Bool = true) {
    applyEach(count: samples.count, channels: channels, interleaved: interleaved) { i, g in
      samples[i] = g == 0 ? 0 : Int16((Float(samples[i]) * g).rounded())
    }
  }

  /// The same for 32-bit float PCM.
  public mutating func apply(_ samples: UnsafeMutableBufferPointer<Float>, channels: Int = 1, interleaved: Bool = true) {
    applyEach(count: samples.count, channels: channels, interleaved: interleaved) { i, g in samples[i] *= g }
  }

  private mutating func applyEach(count: Int, channels: Int, interleaved: Bool, _ set: (Int, Float) -> Void) {
    let c = max(1, channels)
    let frames = count / c
    switch pass {
    case .open: return
    case .silent: for i in 0..<count { set(i, 0) }
    case .ramp:
      let g = gains(frames: frames)
      for i in 0..<count {
        let frame = interleaved ? i / c : i % max(1, frames)
        set(i, frame < g.count ? g[frame] : g.last ?? gain)
      }
    }
  }
}
