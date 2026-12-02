import AVFoundation

/// The microphone mute (2026-12-02): hands the recording a silenced copy of each microphone buffer while muted, with a
/// short fade at each switch (`MicGate`). The capture buffer itself is never changed: the voice command reads it on
/// its own queue and keeps hearing "salvar" while the recording is muted.
final class MicMute {
  private let lock = NSLock()
  private var wanted = false
  /// Owned by the capture queue.
  private var gate: MicGate?
  private var gateRate: Double = 0

  /// From any thread.
  var muted: Bool {
    get { lock.lock(); defer { lock.unlock() }; return wanted }
    set { lock.lock(); wanted = newValue; lock.unlock() }
  }

  /// Call from the capture queue: the buffer to record, the same one when nothing is muted or fading.
  /// Audio it cannot read (not linear PCM) is dropped while muted rather than recorded.
  func process(_ buffer: CMSampleBuffer) -> CMSampleBuffer? {
    let mute = muted
    guard let format = CMSampleBufferGetFormatDescription(buffer),
          let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee
    else { return mute ? nil : buffer }
    if gate == nil || gateRate != asbd.mSampleRate {
      var fresh = MicGate(sampleRate: asbd.mSampleRate)
      fresh.muted = mute
      if mute, gate == nil { fresh.closeNow() } // muted from the start: no fade
      gate = fresh
      gateRate = asbd.mSampleRate
    }
    gate!.muted = mute
    if gate!.pass == .open { return buffer }

    let flags = asbd.mFormatFlags
    let isFloat = flags & kAudioFormatFlagIsFloat != 0
    let bits = asbd.mBitsPerChannel
    guard asbd.mFormatID == kAudioFormatLinearPCM, (isFloat && bits == 32) || (!isFloat && bits == 16),
          let source = CMSampleBufferGetDataBuffer(buffer)
    else { return mute ? nil : buffer }

    let length = CMBlockBufferGetDataLength(source)
    var bytes = [UInt8](repeating: 0, count: length)
    guard CMBlockBufferCopyDataBytes(source, atOffset: 0, dataLength: length, destination: &bytes) == noErr else {
      return mute ? nil : buffer
    }
    let channels = Int(max(1, asbd.mChannelsPerFrame))
    let interleaved = flags & kAudioFormatFlagIsNonInterleaved == 0
    bytes.withUnsafeMutableBytes { raw in
      if isFloat {
        gate!.apply(raw.bindMemory(to: Float.self), channels: channels, interleaved: interleaved)
      } else {
        gate!.apply(raw.bindMemory(to: Int16.self), channels: channels, interleaved: interleaved)
      }
    }

    var block: CMBlockBuffer?
    guard CMBlockBufferCreateWithMemoryBlock(
      allocator: kCFAllocatorDefault, memoryBlock: nil, blockLength: length, blockAllocator: kCFAllocatorDefault,
      customBlockSource: nil, offsetToData: 0, dataLength: length, flags: kCMBlockBufferAssureMemoryNowFlag,
      blockBufferOut: &block) == noErr, let block,
      bytes.withUnsafeBytes({ CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: length) }) == noErr
    else { return mute ? nil : buffer }

    var copy: CMSampleBuffer?
    guard CMAudioSampleBufferCreateReadyWithPacketDescriptions(
      allocator: kCFAllocatorDefault, dataBuffer: block, formatDescription: format,
      sampleCount: CMSampleBufferGetNumSamples(buffer),
      presentationTimeStamp: CMSampleBufferGetPresentationTimeStamp(buffer),
      packetDescriptions: nil, sampleBufferOut: &copy) == noErr
    else { return mute ? nil : buffer }
    return copy
  }
}
