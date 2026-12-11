import XCTest
@testable import ReplayCore

/// Seguir a Bola for beach tennis (Modo Foco lab, tests 46–49): the Swift port gives the lab's results on the same
/// inputs. Fixtures: docs/modelos/_lab/tools/lab/ball_parity.py --out-bt — the beach tennis detector's candidates, the
/// video screens found, today's framing, the players' height and today's person boxes for seven clips (Victor's two
/// arenas, a vertical web clip, a tournament stream with an LED screen, a clip recorded at 0.5x, two clips where the
/// next court's ball joins the rally, one where the rally's ball leaves the picture and the next court's volleyball is
/// found), with the lab's path, trusted points, runs of 1 s, the points inside the rally's court (by the ball), the
/// points the camera follows (also inside the main players' court), its aim (toward the hitter, the near pair kept
/// whole where the ball allows), zoom, 9:16 rects and verdict. 2026-11-12: two field clips by an avenue where car
/// lights behind the fence slide across the picture (the path's flat filter). Basketball's fixtures and tests are apart and
/// unchanged (BallParityTests).
final class BallParityBeachTennisTests: XCTestCase {
  private struct Fixture: Decodable { let cases: [Case] }
  private struct Case: Decodable {
    let clip: String
    let sport: String
    let detSize: [Double]
    let step: Int
    let labelSize: [Double]
    let videoSize: [Double]
    let frames: [[[Double]]?]
    let screens: [[Double]]
    let playersHeight: Double?
    let people: [[[Double]]]
    let todayPortrait: [[Double]]
    let todayNative: [[Double]]
    let expect: Expect
  }
  private struct Expect: Decodable {
    let track: [[Double]?]
    let trusted: [[Double]?]
    let runs: [[Double]?]
    let ballCourt: [[Double]?]
    let playersCourt: [[Double]?]
    let followed: [[Double]?]
    let played: [[Double]?]
    let aim: [Double?]
    let zoom: Double
    let rects: [[Double]]
    let verdict: Verdict
    /// 2026-12-01: the last row of play (`calm_end.py`), nil = none
    let playEnd: Int?
    /// 2026-12-03: the dead-time segments [first, end) (`calm_end.dead_segments`)
    let dead: [[Int]]
  }
  private struct Verdict: Decodable {
    let reason: String?
    let players: Double?
    let share: Double
    let ballPx: Double
    let pan: Double
  }

  private func load() throws -> [Case] {
    let url = try XCTUnwrap(Bundle.module.url(forResource: "ball-parity-bt", withExtension: "json",
                                              subdirectory: "Fixtures"))
    return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url)).cases
  }

  private func sport(_ c: Case) throws -> BallSport { try XCTUnwrap(BallSport.of(c.sport), c.sport) }

  private func path(_ c: Case) throws -> [BallPoint?] {
    let frames = c.frames.map { f in
      f.map { $0.map { BallCandidate(cx: $0[0], cy: $0[1], width: $0[2], height: $0[3], score: $0[4]) } }
    }
    let s = try sport(c)
    return BallPath.track(frames: frames, width: c.detSize[0], height: c.detSize[1], step: c.step, params: s.path,
                          screens: s.screens ? c.screens : [], people: c.people)
  }

  private func xy(_ v: [[Double]?]) -> [BallXY?] { v.map { $0.map { BallXY(x: $0[0], y: $0[1]) } } }

  private func assertPoints(_ got: [BallXY?], _ want: [[Double]?], _ what: String) {
    XCTAssertEqual(got.count, want.count, what)
    for (i, (g, e)) in zip(got, want).enumerated() {
      XCTAssertEqual(g == nil, e == nil, "\(what) frame \(i)")
      guard let g = g, let e = e else { continue }
      XCTAssertEqual(g.x, e[0], accuracy: 1e-6, "\(what) frame \(i)")
      XCTAssertEqual(g.y, e[1], accuracy: 1e-6, "\(what) frame \(i)")
    }
  }

  func testProfiles() {
    XCTAssertEqual(BallSport.of("basquete"), BallSport.basketball)
    XCTAssertEqual(BallSport.of("beachTennis"), BallSport.beachTennis)
    XCTAssertNil(BallSport.of("futevolei"))
    // the gym's basketball keeps the values it had before beach tennis
    XCTAssertEqual(BallSport.basketballGym.path, BallPathParams.basketball)
    XCTAssertEqual(BallSport.basketballGym.zoom, BallZoomParams())
    XCTAssertEqual(BallSport.basketballGym.modelId, "ball_tiny_gym")
    XCTAssertEqual(BallSport.basketballGym.minRun, 0)
    XCTAssertFalse(BallSport.basketballGym.screens)
    XCTAssertNil(BallSport.basketballGym.verdict)
    XCTAssertEqual(BallSport.basketballGym.camera, BallCameraParams.basketball)
    XCTAssertEqual(BallSport.basketballGym.camera.smoothA, 1)
    XCTAssertEqual(BallSport.basketballGym.camera.smoothB, 100)
    XCTAssertEqual(BallSport.basketballGym.rules, "ball-t50")
    XCTAssertEqual(BallSport.basketballGym.path.personRatio, 0.3)
    XCTAssertEqual(BallSport.beachTennis.path.personRatio, 0)
    XCTAssertNil(BallSport.basketballGym.follow)
    XCTAssertEqual(BallSport.beachTennis.camera.smoothA, 0.3)
    XCTAssertEqual(BallSport.beachTennis.camera.smoothB, 30)
    XCTAssertEqual(BallSport.beachTennis.rules, "ball-bt-t62")
    XCTAssertEqual(BallSport.beachTennis.runJump, 0.35)
    XCTAssertEqual(BallSport.basketballGym.runJump, 0)
    XCTAssertTrue(BallSport.beachTennis.camera.deadTime)
    XCTAssertFalse(BallSport.basketballGym.camera.deadTime)
    XCTAssertEqual(BallSport.beachTennis.path.flat, 8)
    XCTAssertEqual(BallSport.basketballGym.path.flat, 0)
    XCTAssertEqual(BallSport.beachTennis.path.headTop, 0.15)
    XCTAssertEqual(BallSport.basketballGym.path.headTop, 0)
    XCTAssertEqual(BallSport.beachTennis.follow,
                   BallFollowParams(mainShare: 0.6, courtMargin: 0.2, blend: 0.4, near: 0.25, ballCourtMargin: 0.25,
                                    keepPair: true, pairPad: 0, exitTop: 0.05, exitBack: 0.2, exitDx: 0.25,
                                    ownMinScore: 0.5, ownStep: 0.08, ownLost: 4, pairNear: 0.25, glide: 6,
                                    hitBox: 2, hitHorizon: 10, hitPad: 0.02, nearGap: 10,
                                    playSpeed: 0.007, playOnPerson: 0.6))
    XCTAssertEqual(BallSport.beachTennis.verdict?.playMin, 2.0)
    // basketball since 2026-12-10: the new detector and the lab's package (BallChoice), the gym's path underneath
    let bb = BallSport.basketball
    XCTAssertEqual(bb.modelId, "ball_tiny_bb-own4soup")
    XCTAssertEqual(bb.rules, "ball-bb-r1")
    XCTAssertEqual(bb.path, BallSport.basketballGym.path)
    XCTAssertEqual(bb.choice, BallChoiceParams.basketball)
    XCTAssertNil(BallSport.basketballGym.choice)
    XCTAssertNil(BallSport.beachTennis.choice)
    XCTAssertEqual(bb.camera.deadZone, 0.2)
    XCTAssertEqual(bb.camera.smoothA, 2)
    XCTAssertEqual(bb.camera.smoothB, 400)
    XCTAssertEqual(bb.zoom.fixedLandscape, 1.0)
    XCTAssertEqual(bb.zoom.maxUpscalePortrait, 0)
    let c = BallChoiceParams.basketball
    XCTAssertEqual([c.colorDist, c.colorSeconds, c.colorWeight, c.twoScore, c.twoFrac, c.twoWeight, c.firm, c.hold,
                    c.holdWeak, c.holdFixed, c.leadShare], [25, 3, 0.3, 0.6, 0.2, 0.3, 0.4, 0.7, 0.3, 0.7, 0.2])
    XCTAssertEqual(c.lead, 3)
  }

  func testPathMatchesLab() throws {
    for c in try load() {
      let got = try path(c)
      XCTAssertEqual(got.count, c.expect.track.count, c.clip)
      for (i, (g, e)) in zip(got, c.expect.track).enumerated() {
        XCTAssertEqual(g == nil, e == nil, "\(c.clip) frame \(i)")
        guard let g = g, let e = e else { continue }
        let v = [g.cx, g.cy, g.width, g.height, g.score]
        for j in 0..<5 { XCTAssertEqual(v[j], e[j], accuracy: 1e-6, "\(c.clip) frame \(i) [\(j)]") }
      }
    }
  }

  func testTrustedAndRunsMatchLab() throws {
    for c in try load() {
      let s = try sport(c)
      let pts = try path(c)
      let trusted = BallTrust.trusted(pts, width: c.labelSize[0], height: c.labelSize[1])
      assertPoints(trusted, c.expect.trusted, "\(c.clip) trusted")
      let runs = BallRuns.keep(xy(c.expect.trusted), minRun: s.minRun, gap: s.runGap, jump: s.runJump,
                               aspect: c.videoSize[0] / c.videoSize[1])
      assertPoints(runs, c.expect.runs, "\(c.clip) runs")
      // test 49: the rally's court by the ball, the court of the main players, the aim toward the hitter with the near
      // pair kept whole where the ball allows
      let f = try XCTUnwrap(s.follow)
      let ballCourt = BallRuns.courtLock(xy(c.expect.runs), margin: f.ballCourtMargin, gap: s.runGap)
      assertPoints(ballCourt, c.expect.ballCourt, "\(c.clip) ballCourt")
      let main = BallPlayers.main(c.people, share: f.mainShare)
      let playersCourt = BallPlayers.courtLock(xy(c.expect.ballCourt), main: main, margin: f.courtMargin)
      assertPoints(playersCourt, c.expect.playersCourt, "\(c.clip) playersCourt")
      let W = c.videoSize[0], H = c.videoSize[1]
      let grid = c.frames.map { fr in
        fr.map { $0.map { BallCandidate(cx: $0[0], cy: $0[1], width: $0[2], height: $0[3], score: $0[4]) } }
      }
      let cands = BallRuns.movingCandidates(grid, screens: s.screens ? c.screens : [], minScore: f.ownMinScore)
      let followed = BallRuns.keepExits(xy(c.expect.playersCourt), top: f.exitTop, back: f.exitBack, dx: f.exitDx,
                                        cands: cands, step: f.ownStep, lost: f.ownLost, aspect: H / W)
      assertPoints(followed, c.expect.followed, "\(c.clip) followed")
      // 2026-11-13: only the runs that look like play
      let played = BallPlayers.keepPlay(xy(c.expect.followed), rows: c.people, width: W, height: H,
                                        minSpeed: f.playSpeed, maxOnPerson: f.playOnPerson, gap: s.runGap)
      assertPoints(played, c.expect.played, "\(c.clip) played")
      var aim = BallPlayers.aim(xy(c.expect.played), main: main, width: W, height: H, blend: f.blend, near: f.near)
      aim = BallPlayers.keepPair(aim, tr: xy(c.expect.played), main: main,
                                 cropWidth: min(1.0, (9.0 / 16.0) * H / W) / c.expect.zoom, pad: f.pairPad,
                                 nearOnly: f.pairNear, width: W, height: H)
      aim = BallPlayers.glide(aim, tr: xy(c.expect.played), main: main, frames: f.glide, margin: f.courtMargin)
      // test 52: the player about to hit kept whole
      let boxes = BallPlayers.hitBoxes(xy(c.expect.played), main: main, width: W, height: H, near: f.near,
                                       horizon: f.hitHorizon)
      aim = BallPlayers.keepBox(aim, tr: xy(c.expect.played), boxes: boxes,
                                cropWidth: min(1.0, (9.0 / 16.0) * H / W) / c.expect.zoom, pad: f.hitPad,
                                ballFirst: f.hitBox < 2)
      aim = BallPlayers.nearFallback(aim, main: main, gap: f.nearGap,
                                     cropWidth: min(1.0, (9.0 / 16.0) * H / W) / c.expect.zoom)
      XCTAssertEqual(aim.count, c.expect.aim.count, c.clip)
      for (i, (g, e)) in zip(aim, c.expect.aim).enumerated() {
        XCTAssertEqual(g == nil, e == nil, "\(c.clip) aim frame \(i)")
        if let g = g, let e = e { XCTAssertEqual(g, e, accuracy: 1e-6, "\(c.clip) aim frame \(i)") }
      }
    }
  }

  /// The court locks and the top exit drop the next court's ball where the lab does (a-10: 10 points, f-01: 12,
  /// b-04: 10, bt-app-1110-f: 17; the stream: 8 after a ball out at the top), and nowhere else; our ball found among
  /// the candidates meanwhile (bt-app-1110-f: 2, the stream: 2). The counts are the fixture's own: b-04 and
  /// bt-app-1110-f changed when test 52's head rule regenerated it (12 → 10 and 1 → 0; 20 → 17 and 3 → 2), and this
  /// test was left behind (found failing on main, 2026-11-12).
  func testCourtLockDrops() throws {
    let want = ["bt-own-a-10": 10, "bt-own-f-01": 12, "bt-own-b-04": 10, "bt-app-1110-f": 17, "yt-bt-stream-1110": 8,
                "bt-campo-1112-b": 1]
    let found = ["bt-app-1110-f": 2, "yt-bt-stream-1110": 2]
    for c in try load() {
      let dropped = zip(c.expect.runs, c.expect.followed).filter { $0.0 != nil && $0.1 == nil }.count
      XCTAssertEqual(dropped, want[c.clip] ?? 0, c.clip)
      let own = zip(c.expect.playersCourt, c.expect.followed).filter { $0.0 == nil && $0.1 != nil }.count
      XCTAssertEqual(own, found[c.clip] ?? 0, c.clip)
    }
  }

  func testGlide() {
    // the ball moving right 0.02 per frame, then lost: the target goes on for 3 frames, then holds (nil)
    let tr: [BallXY?] = [BallXY(x: 0.40, y: 0.5), BallXY(x: 0.42, y: 0.5), nil, nil, nil, nil, nil]
    let xs: [Double?] = tr.map { $0.map { $0.x } }
    let g = BallPlayers.glide(xs, tr: tr, main: [], frames: 3, margin: 0.2)
    XCTAssertEqual(g[2]!, 0.44, accuracy: 1e-12)
    XCTAssertEqual(g[4]!, 0.48, accuracy: 1e-12)
    XCTAssertNil(g[5])
    XCTAssertEqual(BallPlayers.glide(xs, tr: tr, main: [], frames: 0, margin: 0.2), xs)
  }

  /// 2026-12-03 (clip 11): lost coming into a player's box, the ball is about to be hit: the target does not go on.
  /// Lost going out of it (just hit), it does.
  func testGlideNotIntoHitter() {
    let box = [0.35, 0.40, 0.10, 0.30]  // centre (0.40, 0.55)
    let main: [[[Double]]] = Array(repeating: [box], count: 5)
    let coming: [BallXY?] = [BallXY(x: 0.50, y: 0.50), BallXY(x: 0.42, y: 0.54), nil, nil, nil]
    let g = BallPlayers.glide(coming.map { $0.map { $0.x } }, tr: coming, main: main, frames: 3, margin: 0.2)
    XCTAssertNil(g[2])
    XCTAssertNil(g[3])
    let going: [BallXY?] = [BallXY(x: 0.41, y: 0.55), BallXY(x: 0.44, y: 0.52), nil, nil, nil]
    let h = BallPlayers.glide(going.map { $0.map { $0.x } }, tr: going, main: main, frames: 3, margin: 0.2)
    XCTAssertEqual(h[2]!, 0.47, accuracy: 1e-12)
  }

  func testMovingCandidates() {
    let lamp = BallCandidate(cx: 0.68, cy: 0.40, width: 0.01, height: 0.01, score: 0.75)
    let ball = { (x: Double) in BallCandidate(cx: x, cy: 0.2, width: 0.01, height: 0.01, score: 0.7) }
    let weak = BallCandidate(cx: 0.3, cy: 0.3, width: 0.01, height: 0.01, score: 0.3)
    let grid: [[BallCandidate]?] = [[lamp, ball(0.40)], nil, [lamp, ball(0.45), weak], nil, [lamp, ball(0.50)]]
    let m = BallRuns.movingCandidates(grid, screens: [], minScore: 0.5)
    XCTAssertEqual(m[2], [BallXY(x: 0.45, y: 0.2)]) // the lamp is still, the weak one under the score
    XCTAssertTrue(m[1].isEmpty)
    XCTAssertTrue(BallRuns.movingCandidates(grid, screens: [[0.3, 0.1, 0.6, 0.3]], minScore: 0.5)[2].isEmpty)
  }

  func testHitterAndAim() {
    let ball = BallXY(x: 0.5, y: 0.5)
    let near = [0.52, 0.3, 0.06, 0.25] // centre 0.55, 0.425
    let far = [0.9, 0.1, 0.03, 0.1]
    XCTAssertEqual(BallPlayers.hitter(ball, boxes: [far, near], width: 1920, height: 1080, near: 0.25), near)
    XCTAssertNil(BallPlayers.hitter(ball, boxes: [far], width: 1920, height: 1080, near: 0.25))
    let aim = BallPlayers.aim([ball, nil], main: [[near], [near]], width: 1920, height: 1080, blend: 0.4, near: 0.25)
    XCTAssertEqual(aim[0]!, 0.6 * 0.5 + 0.4 * 0.55, accuracy: 1e-12)
    XCTAssertNil(aim[1])
    XCTAssertEqual(BallPlayers.percentile([1, 2, 3, 4], 80), 3.4, accuracy: 1e-12)
    // the pair 0.40..0.60 fits a 0.3 crop with the ball at 0.45 (centres 0.45..0.55): a target of 0.30 moves to 0.45
    let pair = [[0.40, 0.3, 0.05, 0.3], [0.55, 0.3, 0.05, 0.3]]
    let kept = BallPlayers.keepPair([0.30, 0.30], tr: [BallXY(x: 0.45, y: 0.5), BallXY(x: 0.20, y: 0.5)],
                                    main: [pair, pair], cropWidth: 0.3, pad: 0)
    XCTAssertEqual(kept[0]!, 0.45, accuracy: 1e-12)
    XCTAssertEqual(kept[1]!, 0.30, accuracy: 1e-12) // the ball at 0.20 cannot share a crop with the pair
  }

  func testTopExit() {
    // rising out at the top at x 0.5, a ball mid-frame elsewhere (dropped), then ours back at the top (kept)
    var tr = [BallXY?](repeating: nil, count: 12)
    tr[0] = BallXY(x: 0.5, y: 0.30); tr[1] = BallXY(x: 0.5, y: 0.20); tr[2] = BallXY(x: 0.5, y: 0.10)
    tr[4] = BallXY(x: 0.2, y: 0.40); tr[5] = BallXY(x: 0.2, y: 0.38)
    tr[8] = BallXY(x: 0.45, y: 0.05); tr[9] = BallXY(x: 0.44, y: 0.12)
    let out = BallRuns.keepExits(tr, top: 0.05, back: 0.2, dx: 0.25)
    XCTAssertNotNil(out[2])
    XCTAssertNil(out[4]); XCTAssertNil(out[5])
    XCTAssertNotNil(out[8]); XCTAssertNotNil(out[9])
    // a ball that tops out inside the picture is untouched
    let apex: [BallXY?] = [BallXY(x: 0.5, y: 0.3), BallXY(x: 0.5, y: 0.25), BallXY(x: 0.5, y: 0.23), BallXY(x: 0.5, y: 0.3)]
    XCTAssertEqual(BallRuns.keepExits(apex, top: 0.05, back: 0.2, dx: 0.25), apex)
    XCTAssertEqual(BallRuns.keepExits(tr, top: 0, back: 0.2, dx: 0.25), tr)
  }

  /// 2026-12-03 (IMG_3187): a piece shorter than minRun between two big jumps (another court's ball) is dropped; a
  /// big jump without a way back, or a long piece, is kept.
  func testDetourDropped() {
    var tr = [BallXY?](repeating: nil, count: 40)
    for k in 0..<20 { tr[k] = BallXY(x: 0.40 + 0.01 * Double(k % 5), y: 0.5) } // the rally
    for k in 22..<28 { tr[k] = BallXY(x: 0.85, y: 0.25) } // the next court's ball, 6 frames
    for k in 30..<40 { tr[k] = BallXY(x: 0.45, y: 0.45) } // back to the rally
    let out = BallRuns.keep(tr, minRun: 10, gap: 4, jump: 0.35, aspect: 16.0 / 9.0)
    XCTAssertEqual(out[0..<20].filter { $0 != nil }.count, 20)
    XCTAssertTrue(out[22..<28].allSatisfy { $0 == nil })
    XCTAssertEqual(out[30..<40].filter { $0 != nil }.count, 10)
    // without the jump rule the three pieces are one run (gaps of 2) and all of it is kept
    XCTAssertEqual(BallRuns.keep(tr, minRun: 10, gap: 4), tr)
    // a long piece between the jumps is kept
    var long = [BallXY?](repeating: nil, count: 40)
    for k in 0..<20 { long[k] = BallXY(x: 0.45, y: 0.5) }
    for k in 22..<34 { long[k] = BallXY(x: 0.85, y: 0.25) } // 12 frames
    for k in 36..<40 { long[k] = BallXY(x: 0.45, y: 0.45) }
    XCTAssertEqual(BallRuns.dropDetours(long, minRun: 10, gap: 4, jump: 0.35, aspect: 16.0 / 9.0), long)
  }

  /// 2026-12-03 (IMG_3187): 2 s after the last ball in play the camera glides to the centre and stays until 0.5 s before
  /// the next; a short stretch at the picture's side edge (a ball tossed at the fence) does not end the dead time.
  func testDeadTime() {
    let n = 120
    var ball = [BallXY?](repeating: nil, count: n)
    var grid = [[BallCandidate]?](repeating: nil, count: n)
    func put(_ k: Int, _ x: Double, _ y: Double) {
      ball[k] = BallXY(x: x, y: y)
      grid[k] = [BallCandidate(cx: x, cy: y, width: 0.01, height: 0.01, score: 0.8)]
    }
    for k in stride(from: 0, through: 30, by: 2) { put(k, 0.70, 0.2 + 0.02 * Double(k)) } // play to row 30
    for k in stride(from: 60, through: 70, by: 2) { put(k, 0.95, 0.2 + 0.02 * Double(k - 60)) } // a toss at the edge
    var P = BallCameraParams.beachTennis
    var dead = BallCamera.deadSegments(ball: ball, grid: grid, width: 1920, height: 1080, step: 2, params: P)
    XCTAssertEqual(dead, [[50, n]])
    // the same toss in the middle of the picture is play: the dead time stops before it and starts again after it
    for k in stride(from: 60, through: 70, by: 2) { put(k, 0.50, 0.2 + 0.02 * Double(k - 60)) }
    dead = BallCamera.deadSegments(ball: ball, grid: grid, width: 1920, height: 1080, step: 2, params: P)
    XCTAssertEqual(dead, [[50, 57], [90, n]])
    // the camera: at the centre by the end of the glide
    let today = [[Double]](repeating: [0.34, 0, 0.3164, 1], count: n)
    let rects = BallCamera.rects(ball: ball, today: today, width: 1920, height: 1080, zoom: 1, params: P, dead: [[50, n]])
    XCTAssertEqual(rects[n - 1][0] + rects[n - 1][2] / 2, 0.5, accuracy: 0.01)
    XCTAssertGreaterThan(rects[40][0] + rects[40][2] / 2, 0.6)
    // off (other sports): none
    P.deadTime = false
    XCTAssertEqual(BallCamera.deadSegments(ball: ball, grid: grid, width: 1920, height: 1080, step: 2, params: P), [])
  }

  func testBallCourtLock() {
    var tr = [BallXY?](repeating: nil, count: 40)
    for k in 0..<20 { tr[k] = BallXY(x: 0.5 + 0.005 * Double(k % 5), y: 0.5) } // the rally
    for k in 26..<36 { tr[k] = BallXY(x: 0.1, y: 0.4) } // another court, a separate run
    let out = BallRuns.courtLock(tr, margin: 0.25, gap: 4)
    XCTAssertEqual(out[0..<20].filter { $0 != nil }.count, 20)
    XCTAssertTrue(out[26..<36].allSatisfy { $0 == nil })
    XCTAssertEqual(BallRuns.courtLock(tr, margin: 0, gap: 4), tr)
  }

  func testZoomCameraAndVerdictMatchLab() throws {
    for c in try load() {
      let s = try sport(c)
      let trusted = xy(c.expect.trusted), followed = xy(c.expect.played)
      let W = c.videoSize[0], H = c.videoSize[1]
      let z = BallZoom.zoom(ball: trusted, today: c.todayPortrait, native: c.todayNative, width: W, height: H,
                            params: s.zoom, cameraBall: followed)
      XCTAssertEqual(z.zoom, c.expect.zoom, accuracy: 1e-9, c.clip)
      let grid = c.frames.map { f in
        f.map { $0.map { BallCandidate(cx: $0[0], cy: $0[1], width: $0[2], height: $0[3], score: $0[4]) } }
      }
      let end = BallCamera.playEnd(ball: followed, grid: grid, width: W, height: H, step: c.step, params: s.camera)
      XCTAssertEqual(end, c.expect.playEnd, "\(c.clip) play end")
      let dead = BallCamera.deadSegments(ball: followed, grid: grid, width: W, height: H, step: c.step,
                                         params: s.camera)
      XCTAssertEqual(dead, c.expect.dead, "\(c.clip) dead time")
      let rects = BallCamera.rects(ball: followed, today: c.todayPortrait, width: W, height: H, zoom: c.expect.zoom,
                                   params: s.camera, aim: c.expect.aim, playEnd: end, dead: dead)
      XCTAssertEqual(rects.count, c.expect.rects.count, c.clip)
      var worst = 0.0
      for (g, e) in zip(rects, c.expect.rects) {
        for j in 0..<4 { worst = max(worst, abs(g[j] - e[j])) }
      }
      XCTAssertLessThan(worst, 1e-5, "\(c.clip) rect max diff \(worst)")

      // the verdict on the Swift rects (equal to the lab's above; the fixture's are rounded to 7 decimals, which moves
      // the crop width's rounding to px: 607.5 -> 607 instead of 608)
      let v = try XCTUnwrap(s.verdict)
      let before = BallVerdicts.before(playersHeight: c.playersHeight, width: W, height: H, sport: s)
      let pathPts = try path(c)
      let after = BallVerdicts.after(followed: followed, path: pathPts, rects: rects, width: W, height: H,
                                     players: c.playersHeight, params: v)
      let reason = before ?? after.reason
      XCTAssertEqual(reason?.rawValue, c.expect.verdict.reason, c.clip)
      XCTAssertEqual(after.share, c.expect.verdict.share, accuracy: 1e-6, c.clip)
      XCTAssertEqual(after.ballPx, c.expect.verdict.ballPx, accuracy: 1e-4, c.clip)
      XCTAssertEqual(after.pan, c.expect.verdict.pan, accuracy: 1e-3, c.clip)
      if let p = c.expect.verdict.players, let h = c.playersHeight {
        XCTAssertEqual(h * BallVerdicts.maxZoom(width: W, height: H, zoom: s.zoom), p, accuracy: 1e-6, c.clip)
      }
    }
  }

  /// The whole of `BallFraming.compute` with the beach tennis profile gives the same zoom, rects and verdict.
  func testFramingWithProfile() throws {
    for c in try load() where c.detSize == c.videoSize {
      let s = try sport(c)
      let grid = c.frames.map { f in
        f.map { $0.map { BallCandidate(cx: $0[0], cy: $0[1], width: $0[2], height: $0[3], score: $0[4]) } }
      }
      let r = BallFraming.compute(grid: grid, width: c.videoSize[0], height: c.videoSize[1], today: c.todayPortrait,
                                  native: c.todayNative, sport: s, screens: c.screens, players: c.playersHeight,
                                  people: c.people)
      XCTAssertEqual(r.zoom.zoom, c.expect.zoom, accuracy: 1e-9, c.clip)
      XCTAssertEqual(r.verdict?.reason?.rawValue, c.expect.verdict.reason, c.clip)
      var worst = 0.0
      for (g, e) in zip(r.rects, c.expect.rects) {
        for j in 0..<4 { worst = max(worst, abs(g[j] - e[j])) }
      }
      XCTAssertLessThan(worst, 1e-5, "\(c.clip) rect max diff \(worst)")
    }
  }

  /// A region whose picture changes all at once (a screen) is found; a blob that moves across the frame (a player) and
  /// a static picture are not.
  /// Test 52: on the diagonal clip the path no longer sits on the near player's head while the partner volleys.
  /// 2026-11-12: on the field clips the flat filter changes the path (the lab's lights taken out; testPathMatchesLab
  /// checks the frames), on a vertical clip or without people it does nothing.
  func testFlatFilter() throws {
    for c in try load() where c.clip.hasPrefix("bt-campo-") {
      let frames = c.frames.map { f in
        f.map { $0.map { BallCandidate(cx: $0[0], cy: $0[1], width: $0[2], height: $0[3], score: $0[4]) } }
      }
      let s = try sport(c)
      var off = s.path
      off.flat = 0
      let on = BallPath.track(frames: frames, width: c.detSize[0], height: c.detSize[1], step: c.step, params: s.path,
                              screens: s.screens ? c.screens : [], people: c.people)
      let without = BallPath.track(frames: frames, width: c.detSize[0], height: c.detSize[1], step: c.step,
                                   params: off, screens: s.screens ? c.screens : [], people: c.people)
      XCTAssertNotEqual(on, without, c.clip)
      let noPeople = BallPath.track(frames: frames, width: c.detSize[0], height: c.detSize[1], step: c.step,
                                    params: s.path, screens: s.screens ? c.screens : [], people: [])
      let noPeopleOff = BallPath.track(frames: frames, width: c.detSize[0], height: c.detSize[1], step: c.step,
                                       params: off, screens: s.screens ? c.screens : [], people: [])
      XCTAssertEqual(noPeople, noPeopleOff, c.clip)
    }
    // a point sliding flat across the frame at one height: dropped, with the neighbours going on the same way
    let slide: [BallXY?] = (0..<12).map { BallXY(x: 0.5 + 0.01 * Double($0), y: 0.45) }
    XCTAssertTrue(BallPath.dropFlat(slide, length: 8, dy: 0.03, dx: 0.04).allSatisfy { $0 == nil })
    // a ball climbing and falling: kept
    let arc: [BallXY?] = (0..<12).map { BallXY(x: 0.5 + 0.01 * Double($0), y: 0.45 - 0.02 * Double($0 % 6)) }
    XCTAssertEqual(BallPath.dropFlat(arc, length: 8, dy: 0.03, dx: 0.04), arc)
    XCTAssertEqual(BallPath.segments([1, 2, 5, 9, 10]), [[1, 2, 5], [9, 10]])
  }

  func testHeadRule() throws {
    let c = try XCTUnwrap(try load().first { $0.clip == "bt-app-1111-a" })
    let got = try path(c)
    // 10.2–10.8 s: the head candidates (x ≈ 0.51) are left out
    for k in [102, 104, 108] { XCTAssertNil(got[k], "frame \(k)") }
    var P = BallPathParams.beachTennis
    let head = BallCandidate(cx: 0.5, cy: 0.32, width: 0.006, height: 0.01, score: 0.6)
    XCTAssertTrue(BallPath.isHead(head, boxes: [[0.47, 0.30, 0.06, 0.27]], P: P))
    XCTAssertFalse(BallPath.isHead(head, boxes: [[0.47, 0.25, 0.06, 0.27]], P: P)) // 0.07 below the top of a 0.27 box
    P.headTop = 0
    XCTAssertEqual(BallPath.track(frames: [[head]], width: 1920, height: 1080, step: 1, params: P,
                                  people: [[[0.47, 0.30, 0.06, 0.27]]]).count, 1)
  }

  func testHitBoxKeepsThePlayerAboutToHit() {
    // the ball turns at frame 3 next to a player at x 0.20–0.25; the target (0.6) moves so the player is whole
    let tr: [BallXY?] = [BallXY(x: 0.40, y: 0.5), BallXY(x: 0.32, y: 0.5), BallXY(x: 0.26, y: 0.5),
                         BallXY(x: 0.24, y: 0.5), BallXY(x: 0.30, y: 0.5)]
    let player = [0.20, 0.40, 0.05, 0.25]
    let main = [[[Double]]](repeating: [player], count: 5)
    let boxes = BallPlayers.hitBoxes(tr, main: main, width: 1920, height: 1080, near: 0.25, horizon: 10)
    XCTAssertEqual(boxes[0], player)
    let xs = BallPlayers.keepBox([0.6, 0.6, 0.6, 0.6, 0.6], tr: tr, boxes: boxes, cropWidth: 0.316, pad: 0.02,
                                 ballFirst: false)
    for x in xs { XCTAssertLessThanOrEqual(x!, 0.20 - 0.02 * 0.316 + 0.158 + 1e-9) }
  }

  func testScreenBoxes() {
    let W = 160, H = 90
    var frames: [[UInt8]] = []
    var seed: UInt32 = 7
    func rnd() -> UInt8 { seed = seed &* 1_103_515_245 &+ 12345; return UInt8((seed >> 16) & 0xFF) }
    for t in 0..<30 {
      var f = [UInt8](repeating: 120, count: W * H)
      // a screen at x 20..<50, y 5..<25 showing a new random picture every frame
      for y in 5..<25 { for x in 20..<50 { f[y * W + x] = rnd() } }
      // a dark "player" 10 x 20 px walking right, 3 px per frame
      let px = 60 + 3 * t
      for y in 50..<70 { for x in px..<min(W, px + 10) { f[y * W + x] = 20 } }
      frames.append(f)
    }
    let boxes = BallScreen.boxes(frames: frames, width: W, height: H)
    XCTAssertEqual(boxes.count, 1)
    if let b = boxes.first {
      XCTAssertEqual(b[0], 20.0 / 160.0, accuracy: 0.02)
      XCTAssertEqual(b[1], 5.0 / 90.0, accuracy: 0.03)
      XCTAssertEqual(b[2], 50.0 / 160.0, accuracy: 0.02)
      XCTAssertEqual(b[3], 25.0 / 90.0, accuracy: 0.03)
    }
    XCTAssertTrue(BallScreen.boxes(frames: [[UInt8]](repeating: [UInt8](repeating: 80, count: W * H), count: 10),
                                   width: W, height: H).isEmpty)
  }

  func testRunsKeep() {
    let p = BallXY(x: 0.5, y: 0.5)
    // a run of 3 frames, a gap of 6, a run of 12 with a 2-frame hole
    var tr = [BallXY?](repeating: nil, count: 30)
    for i in 0..<3 { tr[i] = p }
    for i in 9..<21 where i != 14 && i != 15 { tr[i] = p }
    let kept = BallRuns.keep(tr, minRun: 10, gap: 4)
    XCTAssertTrue(kept[0..<3].allSatisfy { $0 == nil })
    XCTAssertEqual(kept[9..<21].filter { $0 != nil }.count, 10)
    XCTAssertEqual(BallRuns.keep(tr, minRun: 0, gap: 4), tr)
  }
}
