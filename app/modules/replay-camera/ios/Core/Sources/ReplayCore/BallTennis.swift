import Foundation

/// Tennis' numbers (Modo Foco lab, 2026-11-30, Victor's review of the renders in `lab/_peek_tenis`): the far band seen
/// a second time, enlarged (`zoom_detect.py`, `auto_band.py`), the main court's corridor (`gate.gate2`), the near player
/// (`tcam.players`) and the two cameras (`tcam.run` with `app=1`: "seguir a bola" and "câmera de tênis").
public struct BallTennisParams: Equatable {
  /// Bola only: the far band enlarged `zoom` times and searched again (1.5: about 1.5x the cost of one pass).
  public var zoom = 1.5
  /// The band: the y range of the path's small balls (boxes under `smallPx` px wide in the analysed frame), from their
  /// 2nd percentile − `padTop` to their 98th + `padBottom`, at most `cap` of the height; under `minSmall` such balls,
  /// `fallback`.
  public var smallPx = 14.0
  public var padTop = 0.06
  public var padBottom = 0.04
  public var cap = 0.2
  public var minSmall = 5
  public var fallback = [0.10, 0.65]
  /// The main court (`gate2`): a candidate farther sideways than `wf` (at y `yf`) … `wn` (at the near player's feet)
  /// from the line between the court's centre (the median x of a first path) and the near player scores × `outside`
  /// (another court's ball, a ball by the chairs). `yn`: the near player's feet when there is none.
  public var wf = 0.35
  public var wn = 0.4
  public var outside = 0.2
  public var yf = 0.3
  public var yn = 0.9
  /// The near player: among the people with their feet at `footMin` or lower and at least `heightShare` of the
  /// median height of each frame's tallest such person, the tallest (minus `moveCost` × how far it is sideways from
  /// the last one); held `hold` 100 ms frames.
  public var footMin = 0.55
  public var heightShare = 0.6
  public var moveCost = 2.0
  public var hold = 3
  /// Jogadores (câmera de tênis): the near player kept whole, `keepPad` inside the picture's sides.
  public var keepPad = 0.01
  public init() {}
}

public enum BallTennis {
  /// The near player per 100 ms row (`tcam.players`' near): x, y, width, height of the box, centre format, or nil.
  /// `rows`: person boxes per row (x, y, width, height, 0..1, top-left; empty = none found or not analysed).
  public static func nearPlayer(_ rows: [[[Double]]],
                                params P: BallTennisParams = BallTennisParams()) -> [[Double]?] {
    let n = rows.count
    let boxes: [[[Double]]] = rows.map { r in
      r.filter { $0.count >= 4 }.map { [$0[0] + $0[2] / 2, $0[1] + $0[3] / 2, $0[2], $0[3]] }
        .filter { $0[1] + $0[3] / 2 >= P.footMin }
    }
    // the tallest of each frame (Python's max: the first one on a tie)
    var hs: [Double] = []
    for bs in boxes where !bs.isEmpty {
      var t = bs[0]
      for b in bs.dropFirst() where b[3] > t[3] { t = b }
      hs.append(t[3])
    }
    let hmin = hs.isEmpty ? 1 : P.heightShare * BallZoom.median(hs)
    var raw = [[Double]?](repeating: nil, count: n)
    var prev: [Double]? = nil
    for k in 0..<n {
      let bs = boxes[k].filter { $0[3] >= hmin }
      guard !bs.isEmpty else { continue }
      func key(_ b: [Double]) -> Double { b[3] - (prev.map { 2 * abs(b[0] - $0[0]) } ?? 0) }
      var best = bs[0]
      for b in bs.dropFirst() where key(b) > key(best) { best = b }
      raw[k] = best
      prev = best
    }
    var near = raw
    var last: Int? = nil
    for k in 0..<n {
      if raw[k] != nil { last = k } else if let l = last, k - l <= P.hold { near[k] = raw[l] }
    }
    return near
  }

  /// `gate.hold`: every gap takes the last box before it (the first one before the first).
  static func held(_ s: [[Double]?]) -> [[Double]?] {
    var out = s
    var last: [Double]? = nil
    for i in out.indices {
      if out[i] == nil { out[i] = last } else { last = out[i] }
    }
    let first = s.first { $0 != nil } ?? nil
    return out.map { $0 ?? first }
  }

  /// The court's centre: the median x of a path's trusted points (0.5 without any).
  public static func courtX(_ tr: [BallXY?]) -> Double {
    let xs = tr.compactMap { $0?.x }
    return xs.isEmpty ? 0.5 : BallZoom.median(xs)
  }

  /// `gate.gate2`: the candidates outside the main court's corridor score × `outside`.
  public static func gate(_ grid: [[BallCandidate]?], courtX xc0: Double, near: [[Double]?],
                          params P: BallTennisParams = BallTennisParams()) -> [[BallCandidate]?] {
    let nh = held(near)
    return grid.indices.map { k -> [BallCandidate]? in
      guard let f = grid[k] else { return nil }
      let nb = k < nh.count ? nh[k] : nil
      let xn = nb?[0] ?? xc0
      let yNear = nb.map { $0[1] + $0[3] / 2 } ?? P.yn
      return f.map { c0 -> BallCandidate in
        var c = c0
        let t = min(1, max(0, (c.cy - P.yf) / max(1e-3, yNear - P.yf)))
        let xc = xc0 + t * (xn - xc0), half = P.wf + t * (P.wn - P.wf)
        if abs(c.cx - xc) > half { c.score = BallPath.roundTo(c.score * P.outside, 3) }
        return c
      }
    }
  }

  /// `auto_band.band`: the far band (y0, y1, 0..1) from a first path over the frames' own candidates. `width`: the
  /// analysed frame's width in px (the candidates' boxes are measured in it).
  public static func band(trusted tr: [BallXY?], grid: [[BallCandidate]?], width W: Double,
                          params P: BallTennisParams = BallTennisParams()) -> (y0: Double, y1: Double) {
    var ys: [Double] = []
    for k in tr.indices {
      guard let p = tr[k], k < grid.count, let f = grid[k], !f.isEmpty else { continue }
      var z = f[0]
      for c in f.dropFirst() where abs(c.cx - p.x) + abs(c.cy - p.y) < abs(z.cx - p.x) + abs(z.cy - p.y) { z = c }
      if abs(z.cx - p.x) + abs(z.cy - p.y) < 0.01 && z.width * W < P.smallPx { ys.append(p.y) }
    }
    var y0 = P.fallback[0], y1 = P.fallback[1]
    if ys.count >= P.minSmall {
      y0 = max(0, BallPlayers.percentile(ys, 2) - P.padTop)
      y1 = min(1, BallPlayers.percentile(ys, 98) + P.padBottom)
    }
    return (y0, min(y1, y0 + P.cap))
  }

  /// The model's regions over the band enlarged `zoom` times (`zoom_detect.py`): `side` px squares of the enlarged
  /// band, left to right, top to bottom (`ball_detect.tiles`), as regions of the analysed frame (W × H px).
  public static func zoomRegions(width W: Int, height H: Int, band: (y0: Double, y1: Double), zoom Z: Double,
                                 side: Int) -> [BallDetect.Region] {
    let a = Int(band.y0 * Double(H)), b = Int(band.y1 * Double(H))
    guard b > a, Z > 0 else { return [] }
    let bw = Int((Double(W) * Z).rounded()), bh = Int((Double(b - a) * Z).rounded())
    var out: [BallDetect.Region] = []
    for y in BallDetect.starts(bh, tile: side) {
      for x in BallDetect.starts(bw, tile: side) {
        out.append(BallDetect.Region(x0: Int((Double(x) / Z).rounded()), y0: a + Int((Double(y) / Z).rounded()),
                                     scale: Z))
      }
    }
    return out
  }

  /// The frame's candidates with the band's: one NMS over both (frame px), rounded as stored.
  public static func merged(_ base: [BallCandidate], zoomed: [BallCandidate], width W: Int,
                            height H: Int) -> [BallCandidate] {
    if zoomed.isEmpty { return base }
    let w = Double(W), h = Double(H)
    let boxes = (base + zoomed).map {
      BallDetect.Box(cx: $0.cx * w, cy: $0.cy * h, w: $0.width * w, h: $0.height * h, score: $0.score)
    }
    return BallDetect.frameCandidates(boxes, width: W, height: H)
  }

  /// The trusted points of a first path (the Viterbi without the motion model, gaps left empty): the far band and the
  /// court's centre read it (the lab's `tcam.path` with the base numbers).
  public static func firstPath(grid: [[BallCandidate]?], width W: Double, height H: Double, step: Int,
                               params: BallPathParams, stale: [[BallCandidate]?] = []) -> [BallXY?] {
    var first = params
    first.dp = 1
    first.fill = false
    return BallTrust.trusted(BallPath.track(frames: grid, width: W, height: H, step: step, params: first, stale: stale),
                             width: W, height: H)
  }

  /// Path → trusted for one grid: a first path gives the court's centre, the candidates outside the main court are
  /// weakened, then the sport's path.
  public static func path(grid: [[BallCandidate]?], width W: Double, height H: Double, step: Int,
                          params: BallPathParams, near: [[Double]?], tennis T: BallTennisParams,
                          stale: [[BallCandidate]?] = []) -> (path: [BallPoint?], trusted: [BallXY?]) {
    let tr1 = firstPath(grid: grid, width: W, height: H, step: step, params: params, stale: stale)
    let gated = gate(grid, courtX: courtX(tr1), near: near, params: T)
    let p = BallPath.track(frames: gated, width: W, height: H, step: step, params: params, stale: stale)
    return (p, BallTrust.trusted(p, width: W, height: H))
  }

  /// The two cameras (`tcam.run`, app=1): the target is the ball (gaps up to the camera's bridge as a straight line,
  /// longer ones held; before the first ball, the near player), kept within the dead zone by the camera's smooth path.
  /// `keep`: the câmera de tênis — the band also keeps the near player whole where it can. `playEnd`: the last row of
  /// play (`BallCamera.playEnd`): a calm end after it.
  public static func rects(trusted tr: [BallXY?], near: [[Double]?], width W: Double, height H: Double,
                           camera: BallCameraParams, keep: Bool, tennis T: BallTennisParams,
                           playEnd: Int? = nil) -> [[Double]] {
    let n = tr.count
    if n == 0 { return [] }
    let w = min(1.0, (9.0 / 16.0) * H / W), h = min(1.0, (16.0 / 9.0) * W / H)
    // the near player's x, gaps filled (`tcam.fill`), 0.5 without one
    let filled = held(near.map { $0.map { [$0[0]] } }).map { $0?[0] ?? 0.5 }
    let nx = (0..<n).map { $0 < filled.count ? filled[$0] : 0.5 }
    let today = nx.map { [$0 - w / 2, (1 - h) / 2, w, h] }
    var bounds: [[Double]?]? = nil
    if keep {
      bounds = (0..<n).map { k -> [Double]? in
        guard k < near.count, let b = near[k] else { return nil }
        let bl = b[0] - b[2] / 2, br = b[0] + b[2] / 2
        let lo = bl + 1.0 * b[2] - w / 2 + T.keepPad, hi = br - 1.0 * b[2] + w / 2 - T.keepPad
        return lo <= hi ? [lo, hi] : nil
      }
    }
    return BallCamera.rects(ball: tr, today: today, width: W, height: H, zoom: 1, params: camera, center: nx,
                            keep: bounds, playEnd: playEnd)
  }
}
