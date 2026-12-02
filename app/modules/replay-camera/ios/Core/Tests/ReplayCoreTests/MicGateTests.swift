import XCTest
@testable import ReplayCore

final class MicGateTests: XCTestCase {
  private func run(_ gate: inout MicGate, _ samples: [Int16]) -> [Int16] {
    var copy = samples
    copy.withUnsafeMutableBufferPointer { gate.apply($0) }
    return copy
  }

  func test_openGateLeavesSoundAsItIs() {
    var gate = MicGate(sampleRate: 1000, rampSeconds: 0.01)
    XCTAssertEqual(gate.pass, .open)
    XCTAssertEqual(run(&gate, [100, -200, 300]), [100, -200, 300])
  }

  func test_muteFadesOutThenStaysSilent() {
    var gate = MicGate(sampleRate: 1000, rampSeconds: 0.004) // 4 frames
    gate.muted = true
    XCTAssertEqual(gate.pass, .ramp)
    XCTAssertEqual(run(&gate, [1000, 1000, 1000, 1000, 1000, 1000]), [750, 500, 250, 0, 0, 0])
    XCTAssertEqual(gate.pass, .silent)
    XCTAssertEqual(run(&gate, [1234, -1234]), [0, 0])
  }

  func test_unmuteFadesBackIn() {
    var gate = MicGate(sampleRate: 1000, rampSeconds: 0.004)
    gate.muted = true
    _ = run(&gate, Array(repeating: 1000, count: 10))
    gate.muted = false
    XCTAssertEqual(run(&gate, [1000, 1000, 1000, 1000, 1000]), [250, 500, 750, 1000, 1000])
    XCTAssertEqual(gate.pass, .open)
  }

  func test_fadeCarriesAcrossBuffers() {
    var gate = MicGate(sampleRate: 1000, rampSeconds: 0.004)
    gate.muted = true
    XCTAssertEqual(run(&gate, [1000, 1000]), [750, 500])
    XCTAssertEqual(run(&gate, [1000, 1000, 1000]), [250, 0, 0])
  }

  func test_unmuteMidFadeTurnsBackFromWhereItIs() {
    var gate = MicGate(sampleRate: 1000, rampSeconds: 0.004)
    gate.muted = true
    _ = run(&gate, [1000, 1000]) // gain 0.5
    gate.muted = false
    XCTAssertEqual(run(&gate, [1000, 1000, 1000]), [750, 1000, 1000])
  }

  func test_closeNowSkipsTheFade() {
    var gate = MicGate(sampleRate: 1000, rampSeconds: 0.004)
    gate.muted = true
    gate.closeNow()
    XCTAssertEqual(gate.pass, .silent)
    XCTAssertEqual(run(&gate, [1000, 1000]), [0, 0])
  }

  func test_interleavedStereoSharesOneGainPerFrame() {
    var gate = MicGate(sampleRate: 1000, rampSeconds: 0.004)
    gate.muted = true
    var samples: [Float] = [1, 1, 1, 1]
    samples.withUnsafeMutableBufferPointer { gate.apply($0, channels: 2) }
    XCTAssertEqual(samples, [0.75, 0.75, 0.5, 0.5])
  }

  func test_planarStereoSharesOneGainPerFrame() {
    var gate = MicGate(sampleRate: 1000, rampSeconds: 0.004)
    gate.muted = true
    var samples: [Float] = [1, 1, 1, 1]
    samples.withUnsafeMutableBufferPointer { gate.apply($0, channels: 2, interleaved: false) }
    XCTAssertEqual(samples, [0.75, 0.5, 0.75, 0.5])
  }
}
