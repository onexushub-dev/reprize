import XCTest
@testable import ReplayCore

/// Seguir a Bola and Jogadores for tennis (Modo Foco lab, 2026-11-30): the Swift port gives the lab's results on the
/// same inputs. Fixture: docs/focus-refs/tools/lab/ball_parity_tenis.py — for two of Victor's class clips and two
/// broadcast-style clips (one with balls on the courts beside the main one), the v6 detector's candidates on the frames
/// alone and with the far band searched again at 1.5x, the person boxes, and the lab's near player, far band, court
/// centre, weakened candidates, path (motion model + gaps filled), trusted points and the two cameras' centre x.
final class BallParityTennisTests: XCTestCase {
  private struct Fixture: Decodable { let cases: [Case] }
  private struct Case: Decodable {
    let clip: String
    let detSize: [Double]
    let step: Int
    let n: Int
    let band: [Double]
    let people: [[[Double]]]
    let near: [[Double]?]
    let ball: Grid
    let players: Grid
  }
  private struct Grid: Decodable {
    let frames: [[[Double]]?]
    let courtX: Double
    let gated: [[Double]?]
    let track: [[Double]?]
    let trusted: [[Double]?]
    let x: [Double]
  }

  private func load() throws -> [Case] {
    let url = try XCTUnwrap(Bundle.module.url(forResource: "ball-parity-tn", withExtension: "json",
                                              subdirectory: "Fixtures"))
    return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url)).cases
  }

  private func grid(_ g: Grid) -> [[BallCandidate]?] {
    g.frames.map { f in
      f.map { $0.map { BallCandidate(cx: $0[0], cy: $0[1], width: $0[2], height: $0[3], score: $0[4]) } }
    }
  }

  private func xy(_ v: [[Double]?]) -> [BallXY?] { v.map { $0.map { BallXY(x: $0[0], y: $0[1]) } } }

  private func firstPath(_ g: [[BallCandidate]?], _ c: Case) -> [BallXY?] {
    var p = BallSport.tenis.path
    p.dp = 1
    p.fill = false
    let W = c.detSize[0], H = c.detSize[1]
    let path = BallPath.track(frames: g, width: W, height: H, step: c.step, params: p)
    return BallTrust.trusted(path, width: W, height: H)
  }

  private func assertPoints(_ got: [BallXY?], _ want: [[Double]?], _ what: String) {
    XCTAssertEqual(got.count, want.count, what)
    var bad = 0
    for (i, (g, e)) in zip(got, want).enumerated() {
      if (g == nil) != (e == nil) {
        bad += 1
        if bad < 5 { XCTFail("\(what) frame \(i): \(String(describing: g)) vs \(String(describing: e))") }
        continue
      }
      guard let g = g, let e = e else { continue }
      XCTAssertEqual(g.x, e[0], accuracy: 1e-5, "\(what) frame \(i)")
      XCTAssertEqual(g.y, e[1], accuracy: 1e-5, "\(what) frame \(i)")
    }
    XCTAssertEqual(bad, 0, "\(what): frames with / without the ball differ")
  }

  func testProfile() {
    let s = BallSport.tenis
    XCTAssertEqual(BallSport.of("tenis"), s)
    XCTAssertEqual(s.modelId, "ball_tiny_tenis6")
    XCTAssertEqual(s.path.dp, 2)
    XCTAssertTrue(s.path.fill)
    XCTAssertEqual(s.camera, .beachTennis)
    XCTAssertNotNil(s.tennis)
  }

  func testNearPlayer() throws {
    for c in try load() {
      let got = BallTennis.nearPlayer(c.people)
      XCTAssertEqual(got.count, c.near.count, c.clip)
      for (i, (g, e)) in zip(got, c.near).enumerated() {
        XCTAssertEqual(g == nil, e == nil, "\(c.clip) near frame \(i)")
        guard let g = g, let e = e else { continue }
        for j in 0..<4 { XCTAssertEqual(g[j], e[j], accuracy: 1e-5, "\(c.clip) near frame \(i) [\(j)]") }
      }
    }
  }

  func testFarBand() throws {
    for c in try load() {
      let g = grid(c.players)
      let b = BallTennis.band(trusted: firstPath(g, c), grid: g, width: c.detSize[0])
      XCTAssertEqual(b.y0, c.band[0], accuracy: 1e-5, c.clip)
      XCTAssertEqual(b.y1, c.band[1], accuracy: 1e-5, c.clip)
    }
  }

  func testCourtGate() throws {
    for c in try load() {
      for (name, gg) in [("ball", c.ball), ("players", c.players)] {
        let g = grid(gg)
        let xc = BallTennis.courtX(firstPath(g, c))
        XCTAssertEqual(xc, gg.courtX, accuracy: 1e-5, "\(c.clip) \(name)")
        let gated = BallTennis.gate(g, courtX: xc, near: c.near)
        for (i, (f, e)) in zip(gated, gg.gated).enumerated() {
          XCTAssertEqual(f?.map { $0.score }, e, "\(c.clip) \(name) gate frame \(i)")
        }
      }
    }
  }

  func testPath() throws {
    for c in try load() {
      for (name, gg) in [("ball", c.ball), ("players", c.players)] {
        let r = BallTennis.path(grid: grid(gg), width: c.detSize[0], height: c.detSize[1], step: c.step,
                                params: BallSport.tenis.path, near: c.near, tennis: BallTennisParams())
        assertPoints(r.path.map { $0.map { BallXY(x: $0.cx, y: $0.cy) } }, gg.track, "\(c.clip) \(name) path")
        assertPoints(r.trusted, gg.trusted, "\(c.clip) \(name) trusted")
      }
    }
  }

  func testCameras() throws {
    for c in try load() {
      for (name, gg, keep) in [("ball", c.ball, false), ("players", c.players, true)] {
        let W = c.detSize[0], H = c.detSize[1]
        let rects = BallTennis.rects(trusted: xy(gg.trusted), near: c.near, width: W, height: H,
                                     camera: BallSport.tenis.camera, keep: keep, tennis: BallTennisParams())
        XCTAssertEqual(rects.count, gg.x.count, "\(c.clip) \(name)")
        var worst = 0.0
        for (r, e) in zip(rects, gg.x) { worst = max(worst, abs(r[0] + r[2] / 2 - e)) }
        XCTAssertLessThan(worst, 1e-4, "\(c.clip) \(name) camera max diff \(worst)")
      }
    }
  }

  func testZoomRegions() {
    // 1920 × 1080, band 0.2 of the height at 1.5x: 2880 × 324 px, one row of 9 tiles of 416 (277 frame px each)
    let r = BallTennis.zoomRegions(width: 1920, height: 1080, band: (0.1, 0.3), zoom: 1.5, side: 416)
    XCTAssertEqual(r.count, 9)
    XCTAssertEqual(r.first, BallDetect.Region(x0: 0, y0: 108, scale: 1.5))
    XCTAssertEqual(r.last?.x0, Int((Double(2880 - 416) / 1.5).rounded()))
    XCTAssertTrue(BallTennis.zoomRegions(width: 1920, height: 1080, band: (0.3, 0.3), zoom: 1.5, side: 416).isEmpty)
  }

  func testMergedKeepsOneOfTwoOverlappingBoxes() {
    let a = BallCandidate(cx: 0.5, cy: 0.2, width: 0.005, height: 0.009, score: 0.3)
    let b = BallCandidate(cx: 0.5001, cy: 0.2, width: 0.005, height: 0.009, score: 0.6)
    let m = BallTennis.merged([a], zoomed: [b], width: 1920, height: 1080)
    XCTAssertEqual(m.count, 1)
    XCTAssertEqual(m[0].score, 0.6, accuracy: 1e-9)
    XCTAssertEqual(BallTennis.merged([a], zoomed: [], width: 1920, height: 1080), [a])
  }

  func testFramingFileHasBothCameras() throws {
    let c = try XCTUnwrap(try load().first)
    let r = BallFraming.compute(grid: grid(c.ball), width: c.detSize[0], height: c.detSize[1], today: [], native: [],
                                sport: .tenis, people: c.people, playersGrid: grid(c.players))
    XCTAssertEqual(r.rects.count, c.n)
    XCTAssertEqual(r.players?.count, c.n)
    let f = BallFraming.framingJSON(r, startMs: 0, width: c.detSize[0], height: c.detSize[1],
                                    rules: BallSport.tenis.rules)
    XCTAssertNotNil(f["players"])
    XCTAssertNil(f["verdict"])
  }
}
