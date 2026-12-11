import Foundation
import XCTest
@testable import ReplayCore

/// Basketball's package (2026-12-10, `BallChoice`) gives the lab's framing (`ball-parity-bb.json`: the lab's final
/// package on the Studio's verified detections with their colours).
final class BallChoiceTests: XCTestCase {
  func testComputeMatchesLabPackage() throws {
    struct Fixture: Decodable { let cases: [Case] }
    struct Case: Decodable {
      let clip: String; let videoSize: [Double]; let frames: [[[Double]]?]; let people: [[[Double]]]
      let todayPortrait: [[Double]]; let todayNative: [[Double]]; let expect: Expect
    }
    struct Expect: Decodable { let zoom: Double; let rects: [[Double]] }
    let url = try XCTUnwrap(Bundle.module.url(forResource: "ball-parity-bb", withExtension: "json", subdirectory: "Fixtures"))
    let cases = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url)).cases
    XCTAssertGreaterThanOrEqual(cases.count, 5)
    for c in cases {
      let grid = c.frames.map { f in
        f.map { $0.map { v -> BallCandidate in
          var b = BallCandidate(cx: v[0], cy: v[1], width: v[2], height: v[3], score: v[4])
          if v.count == 7 { b.ab = [v[5], v[6]] }
          return b
        } }
      }
      let r = BallFraming.compute(grid: grid, width: c.videoSize[0], height: c.videoSize[1], today: c.todayPortrait,
                                  native: c.todayNative, sport: .basketball, people: c.people)
      XCTAssertEqual(r.zoom.zoom, c.expect.zoom, accuracy: 1e-9, c.clip)
      XCTAssertEqual(r.rects.count, c.expect.rects.count, c.clip)
      let worst = zip(r.rects, c.expect.rects).map { g, e in (0..<4).map { abs(g[$0] - e[$0]) }.max()! }.max() ?? 1
      XCTAssertLessThan(worst, 1e-6, c.clip)
    }
  }

  func testColourMatchesOpenCV() {
    // cv2.cvtColor(BGR2LAB) on uint8 (a few pixels from the lab)
    let l = BallColor.lab8(200 / 255.0, 100 / 255.0, 50 / 255.0)
    XCTAssertEqual([l.L, l.a, l.b], [137, 164, 173], "orange")
    let g = BallColor.lab8(0.5, 0.5, 0.5)
    XCTAssertEqual(g.a, 128); XCTAssertEqual(g.b, 128)
  }

  func testLeadAndColourRule() {
    let p = BallChoiceParams.basketball
    let f: [BallXY?] = [BallXY(x: 0, y: 0), BallXY(x: 0.1, y: 0), nil, BallXY(x: 0.5, y: 0.5), nil]
    let l = BallChoice.lead(f, params: p)
    XCTAssertEqual(l[0]!.x, 0.8 * 0 + 0.2 * 0.5, accuracy: 1e-12)  // 3 frames later
    XCTAssertEqual(l[1], f[1])  // nothing 3 frames later: as it was
    XCTAssertNil(l[2])
    let c = { (s: Double, a: Double) in var b = BallCandidate(cx: 0.5, cy: 0.5, width: 0.01, height: 0.01, score: s); b.ab = [a, 128]; return b }
    let grid: [[BallCandidate]?] = [[c(0.9, 160)], nil, [c(0.9, 162)], nil, [c(0.85, 158), c(0.5, 120), c(0.1, 100)]]
    let out = BallChoice.color(grid, params: p)
    XCTAssertEqual(out[4]![0].score, 0.85)
    XCTAssertEqual(out[4]![1].score, 0.5 * 0.3, accuracy: 1e-12)  // far from the ball's colour
    XCTAssertEqual(out[4]![2].score, 0.1)  // under 0.2: the lab has no colour for it
  }
}
