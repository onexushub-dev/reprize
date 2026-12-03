import Foundation

/// The 9:16 camera that follows the ball: the lab's story camera C (`story.camera`, test 31) — a dead zone of ±10% of
/// the crop around the ball sideways, the ball kept between 15% from the top and 10% from the bottom, a smooth path
/// (first and second differences penalised), and today's Modo Foco framing where the ball is not seen.
/// Rects are x, y, width, height, 0..1 of the upright video, one per 100 ms frame.
public struct BallCameraParams: Equatable {
  public var deadZone = 0.10
  public var smoothA = 3.0
  public var smoothB = 300.0
  /// Weight of the "keep the ball in the band" pull on frames without the ball (held / bridged x).
  public var weightNoBall = 0.2
  /// Vertical pull towards today's framing.
  public var anchorY = 0.05
  public var top = 0.15
  public var bottom = 0.10
  /// Gaps up to this many frames are bridged with a straight line.
  public var bridge = 10
  /// The end of the clip (2026-12-01, every sport; the lab's `calm_end.py`): the play ends at the last analysed picture
  /// where the ball is seen moving (seen there and in the analysed picture before, `calmMove` of the height apart or
  /// more). With `calmTail` rows or more left after it, the camera holds the x it had there for `calmHold` rows, then
  /// glides `calmPull` of the way toward the picture's centre over `calmDrift` rows (smoothstep), without a dead zone:
  /// a ball held, rolling or another court's is not followed once the play is over.
  public var calmMove = 0.02
  public var calmTail = 10
  public var calmHold = 5
  public var calmDrift = 40
  public var calmPull = 0.5
  /// 2026-12-02 (Victor): the calm end starts no earlier than `calmLast` rows (2 s) before the clip's end (a rally the
  /// tracker lost earlier keeps its camera), and only when the camera jolts there: its centre moves `calmJolt` of the
  /// crop's width or more within `calmJoltWindow` rows (0.5 s) after that row (`calm_end.jolt` / `calm_path`).
  public var calmLast = 20
  public var calmJoltWindow = 5
  public var calmJolt = 0.20
  /// 2026-12-03 (Victor, IMG_3187: a clip saved seconds after the point, the camera went to the next court): dead time.
  /// `deadWait` rows after a row of play (the ball seen moving, as `playEnd`) with no play since, the camera glides to
  /// `deadCentre` over `deadDrift` rows (smoothstep) and stays there until `deadLead` rows before the next row of play
  /// (`calm_end.DEAD`). After the first stretch of play (rows of play `deadSplit` rows apart or less), a stretch
  /// shorter than `deadMinPlay` rows that reaches the side edge of the picture (x within `deadEdge`) is not play (a ball
  /// tossed to a player at the fence). Beach tennis only.
  public var deadTime = false
  public var deadWait = 20
  public var deadDrift = 20
  public var deadLead = 5
  public var deadCentre = 0.5
  public var deadSplit = 10
  public var deadMinPlay = 25
  public var deadEdge = 0.08
  public init() {}

  /// Basketball (test 50): the beach tennis speed — on a long pass the calmer camera C reached the receiver late; never
  /// worse on the 32 labelled basketball clips (ball in crop 96.6 -> 97.3%, after passes 92.2 -> 93.9%).
  public static var basketball: BallCameraParams {
    var p = BallCameraParams()
    p.smoothA = 1
    p.smoothB = 100
    return p
  }

  /// Beach tennis (test 49b): a faster camera (the ball crosses the court fast; a calmer one cuts the hitter more).
  /// Test 52 (diagonal views: the near player attacking was cut): faster again, a 0.3, b 30 (labelled hits: hitter whole
  /// 79 -> 87%, ball in crop unchanged).
  public static var beachTennis: BallCameraParams {
    var p = BallCameraParams()
    p.smoothA = 0.3
    p.smoothB = 30
    p.deadTime = true
    return p
  }
}

public enum BallCamera {
  /// `ball`: trusted points; `today`: today's 9:16 Modo Foco rects (same frames); `width`, `height`: the upright video.
  /// `aim`: the target x per frame instead of the ball's (test 49b: between the ball and the hitter; nil = the ball).
  /// `center`: the x where there is no target yet, instead of today's framing (tennis: the near player). `keep`: per
  /// frame, the range [lo, hi] the crop's centre x should stay in (tennis' Jogadores: the near player whole), nil = free;
  /// where it does not meet the dead zone, the target clipped to it (`tcam.run`, near_target).
  public static func rects(ball: [BallXY?], today: [[Double]], width W: Double, height H: Double, zoom: Double,
                           params P: BallCameraParams = BallCameraParams(), aim: [Double?]? = nil,
                           center: [Double]? = nil, keep: [[Double]?]? = nil, playEnd: Int? = nil,
                           dead: [[Int]] = []) -> [[Double]] {
    let n = ball.count
    let wmax = min(1.0, (9.0 / 16.0) * H / W)
    let hmax = min(1.0, (16.0 / 9.0) * W / H)
    let w = wmax / zoom, h = hmax / zoom
    let cx0 = center ?? (0..<n).map { today[$0][0] + today[$0][2] / 2 }
    let cy0 = (0..<n).map { today[$0][1] + today[$0][3] / 2 }
    var cx: [Double]
    if w < 0.999 {
      let tx = targetX(aim ?? ball.map { $0.map { $0.x } }, fallback: cx0, bridge: P.bridge)
      var wt = ball.map { $0 == nil ? P.weightNoBall : 1.0 }
      var lo = tx.map { $0 - P.deadZone * w }, hi = tx.map { $0 + P.deadZone * w }
      if let kb = keep {
        for k in 0..<min(n, kb.count) {
          guard let r = kb[k] else { continue }
          var l2 = max(lo[k], r[0]), h2 = min(hi[k], r[1])
          if l2 > h2 {
            l2 = min(max(tx[k], r[0]), r[1])
            h2 = l2
          }
          lo[k] = l2
          hi[k] = h2
        }
      }
      // 2026-12-03: dead time, the camera glides to the centre (`deadSegments`)
      applyDead(lo: &lo, hi: &hi, weight: &wt, segments: dead, params: P)
      cx = bandPath(lo: lo, hi: hi, weight: wt, anchor: cx0, anchorWeight: 0, a: P.smoothA, b: P.smoothB)
      if let L = playEnd, L >= 0, L < n - 1, jolt(cx, from: L, cropWidth: w, window: P.calmJoltWindow) >= P.calmJolt {
        // the end of the clip jolts: held, then a glide toward the centre (`calm_end.calm_path`)
        let x0 = (lo[L] + hi[L]) / 2
        for k in (L + 1)..<n {
          let u = min(1, max(0, Double(k - L - P.calmHold) / Double(P.calmDrift)))
          let x = x0 + P.calmPull * (0.5 - x0) * (u * u * (3 - 2 * u))
          lo[k] = x
          hi[k] = x
          wt[k] = 1
        }
        // the dead time stays (its own glide is not a jolt to undo)
        applyDead(lo: &lo, hi: &hi, weight: &wt, segments: dead, params: P)
        cx = bandPath(lo: lo, hi: hi, weight: wt, anchor: cx0, anchorWeight: 0, a: P.smoothA, b: P.smoothB)
      }
    } else {
      cx = [Double](repeating: 0.5, count: n)
    }
    var cy: [Double]
    if h < 0.999 {
      let by = bridged(ball.map { $0.map { $0.y } }, gap: P.bridge)
      let lo = by.map { v in v.map { $0 - (0.5 - P.bottom) * h } ?? -Double.infinity }
      let hi = by.map { v in v.map { $0 + (0.5 - P.top) * h } ?? Double.infinity }
      cy = bandPath(lo: lo, hi: hi, weight: [Double](repeating: 1, count: n), anchor: cy0, anchorWeight: P.anchorY,
                    a: P.smoothA, b: P.smoothB)
    } else {
      cy = [Double](repeating: 0.5, count: n)
    }
    return (0..<n).map { i in
      let x = min(max(cx[i], w / 2), 1 - w / 2) - w / 2
      let y = min(max(cy[i], h / 2), 1 - h / 2) - h / 2
      return [x, y, w, h]
    }
  }

  /// `calm_end.play_end`: where the calm end may start — the last row where the ball is seen moving — one of the analysed picture's own candidates
  /// (not bridged or filled) there and `step` rows before, `calmMove` of the height apart or more (x scaled by the
  /// width / height), or `calmLast` rows before the end when later; nil when there is none or fewer than `calmTail`
  /// rows are left after it. `grid`: the candidates
  /// per row (nil = not analysed).
  public static func playEnd(ball: [BallXY?], grid: [[BallCandidate]?], width W: Double, height H: Double, step: Int,
                             params P: BallCameraParams) -> Int? {
    let n = ball.count
    func real(_ k: Int) -> Bool {
      guard k < grid.count, let p = ball[k], let f = grid[k], !f.isEmpty else { return false }
      return f.contains { abs($0.cx - p.x) + abs($0.cy - p.y) < 1e-4 }
    }
    var last: Int? = nil
    if step > 0 && n > step {
      for k in step..<n where real(k) && real(k - step) {
        let dx = (ball[k]!.x - ball[k - step]!.x) * W / H, dy = ball[k]!.y - ball[k - step]!.y
        if (dx * dx + dy * dy).squareRoot() >= P.calmMove { last = k }
      }
    }
    guard let l = last, n - 1 - l >= P.calmTail else { return nil }
    return max(l, n - 1 - P.calmLast)
  }

  /// `calm_end.live_rows`: the rows where the ball is seen moving — one of the analysed picture's own candidates there
  /// and `step` rows before, `calmMove` of the height apart or more (x scaled by the width / height).
  static func liveRows(ball: [BallXY?], grid: [[BallCandidate]?], width W: Double, height H: Double, step: Int,
                       params P: BallCameraParams) -> [Int] {
    let n = ball.count
    func real(_ k: Int) -> Bool {
      guard k < grid.count, let p = ball[k], let f = grid[k], !f.isEmpty else { return false }
      return f.contains { abs($0.cx - p.x) + abs($0.cy - p.y) < 1e-4 }
    }
    var out: [Int] = []
    if step > 0 && n > step {
      for k in step..<n where real(k) && real(k - step) {
        let dx = (ball[k]!.x - ball[k - step]!.x) * W / H, dy = ball[k]!.y - ball[k - step]!.y
        if (dx * dx + dy * dy).squareRoot() >= P.calmMove { out.append(k) }
      }
    }
    return out
  }

  /// `calm_end.play_rows`: the rows of play without the short stretches at the picture's side edge after the first.
  static func playRows(_ live: [Int], ball: [BallXY?], params P: BallCameraParams) -> [Int] {
    var runs: [[Int]] = []
    for k in live {
      if let last = runs.last?.last, k - last <= P.deadSplit { runs[runs.count - 1].append(k) } else { runs.append([k]) }
    }
    var out: [Int] = []
    for (i, r) in runs.enumerated() {
      let side = r.contains { ball[$0]!.x <= P.deadEdge || ball[$0]!.x >= 1 - P.deadEdge }
      if i == 0 || r.last! - r.first! >= P.deadMinPlay || !side { out += r }
    }
    return out
  }

  /// `calm_end.dead_segments`: [first, end) rows of dead time — from `deadWait` rows after a row of play to `deadLead`
  /// rows before the next one (or the clip's end); none before the first row of play. Empty unless `deadTime`.
  public static func deadSegments(ball: [BallXY?], grid: [[BallCandidate]?], width W: Double, height H: Double,
                                  step: Int, params P: BallCameraParams) -> [[Int]] {
    guard P.deadTime else { return [] }
    let n = ball.count
    let live = playRows(liveRows(ball: ball, grid: grid, width: W, height: H, step: step, params: P), ball: ball,
                        params: P)
    var out: [[Int]] = []
    for (i, a) in live.enumerated() {
      let s = a + P.deadWait
      let e = i + 1 < live.count ? live[i + 1] - P.deadLead : n
      if e - s >= 1 { out.append([s, e]) }
    }
    return out
  }

  /// `calm_end.apply_dead`: over each dead segment the band is a glide from where it was at its first row to
  /// `deadCentre`, weight 1.
  static func applyDead(lo: inout [Double], hi: inout [Double], weight wt: inout [Double], segments: [[Int]],
                        params P: BallCameraParams) {
    for seg in segments {
      let s = seg[0], e = min(seg[1], lo.count)
      guard s < e else { continue }
      let x0 = (lo[s] + hi[s]) / 2
      for k in s..<e {
        let u = min(1.0, Double(k - s) / Double(P.deadDrift))
        let x = x0 + (P.deadCentre - x0) * u * u * (3 - 2 * u)
        lo[k] = x
        hi[k] = x
        wt[k] = 1
      }
    }
  }

  /// `calm_end.jolt`: the biggest move of the path over `window` rows from row L on, in crop widths.
  static func jolt(_ x: [Double], from L: Int, cropWidth w: Double, window: Int) -> Double {
    let t = Array(x[L...])
    guard !t.isEmpty, w > 0 else { return 0 }
    if t.count <= window { return t.map { abs($0 - t[0]) }.max()! / w }
    var m = 0.0
    for k in 0..<(t.count - window) { m = max(m, abs(t[k + window] - t[k])) }
    return m / w
  }

  /// `sg_framing.target_x` "hold": the ball's x; gaps up to `bridge` frames as a straight line; longer gaps and the
  /// end hold the last x; before the first ball, the fallback.
  static func targetX(_ balls: [Double?], fallback: [Double], bridge: Int) -> [Double] {
    var x = fallback
    let idx = balls.indices.filter { balls[$0] != nil }
    for i in idx { x[i] = balls[i]! }
    for (a, b) in zip(idx, idx.dropFirst()) {
      let va = balls[a]!, vb = balls[b]!
      if b - a > 1 && b - a <= bridge {
        for k in (a + 1)..<b { x[k] = linspace(va, vb, count: b - a + 1, at: k - a) }
      } else if b - a > bridge {
        for k in (a + 1)..<b { x[k] = va }
      }
    }
    if let l = idx.last, l + 1 < x.count {
      for k in (l + 1)..<x.count { x[k] = balls[l]! }
    }
    return x
  }

  /// `sg_lazy3.bridged`: gaps up to `gap` frames filled by a straight line, nil elsewhere.
  static func bridged(_ vals: [Double?], gap: Int) -> [Double?] {
    var out = vals
    let idx = vals.indices.filter { vals[$0] != nil }
    for (p, q) in zip(idx, idx.dropFirst()) where q - p > 1 && q - p <= gap {
      for k in (p + 1)..<q { out[k] = linspace(vals[p]!, vals[q]!, count: q - p + 1, at: k - p) }
    }
    return out
  }

  /// numpy.linspace(a, b, count)[i]
  static func linspace(_ a: Double, _ b: Double, count: Int, at i: Int) -> Double {
    let div = Double(count - 1)
    if i == count - 1 { return b }
    return a + Double(i) * ((b - a) / div)
  }

  /// `sg_lazy3.band_path`: a smooth path c that stays inside [lo, hi] where it can — minimise
  /// Σ w·(c − clip(c))² over frames outside the band + a·|Δc|² + b·|Δ²c|² + wa·|c − anchor|², by repeated solves of the
  /// pentadiagonal system.
  static func bandPath(lo: [Double], hi: [Double], weight: [Double], anchor: [Double], anchorWeight wa: Double,
                       a: Double, b: Double, iters: Int = 40) -> [Double] {
    let n = lo.count
    if n == 0 { return [] }
    // R = a·D1ᵀD1 + b·D2ᵀD2 + (wa + 1e-6)·I as bands: d0 (diagonal), d1 (±1), d2 (±2)
    var d0 = [Double](repeating: wa + 1e-6, count: n)
    var d1 = [Double](repeating: 0, count: max(0, n - 1))
    var d2 = [Double](repeating: 0, count: max(0, n - 2))
    for i in 0..<(n - 1) { // D1 rows: e[i+1] − e[i]
      d0[i] += a; d0[i + 1] += a; d1[i] -= a
    }
    if n >= 3 {
      for i in 0..<(n - 2) { // D2 rows: e[i] − 2e[i+1] + e[i+2]
        d0[i] += b; d0[i + 1] += 4 * b; d0[i + 2] += b
        d1[i] -= 2 * b; d1[i + 1] -= 2 * b
        d2[i] += b
      }
    }
    let ra = wa + 1e-6
    var c = (0..<n).map { lo[$0].isFinite ? (lo[$0] + hi[$0]) / 2 : anchor[$0] }
    for _ in 0..<iters {
      var diag = d0
      var rhs = [Double](repeating: 0, count: n)
      for i in 0..<n {
        let out = c[i] < lo[i] || c[i] > hi[i]
        let y = min(max(c[i], lo[i]), hi[i])
        let wd = out ? weight[i] : 0
        diag[i] += wd
        rhs[i] = wd * (y.isFinite ? y : 0) + ra * anchor[i]
      }
      let next = solvePenta(diag: diag, off1: d1, off2: d2, rhs: rhs)
      var delta = 0.0
      for i in 0..<n { delta = max(delta, abs(next[i] - c[i])) }
      c = next
      if delta < 1e-5 { break }
    }
    return c
  }

  /// Symmetric pentadiagonal solve (Gaussian elimination without pivoting; the matrix is positive definite).
  static func solvePenta(diag: [Double], off1: [Double], off2: [Double], rhs: [Double]) -> [Double] {
    let n = diag.count
    // rows as bands: a[i][j] for column i + j − 2, j = 0...4
    var m = [[Double]](repeating: [0, 0, 0, 0, 0], count: n)
    var r = rhs
    for i in 0..<n {
      if i >= 2 { m[i][0] = off2[i - 2] }
      if i >= 1 { m[i][1] = off1[i - 1] }
      m[i][2] = diag[i]
      if i + 1 < n { m[i][3] = off1[i] }
      if i + 2 < n { m[i][4] = off2[i] }
    }
    for k in 0..<n {
      if k + 1 >= n { break }
      let piv = m[k][2]
      for i in (k + 1)...min(n - 1, k + 2) {
        let s = i - k // row i's band index for column k is 2 − s
        let f = m[i][2 - s] / piv
        if f == 0 { continue }
        for j in 0...2 where k + j < n { // columns k...k+2 of row k: band 2+j; of row i: band 2−s+j
          m[i][2 - s + j] -= f * m[k][2 + j]
        }
        r[i] -= f * r[k]
      }
    }
    var x = [Double](repeating: 0, count: n)
    for i in stride(from: n - 1, through: 0, by: -1) {
      var s = r[i]
      if i + 1 < n { s -= m[i][3] * x[i + 1] }
      if i + 2 < n { s -= m[i][4] * x[i + 2] }
      x[i] = s / m[i][2]
    }
    return x
  }
}
