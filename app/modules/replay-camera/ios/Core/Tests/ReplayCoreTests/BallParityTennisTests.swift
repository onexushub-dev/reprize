import XCTest
@testable import ReplayCore

/// Seguir a Bola and Jogadores for tennis (Modo Foco lab, 2026-11-30): the Swift port gives the lab's results on the
/// same inputs. Fixture: docs/modelos/_lab/tools/lab/ball_parity_tenis.py — for two of Victor's class clips and two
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
    /// 2026-12-01: the last row of play (`calm_end.py`), nil = none
    let playEnd: Int?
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
        let end = BallCamera.playEnd(ball: xy(gg.trusted), grid: grid(gg), width: W, height: H, step: c.step,
                                     params: BallSport.tenis.camera)
        XCTAssertEqual(end, gg.playEnd, "\(c.clip) \(name) play end")
        let rects = BallTennis.rects(trusted: xy(gg.trusted), near: c.near, width: W, height: H,
                                     camera: BallSport.tenis.camera, keep: keep, tennis: BallTennisParams(),
                                     playEnd: end)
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

/// The end of the clip (2026-12-01, every sport, `calm_end.py`): after the last row of play the camera holds, then
/// glides toward the centre.
final class BallCalmEndTests: XCTestCase {
  private func ball(_ x: Double, _ y: Double) -> BallCandidate { BallCandidate(cx: x, cy: y, width: 0.005, height: 0.009, score: 0.8) }

  func testThePlayEndsAtTheLastBallSeenMoving() {
    // 40 rows at 5 fps: a ball moving to row 20, not seen at 22, then a ball held still (rows 24-30), nothing after
    var grid = [[BallCandidate]?](repeating: nil, count: 40)
    var tr = [BallXY?](repeating: nil, count: 40)
    for k in stride(from: 0, to: 40, by: 2) {
      grid[k] = []
      if k <= 20 { grid[k] = [ball(0.2 + 0.02 * Double(k), 0.5)]; tr[k] = BallXY(x: 0.2 + 0.02 * Double(k), y: 0.5) }
      else if k >= 24 && k <= 30 { grid[k] = [ball(0.7, 0.3)]; tr[k] = BallXY(x: 0.7, y: 0.3) }
    }
    let P = BallCameraParams()
    XCTAssertEqual(BallCamera.playEnd(ball: tr, grid: grid, width: 1920, height: 1080, step: 2, params: P), 20)
    // a bridged point (not one of the picture's candidates) is not seen
    tr[22] = BallXY(x: 0.65, y: 0.32)
    XCTAssertEqual(BallCamera.playEnd(ball: tr, grid: grid, width: 1920, height: 1080, step: 2, params: P), 20)
    // the play up to the end: nothing to calm
    XCTAssertNil(BallCamera.playEnd(ball: Array(tr[0..<25]), grid: Array(grid[0..<25]), width: 1920, height: 1080,
                                    step: 2, params: P))
  }

  func testAfterThePlayTheCameraHoldsThenGlidesToTheCentre() {
    let n = 80
    var tr = [BallXY?](repeating: nil, count: n)
    for k in 0...20 { tr[k] = BallXY(x: 0.2, y: 0.5) }
    for k in 30..<n { tr[k] = BallXY(x: 0.85, y: 0.3) } // a ball held far away after the point
    let today = [[Double]](repeating: [0.35, 0, 0.3164, 1], count: n)
    let calm = BallCamera.rects(ball: tr, today: today, width: 1920, height: 1080, zoom: 1,
                                params: .beachTennis, playEnd: 20)
    let free = BallCamera.rects(ball: tr, today: today, width: 1920, height: 1080, zoom: 1, params: .beachTennis)
    let cx = { (r: [[Double]]) in r.map { $0[0] + $0[2] / 2 } }
    // without the rule the camera goes to the held ball; with it, it ends between the last play and the centre
    XCTAssertGreaterThan(cx(free).last!, 0.75)
    XCTAssertEqual(cx(calm).last!, 0.2 + 0.5 * 0.3, accuracy: 0.02)
    var travel = 0.0
    for k in 21..<n { travel += abs(cx(calm)[k] - cx(calm)[k - 1]) }
    XCTAssertLessThan(travel, 0.2)
  }

  func testTheCalmStartsAtMostTwoSecondsBeforeTheEnd() {
    // 80 rows: the ball seen moving up to row 20, then nothing; the calm may start only at row 59 (2 s before the end)
    var grid = [[BallCandidate]?](repeating: nil, count: 80)
    var tr = [BallXY?](repeating: nil, count: 80)
    for k in stride(from: 0, through: 20, by: 2) {
      grid[k] = [ball(0.2 + 0.02 * Double(k), 0.5)]
      tr[k] = BallXY(x: 0.2 + 0.02 * Double(k), y: 0.5)
    }
    XCTAssertEqual(BallCamera.playEnd(ball: tr, grid: grid, width: 1920, height: 1080, step: 2,
                                      params: BallCameraParams()), 59)
  }

  func testAnEndWithoutAJoltIsLeftAsItIs() {
    // the camera already still after the play (the last ball held where it was): no jolt, the path is not changed
    let n = 80
    var tr = [BallXY?](repeating: nil, count: n)
    for k in 0...20 { tr[k] = BallXY(x: 0.2, y: 0.5) }
    let today = [[Double]](repeating: [0.35, 0, 0.3164, 1], count: n)
    let calm = BallCamera.rects(ball: tr, today: today, width: 1920, height: 1080, zoom: 1,
                                params: .beachTennis, playEnd: 20)
    let free = BallCamera.rects(ball: tr, today: today, width: 1920, height: 1080, zoom: 1, params: .beachTennis)
    XCTAssertEqual(calm, free)
  }
}
