import Foundation

/// Seguir a Bola from the stored detections to the 9:16 framing file (spec 2026-11-09 §4.5–4.6): the cut's 100 ms grid,
/// which grid frames are analysed (every `step`-th, 5 fps) and which of them the detections cache already has, then
/// path → trusted points → zoom → camera.
public enum BallFraming {
  public static let stepMs = 100.0
  /// Analyse every 2nd 100 ms frame (5 fps; test 42: 2.5 fps loses the ball).
  public static let step = 2
  /// Basketball's (the defaults below); each sport's are in `BallSport`.
  public static let modelId = BallSport.basketball.modelId
  public static let rules = BallSport.basketball.rules

  /// One analysed picture of the clip: its presentation time and its candidates (0..1 of the upright frame).
  public struct Detection: Equatable {
    public var tMs: Double
    public var candidates: [BallCandidate]
    /// Motion-gated tiles (test 54): what the tiles that were not looked at on this picture held the last time they
    /// were. Evidence for the path's still-object filter only.
    public var stale: [BallCandidate]
    /// Tennis' far band searched again enlarged (`BallTennis.zoomRegions`): its candidates on this picture; nil = not
    /// searched.
    public var zoomed: [BallCandidate]?
    public init(tMs: Double, candidates: [BallCandidate], stale: [BallCandidate] = [], zoomed: [BallCandidate]? = nil) {
      self.tMs = tMs; self.candidates = candidates; self.stale = stale; self.zoomed = zoomed
    }
  }

  /// The cut's grid: row k at `startMs + k × 100`, for every tick before `endMs`.
  public static func rows(startMs: Double, endMs: Double) -> Int {
    max(0, Int(((endMs - startMs) / stepMs - 1e-9).rounded(.up)))
  }

  /// The detection that stands for tick `tick`: the first picture at or after it within its 100 ms (as `FocusGrid`).
  static func detection(at tick: Double, in sorted: [Detection]) -> Detection? {
    // binary search for the first tMs ≥ tick − 0.5
    var lo = 0, hi = sorted.count
    while lo < hi {
      let mid = (lo + hi) / 2
      if sorted[mid].tMs < tick - 0.5 { lo = mid + 1 } else { hi = mid }
    }
    return lo < sorted.count && sorted[lo].tMs < tick + stepMs - 0.5 ? sorted[lo] : nil
  }

  /// Which grid frames to analyse (k ≡ phase mod step): the phase whose ticks the cache covers most, so a changed cut
  /// reuses what was found; 0 when nothing is cached.
  public static func phase(startMs: Double, endMs: Double, cached: [Detection]) -> Int {
    let n = rows(startMs: startMs, endMs: endMs)
    let sorted = cached.sorted { $0.tMs < $1.tMs }
    var best = 0, bestHits = -1
    for p in 0..<step {
      let hits = stride(from: p, to: n, by: step).filter { detection(at: startMs + Double($0) * stepMs, in: sorted) != nil }
        .count
      if hits > bestHits { best = p; bestHits = hits }
    }
    return best
  }

  /// The ticks (ms) of the analysed grid frames that the cache does not have yet.
  public static func missingTicks(startMs: Double, endMs: Double, phase: Int, cached: [Detection]) -> [Double] {
    let sorted = cached.sorted { $0.tMs < $1.tMs }
    return stride(from: phase, to: rows(startMs: startMs, endMs: endMs), by: step)
      .map { startMs + Double($0) * stepMs }
      .filter { detection(at: $0, in: sorted) == nil }
  }

  /// The grid the path reads: candidates on the analysed frames that have a picture, nil elsewhere.
  public static func grid(startMs: Double, endMs: Double, phase: Int, detections: [Detection]) -> [[BallCandidate]?] {
    grids(startMs: startMs, endMs: endMs, phase: phase, detections: detections).candidates
  }

  /// The grid with, next to each frame's candidates, the evidence held for it (`Detection.stale`).
  public static func grids(startMs: Double, endMs: Double, phase: Int,
                           detections: [Detection]) -> (candidates: [[BallCandidate]?], stale: [[BallCandidate]?]) {
    let n = rows(startMs: startMs, endMs: endMs)
    let sorted = detections.sorted { $0.tMs < $1.tMs }
    var out = [[BallCandidate]?](repeating: nil, count: n)
    var held = [[BallCandidate]?](repeating: nil, count: n)
    for k in stride(from: phase, to: n, by: step) {
      let d = detection(at: startMs + Double(k) * stepMs, in: sorted)
      out[k] = d?.candidates
      held[k] = d?.stale
    }
    return (out, held)
  }

  /// Tennis' Bola: the grid with each picture's far-band candidates merged into its own (one NMS in the analysed
  /// frame's px, `width` × `height`); pictures not searched again keep their own.
  public static func zoomedGrid(startMs: Double, endMs: Double, phase: Int, detections: [Detection], width: Int,
                                height: Int) -> [[BallCandidate]?] {
    let n = rows(startMs: startMs, endMs: endMs)
    let sorted = detections.sorted { $0.tMs < $1.tMs }
    var out = [[BallCandidate]?](repeating: nil, count: n)
    for k in stride(from: phase, to: n, by: step) {
      guard let d = detection(at: startMs + Double(k) * stepMs, in: sorted) else { continue }
      out[k] = BallTennis.merged(d.candidates, zoomed: d.zoomed ?? [], width: width, height: height)
    }
    return out
  }

  public struct Result: Equatable {
    /// 9:16 rects per 100 ms frame of the cut, x, y, width, height, 0..1 of the upright video.
    public var rects: [[Double]]
    public var zoom: BallZoomResult
    /// Frames with the ball on the path / trusted.
    public var ballFrames: Int
    public var trustedFrames: Int
    /// Whether the mode is worth applying (sports with a verdict; nil = always).
    public var verdict: BallVerdict? = nil
    /// Tennis: the Jogadores framing (the câmera de tênis), 9:16 rects per 100 ms frame; nil = other sports.
    public var players: [[Double]]? = nil
  }

  /// Path → trusted → zoom → camera C. `today`: Modo Foco's portrait rows for the same cut (row k at the same tick;
  /// missing rows repeat the last, none at all = a centred crop); `native`: its rows in the video's orientation (the zoom
  /// reads today's zoom from them). `width`, `height`: the upright video. `sport`: the profile (basketball as before);
  /// `screens`: video screens found in the clip (`BallScreen`, sports with `screens`); `players`: the players' median
  /// height from today's analysis, for the verdict; `people`: today's person boxes per row of the cut (sports with
  /// `follow`: the court lock and the aim toward the hitter; sports with the path's shirt rule, test 50; none = the
  /// ball alone, no shirt rule). `stale`: the evidence held per row with motion-gated tiles (`grids`); none = all
  /// tiles were looked at.
  public static func compute(grid: [[BallCandidate]?], width W: Double, height H: Double, today: [[Double]],
                             native: [[Double]], sport: BallSport = .basketball, screens: [[Double]] = [],
                             players: Double? = nil, people: [[[Double]]] = [],
                             stale: [[BallCandidate]?] = [], playersGrid: [[BallCandidate]?]? = nil) -> Result {
    let n = grid.count
    if let T = sport.tennis {
      return tennis(grid: grid, width: W, height: H, today: today, native: native, sport: sport, tennis: T,
                    people: people, stale: stale, playersGrid: playersGrid)
    }
    if let C = sport.choice {
      return choice(grid: grid, width: W, height: H, today: today, native: native, sport: sport, choice: C,
                    people: people, stale: stale)
    }
    let path = BallPath.track(frames: grid, width: W, height: H, step: step, params: sport.path,
                              screens: sport.screens ? screens : [],
                              people: sport.path.personRatio > 0 || sport.path.headTop > 0 || sport.path.flat > 0 ? people : [],
                              stale: stale)
    let trusted = BallTrust.trusted(path, width: W, height: H)
    var followed = BallRuns.keep(trusted, minRun: sport.minRun, gap: sport.runGap, jump: sport.runJump, aspect: W / H)
    var main: [[[Double]]] = []
    if let f = sport.follow {
      followed = BallRuns.courtLock(followed, margin: f.ballCourtMargin, gap: sport.runGap)
      if people.contains(where: { !$0.isEmpty }) {
        main = BallPlayers.main((0..<n).map { $0 < people.count ? people[$0] : [] }, share: f.mainShare)
        followed = BallPlayers.courtLock(followed, main: main, margin: f.courtMargin)
      }
      let cands = f.ownMinScore > 0
        ? BallRuns.movingCandidates(grid, screens: sport.screens ? screens : [], minScore: f.ownMinScore) : nil
      followed = BallRuns.keepExits(followed, top: f.exitTop, back: f.exitBack, dx: f.exitDx, cands: cands,
                                    step: f.ownStep, lost: f.ownLost, aspect: H / W)
      // 2026-11-13: only the runs that look like play (a ball held, bounced in place or carried is not followed)
      followed = BallPlayers.keepPlay(followed, rows: (0..<n).map { $0 < people.count ? people[$0] : [] }, width: W,
                                      height: H, minSpeed: f.playSpeed, maxOnPerson: f.playOnPerson,
                                      gap: sport.runGap)
    }
    let todayRows = aligned(today, count: n, width: W, height: H)
    let nativeRows = native.isEmpty ? [[0, 0, 1, 1]] : native
    let zoom = BallZoom.zoom(ball: trusted, today: todayRows, native: nativeRows, width: W, height: H,
                             params: sport.zoom, cameraBall: sport.minRun > 0 ? followed : nil)
    var aim: [Double?]? = nil
    if let f = sport.follow {
      var a = BallPlayers.aim(followed, main: main, width: W, height: H, blend: f.blend, near: f.near)
      if f.keepPair {
        a = BallPlayers.keepPair(a, tr: followed, main: main, cropWidth: min(1.0, (9.0 / 16.0) * H / W) / zoom.zoom,
                                 pad: f.pairPad, nearOnly: f.pairNear, width: W, height: H)
      }
      a = BallPlayers.glide(a, tr: followed, main: main, frames: f.glide, margin: f.courtMargin)
      if f.hitBox > 0 {
        // test 52: the player about to hit kept whole
        let boxes = BallPlayers.hitBoxes(followed, main: main, width: W, height: H, near: f.near, horizon: f.hitHorizon)
        a = BallPlayers.keepBox(a, tr: followed, boxes: boxes, cropWidth: min(1.0, (9.0 / 16.0) * H / W) / zoom.zoom,
                                pad: f.hitPad, ballFirst: f.hitBox < 2)
      }
      // 2026-11-13: no ball for a while (between points, before the serve): the near pair, not the last ball x
      a = BallPlayers.nearFallback(a, main: main, gap: f.nearGap,
                                   cropWidth: min(1.0, (9.0 / 16.0) * H / W) / zoom.zoom)
      aim = a
    }
    // 2026-12-01: after the play, a calm end (every sport)
    let playEnd = BallCamera.playEnd(ball: followed, grid: grid, width: W, height: H, step: step, params: sport.camera)
    // 2026-12-03: dead time after the play (beach tennis)
    let dead = BallCamera.deadSegments(ball: followed, grid: grid, width: W, height: H, step: step, params: sport.camera)
    let rects = n == 0 ? [] : BallCamera.rects(ball: followed, today: todayRows, width: W, height: H, zoom: zoom.zoom,
                                               params: sport.camera, aim: aim, playEnd: playEnd, dead: dead)
    var r = Result(rects: rects, zoom: zoom, ballFrames: path.filter { $0 != nil }.count,
                   trustedFrames: trusted.filter { $0 != nil }.count)
    if let v = sport.verdict {
      if let early = BallVerdicts.before(playersHeight: players, width: W, height: H, sport: sport) {
        r.verdict = BallVerdict(reason: early, players: players, share: 0, ballPx: 0, pan: 0)
      } else {
        r.verdict = BallVerdicts.after(followed: followed, path: path, rects: rects, width: W, height: H,
                                       players: players, params: v)
      }
    }
    return r
  }

  /// Basketball's chosen package (`BallChoice`, 2026-12-10), the lab's order: colour → two balls → path → trusted +
  /// firm pieces → main play + floor → held ball; then the same once more on the grid without the candidates the rules
  /// dropped (retrack), and the camera on the lead target. `grid`: the verifier's scores (and colours).
  /// Tests only: when set, `choice` keeps its steps here (path, trusted, followed per pass).
  nonisolated(unsafe) static var debug: [String: Any]?

  static func choice(grid: [[BallCandidate]?], width W: Double, height H: Double, today: [[Double]],
                     native: [[Double]], sport: BallSport, choice C: BallChoiceParams, people: [[[Double]]],
                     stale: [[BallCandidate]?]) -> Result {
    let n = grid.count
    let centre = BallChoice.centre(people)
    let pathPeople = sport.path.personRatio > 0 || sport.path.headTop > 0 || sport.path.flat > 0 ? people : []
    func pass(_ g: [[BallCandidate]?]) -> (path: [BallPoint?], trusted: [BallXY?], followed: [BallXY?]) {
      let w = BallChoice.twoBalls(BallChoice.color(g, params: C), people: people, params: C)
      let path = BallPath.track(frames: w, width: W, height: H, step: step, params: sport.path, people: pathPeople,
                                stale: stale)
      let trusted = BallChoice.firm(BallTrust.trusted(path, width: W, height: H), path: path, centre: centre,
                                    width: W, height: H, params: C)
      var followed = BallRuns.keep(trusted, minRun: sport.minRun, gap: sport.runGap, jump: sport.runJump, aspect: W / H)
      if C.mainPlay || C.floor {
        let tr = followed.map { $0.map { [$0.x, $0.y] } }
        var dropped = C.mainPlay ? BallPlay.drop(tr, people: people) : [[Double]?](repeating: nil, count: n)
        if C.floor {
          let left = tr.indices.map { dropped[$0] == nil ? tr[$0] : nil }
          let more = BallPlay.dropFloor(left, people: people, grid: g)
          for k in more.indices where more[k] != nil { dropped[k] = more[k] }
        }
        for k in dropped.indices where dropped[k] != nil { followed[k] = nil }
      }
      followed = BallChoice.hold(followed, path: path, frames: g, centre: centre, width: W, height: H, params: C)
      return (path, trusted, followed)
    }
    var g = grid
    var r = pass(g)
    func keep(_ tag: String) {
      guard debug != nil else { return }
      let xy = { (v: [BallXY?]) -> [Any] in v.map { $0.map { [$0.x, $0.y] as Any } ?? NSNull() } }
      debug?[tag + "path"] = r.path.map { $0.map { [$0.cx, $0.cy, $0.score] as Any } ?? NSNull() }
      debug?[tag + "tr"] = xy(r.trusted)
      debug?[tag + "fol"] = xy(r.followed)
    }
    keep("p0")
    if C.retrack {
      let g2 = BallChoice.withoutDropped(g, trusted: r.trusted, followed: r.followed, width: W, height: H)
      if g2 != g { g = g2; r = pass(g) }
    }
    keep("")
    let todayRows = aligned(today, count: n, width: W, height: H)
    let nativeRows = native.isEmpty ? [[0, 0, 1, 1]] : native
    let zoom = BallZoom.zoom(ball: r.trusted, today: todayRows, native: nativeRows, width: W, height: H,
                             params: sport.zoom)
    let playEnd = BallCamera.playEnd(ball: r.followed, grid: g, width: W, height: H, step: step, params: sport.camera)
    let dead = BallCamera.deadSegments(ball: r.followed, grid: g, width: W, height: H, step: step, params: sport.camera)
    let rects = n == 0 ? [] : BallCamera.rects(ball: BallChoice.lead(r.followed, params: C), today: todayRows, width: W,
                                               height: H, zoom: zoom.zoom, params: sport.camera, playEnd: playEnd,
                                               dead: dead)
    return Result(rects: rects, zoom: zoom, ballFrames: r.path.filter { $0 != nil }.count,
                  trustedFrames: r.trusted.filter { $0 != nil }.count)
  }

  /// Tennis (`BallTennis`): Bola from `grid` (with the far band's second look), Jogadores from `playersGrid` (the
  /// frames' own candidates; nil = `grid`), each through the main court's corridor and the motion-model path. `people`:
  /// today's person boxes per row (the near player).
  static func tennis(grid: [[BallCandidate]?], width W: Double, height H: Double, today: [[Double]],
                     native: [[Double]], sport: BallSport, tennis T: BallTennisParams, people: [[[Double]]],
                     stale: [[BallCandidate]?], playersGrid: [[BallCandidate]?]?) -> Result {
    let n = grid.count
    let near = BallTennis.nearPlayer((0..<n).map { $0 < people.count ? people[$0] : [] }, params: T)
    let ball = BallTennis.path(grid: grid, width: W, height: H, step: step, params: sport.path, near: near, tennis: T,
                               stale: stale)
    let own = playersGrid.map {
      BallTennis.path(grid: $0, width: W, height: H, step: step, params: sport.path, near: near, tennis: T,
                      stale: stale).trusted
    } ?? ball.trusted
    let todayRows = aligned(today, count: n, width: W, height: H)
    let zoom = BallZoom.zoom(ball: ball.trusted, today: todayRows, native: native.isEmpty ? [[0, 0, 1, 1]] : native,
                             width: W, height: H, params: sport.zoom, cameraBall: nil)
    // 2026-12-01: after the play, a calm end (each camera from its own grid)
    let ballEnd = BallCamera.playEnd(ball: ball.trusted, grid: grid, width: W, height: H, step: step,
                                     params: sport.camera)
    let ownEnd = BallCamera.playEnd(ball: own, grid: playersGrid ?? grid, width: W, height: H, step: step,
                                    params: sport.camera)
    var r = Result(rects: BallTennis.rects(trusted: ball.trusted, near: near, width: W, height: H,
                                           camera: sport.camera, keep: false, tennis: T, playEnd: ballEnd),
                   zoom: zoom, ballFrames: ball.path.filter { $0 != nil }.count,
                   trustedFrames: ball.trusted.filter { $0 != nil }.count)
    r.players = BallTennis.rects(trusted: own, near: near, width: W, height: H, camera: sport.camera, keep: true,
                                 tennis: T, playEnd: ownEnd)
    return r
  }

  static func aligned(_ rows: [[Double]], count n: Int, width W: Double, height H: Double) -> [[Double]] {
    let good = rows.filter { $0.count == 4 }
    if good.isEmpty {
      let w = min(1.0, (9.0 / 16.0) * H / W), h = min(1.0, (16.0 / 9.0) * W / H)
      return [[Double]](repeating: [(1 - w) / 2, (1 - h) / 2, w, h], count: n)
    }
    return (0..<n).map { good[min($0, good.count - 1)] }
  }

  // MARK: - files

  /// `<clip>.balldet.json`: every analysed picture's candidates, valid while the model is the same; `screens`: the
  /// video screens found (kept, as the thumbnails they come from are not).
  /// `zoomBand`: tennis' far band the "z" candidates were searched in (zoom, y0, y1); none = not searched.
  public static func detectionsJSON(_ dets: [Detection], width: Int, height: Int, model: String = BallFraming.modelId,
                                    screens: [[Double]] = [], zoomBand: [Double]? = nil) -> [String: Any] {
    var f: [String: Any] = [
      "v": 1, "model": model, "size": [width, height],
      "frames": dets.sorted { $0.tMs < $1.tMs }.map { d -> [String: Any] in
        var fr: [String: Any] = ["t": BallPath.roundTo(d.tMs, 3),
                                 "c": d.candidates.map { [$0.cx, $0.cy, $0.width, $0.height, $0.score] }]
        if !d.stale.isEmpty { fr["s"] = d.stale.map { [$0.cx, $0.cy, $0.width, $0.height, $0.score] } }
        if let z = d.zoomed, zoomBand != nil { fr["z"] = z.map { [$0.cx, $0.cy, $0.width, $0.height, $0.score] } }
        return fr
      },
    ]
    if !screens.isEmpty { f["screens"] = screens }
    if let b = zoomBand { f["zoomBand"] = b }
    return f
  }

  /// The far band kept in `<clip>.balldet.json` (zoom, y0, y1), nil when none.
  public static func zoomBand(fromJSON obj: Any?) -> [Double]? {
    guard let f = obj as? [String: Any], let b = f["zoomBand"] as? [NSNumber], b.count == 3 else { return nil }
    return b.map { $0.doubleValue }
  }

  /// The video screens kept in `<clip>.balldet.json` (none when absent).
  public static func screens(fromJSON obj: Any?) -> [[Double]] {
    guard let f = obj as? [String: Any], let s = f["screens"] as? [[NSNumber]] else { return [] }
    return s.filter { $0.count == 4 }.map { $0.map { $0.doubleValue } }
  }

  /// Reads `<clip>.balldet.json`; anything unreadable, another model or another frame size gives an empty cache.
  public static func detections(fromJSON obj: Any?, width: Int, height: Int,
                                model: String = BallFraming.modelId) -> [Detection] {
    guard let f = obj as? [String: Any], (f["v"] as? NSNumber)?.intValue == 1, f["model"] as? String == model,
          let size = f["size"] as? [NSNumber], size.count == 2, size[0].intValue == width, size[1].intValue == height,
          let frames = f["frames"] as? [[String: Any]] else { return [] }
    return frames.compactMap { fr -> Detection? in
      guard let t = (fr["t"] as? NSNumber)?.doubleValue, let c = fr["c"] as? [[NSNumber]] else { return nil }
      let candidate = { (v: [NSNumber]) -> BallCandidate? in
        v.count == 5 ? BallCandidate(cx: v[0].doubleValue, cy: v[1].doubleValue, width: v[2].doubleValue,
                                     height: v[3].doubleValue, score: v[4].doubleValue) : nil
      }
      return Detection(tMs: t, candidates: c.compactMap(candidate),
                       stale: (fr["s"] as? [[NSNumber]] ?? []).compactMap(candidate),
                       zoomed: (fr["z"] as? [[NSNumber]]).map { $0.compactMap(candidate) })
    }
  }

  /// `<clip>.ball.json`: the Modo Foco file's format (v1, 100 ms rows) with the 9:16 track under "portrait".
  public static func framingJSON(_ r: Result, startMs: Double, width: Double, height: Double,
                                 rules: String = BallFraming.rules) -> [String: Any] {
    let r4 = { (v: Double) in (v * 10000).rounded() / 10000 }
    var f: [String: Any] = [
      "v": 1, "rules": rules, "stepMs": stepMs, "startMs": startMs, "size": [width, height],
      "portrait": r.rects.map { $0.map(r4) }, "landscape": [[Double]](),
      "zoom": r.zoom.zoom, "ballShare": BallPath.roundTo(r.zoom.share, 3),
    ]
    if let p = r.players { f["players"] = p.map { $0.map(r4) } }
    if let v = r.verdict {
      f["verdict"] = [
        "apply": v.reason == nil, "reason": v.reason?.rawValue ?? "", "share": BallPath.roundTo(v.share, 3),
        "ballPx": BallPath.roundTo(v.ballPx, 1), "pan": BallPath.roundTo(v.pan, 2),
      ] as [String: Any]
    }
    return f
  }
}
