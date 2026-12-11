import Foundation

/// Basketball's ball choice of the lab's chosen package (2026-12-10, "novo + mão + duas bolas + firme + cor + antecipa";
/// docs/modelos/bola-basquete/plano-detector.md, porte-app.md). Each step is the lab's `escolha.py` / `avalia.py`
/// function of the same name, in the order the lab runs them:
///
///   colour → two balls → path → trusted (+ firm pieces) → main play + floor → retrack → held ball → lead → camera
///
/// People rows are the Jogadores file's boxes (x, y, width, height, 0..1, top-left), one row per 100 ms frame.
public struct BallChoiceParams: Equatable {
  /// The ball verifier rescores every candidate before anything else (`ball_verifier_basket_v1`, floor 0.2).
  public var verifier = true
  /// Colour of the recording's ball (`cor`): the median Lab a/b of the candidates scoring ≥ `colorRef` in the first
  /// `colorSeconds`; a candidate farther than `colorDist` from it scores × `colorWeight`. 0 = off.
  public var colorDist = 25.0
  public var colorSeconds = 3.0
  public var colorRef = 0.8
  public var colorWeight = 0.3
  /// Two balls (`duas`, mode "grande"): on a frame with 2+ candidates scoring ≥ `twoScore` more than 0.1 apart, a
  /// candidate whose people mass (sum of box heights² within 0.15 in x over ±0.5 s) is under `twoFrac` of the largest
  /// scores × `twoWeight`. 0 = off.
  public var twoScore = 0.6
  public var twoFrac = 0.2
  public var twoWeight = 0.3
  /// Firm pieces (`conf`): a piece of the path (≥ 3 points, steps ≤ the jump limit) with a mean score ≥ `firm` is
  /// trusted even where the jump or still filters dropped it (still pieces only on a person). 0 = off.
  public var firm = 0.4
  /// "Jogada principal", "chão" and the path made again without the candidates they dropped (`retrack`).
  public var mainPlay = true
  public var floor = true
  public var retrack = true
  /// Held ball (`segura` and its options): where nothing trusted is followed, a chain of strong candidates in reach
  /// of a person (mean score ≥ `hold`, ≥ 1 s, unique at its time, not in one place on ≥ `holdFixed` of the clip) is
  /// followed. 0 = off.
  public var hold = 0.7
  public var holdWeak = 0.3
  public var holdFixed = 0.7
  /// Lead (`antecipa`): the camera's target goes `leadShare` of the way to where the ball is `lead` frames later.
  public var lead = 3
  public var leadShare = 0.2
  public init() {}
  public static var basketball: BallChoiceParams { BallChoiceParams() }
}

public enum BallChoice {
  // MARK: colour

  /// The recording's ball colour (median a, median b as the lab takes them: the upper middle of the sorted values) from
  /// the candidates that carry one; nil under 3 of them.
  public static func ballColor(_ grid: [[BallCandidate]?], params P: BallChoiceParams) -> (Double, Double)? {
    var ref: [[Double]] = []
    let rows = P.colorSeconds > 0 ? min(grid.count, Int(P.colorSeconds * 10)) : grid.count
    for k in 0..<rows {
      for c in grid[k] ?? [] where c.score >= P.colorRef { if let ab = c.ab { ref.append(ab) } }
    }
    guard ref.count >= 3 else { return nil }
    let a = ref.map { $0[0] }.sorted(), b = ref.map { $0[1] }.sorted()
    return (a[a.count / 2], b[b.count / 2])
  }

  public static func color(_ grid: [[BallCandidate]?], params P: BallChoiceParams) -> [[BallCandidate]?] {
    guard P.colorDist > 0, let (a0, b0) = ballColor(grid, params: P) else { return grid }
    return grid.map { fr in
      fr.map { cs in
        cs.map { c in
          // the lab measured the colour of candidates scoring ≥ 0.2 only (`cor_cache.py`)
          guard c.score >= 0.2, let ab = c.ab, hypot(ab[0] - a0, ab[1] - b0) > P.colorDist else { return c }
          var d = c
          d.score *= P.colorWeight
          return d
        }
      }
    }
  }

  // MARK: two balls

  public static func twoBalls(_ grid: [[BallCandidate]?], people: [[[Double]]],
                              params P: BallChoiceParams) -> [[BallCandidate]?] {
    guard P.twoScore > 0 else { return grid }
    let n = grid.count
    func row(_ k: Int) -> [[Double]] { k >= 0 && k < people.count ? people[k] : [] }
    return (0..<n).map { k in
      guard let fr = grid[k] else { return nil }
      let strong = fr.indices.filter { fr[$0].score >= P.twoScore }
      guard strong.count >= 2 else { return fr }
      var far = 0.0
      for i in strong { for j in strong { far = max(far, hypot(fr[i].cx - fr[j].cx, fr[i].cy - fr[j].cy)) } }
      guard far > 0.1 else { return fr }
      // the lab's gate: a main group (3+ people close in x) on fewer than 3 of the frames ±1 s leaves the frame alone;
      // none at all counts as a wide play
      let groups = (max(0, k - 10)...(k + 10)).filter { BallPlay.mainGroup(row($0)) != nil }.count
      guard groups == 0 || groups >= 3 else { return fr }
      func mass(_ c: BallCandidate) -> Double {
        var s = 0.0
        for q in max(0, k - 5)...(k + 5) {
          for b in row(q) where b.count == 4 && abs(b[0] + b[2] / 2 - c.cx) <= 0.15 { s += b[3] * b[3] }
        }
        return s
      }
      let ms = strong.map { mass(fr[$0]) }
      let top = ms.max() ?? 0
      guard top > 0 else { return fr }
      var out = fr
      for (i, m) in zip(strong, ms) where m < P.twoFrac * top { out[i].score *= P.twoWeight }
      return out
    }
  }

  // MARK: firm pieces

  /// The trusted points plus the firm pieces of `path` (`trusted_conf`). `centre`: people rows in the centre format
  /// (cx, cy, w, h) the lab's path code uses.
  public static func firm(_ trusted: [BallXY?], path: [BallPoint?], centre: [[[Double]]], width W: Double,
                          height H: Double, trust T: BallTrustParams = BallTrustParams(),
                          params P: BallChoiceParams) -> [BallXY?] {
    guard P.firm > 0 else { return trusted }
    let n = trusted.count, L = max(W, H)
    let pts: [BallPoint?] = (0..<n).map { i in
      guard i < path.count, let p = path[i], max(p.width * W, p.height * H) <= T.boxMaxFrac * L else { return nil }
      return p
    }
    func d(_ a: BallPoint, _ b: BallPoint) -> Double { hypot((a.cx - b.cx) * W, (a.cy - b.cy) * H) / L }
    var res = trusted
    var i = 0
    while i < n {
      guard let first = pts[i] else { i += 1; continue }
      var j = i
      while j + 1 < n, let a = pts[j], let b = pts[j + 1], d(b, a) <= T.jumpFrac { j += 1 }
      let seg = Array(i...j)
      if seg.count >= 3 && seg.map({ pts[$0]!.score }).reduce(0, +) / Double(seg.count) >= P.firm {
        let spread = seg.map { d(pts[$0]!, first) }.max() ?? 0
        for k in seg where res[k] == nil {
          let p = pts[k]!
          if spread >= 0.03 || onPerson(p.cx, p.cy, k < centre.count ? centre[k] : []) { res[k] = BallXY(x: p.cx, y: p.cy) }
        }
      }
      i = j + 1
    }
    return res
  }

  /// On a person, above the bottom 15% (the feet): centre-format boxes.
  static func onPerson(_ x: Double, _ y: Double, _ rows: [[Double]]) -> Bool {
    rows.contains { b in abs(x - b[0]) <= b[2] / 2 && b[1] - b[3] / 2 <= y && y <= b[1] + 0.35 * b[3] }
  }

  /// In a person's reach: half a width to each side, a quarter of the height above, down to the feet (centre format).
  static func inReach(_ x: Double, _ y: Double, _ rows: [[Double]]) -> Bool {
    rows.contains { b in abs(x - b[0]) <= b[2] && b[1] - 0.75 * b[3] <= y && y <= b[1] + 0.55 * b[3] }
  }

  // MARK: retrack

  /// The grid without the candidates of the points the rules dropped (`trusted` set, `followed` not): within 4% of the
  /// long side, on the frame and its neighbours; a frame left empty is no longer an analysed frame (the lab's `or None`).
  public static func withoutDropped(_ grid: [[BallCandidate]?], trusted: [BallXY?], followed: [BallXY?],
                                    width W: Double, height H: Double) -> [[BallCandidate]?] {
    var g = grid
    let R = 0.04 * max(W, H)
    for k in trusted.indices {
      guard let a = trusted[k], k >= followed.count || followed[k] == nil else { continue }
      for j in (k - 1)...(k + 1) where j >= 0 && j < g.count {
        guard let fr = g[j], !fr.isEmpty else { continue }
        let kept = fr.filter { hypot(($0.cx - a.x) * W, ($0.cy - a.y) * H) > R }
        g[j] = kept.isEmpty ? nil : kept
      }
    }
    return g
  }

  // MARK: held ball

  /// `reserva`, applied last (after main play, floor and retrack). `frames`: the grid the path was made from, before the
  /// colour and two-ball weights; `path`: its points (their scores say where the followed ball is weak).
  public static func hold(_ followed: [BallXY?], path: [BallPoint?], frames: [[BallCandidate]?],
                          centre: [[[Double]]], width W: Double, height H: Double,
                          params P: BallChoiceParams) -> [BallXY?] {
    guard P.hold > 0 else { return followed }
    let n = followed.count, L = max(W, H), S = P.hold
    func d(_ a: BallCandidate, _ b: BallCandidate) -> Double { hypot((a.cx - b.cx) * W, (a.cy - b.cy) * H) / L }
    func row(_ k: Int) -> [[Double]] { k < centre.count ? centre[k] : [] }
    // chains of strong candidates linked closely (≤ 0.03 of the long side per 100 ms, holes up to 0.6 s)
    var chains: [[(k: Int, c: BallCandidate)]] = []
    for k in 0..<min(n, frames.count) {
      for c in frames[k] ?? [] {
        if c.score < 0.8 * S || max(c.width * W, c.height * H) > 0.06 * L || !inReach(c.cx, c.cy, row(k)) { continue }
        var best: Int? = nil
        var bestD = Double.infinity
        for (i, t) in chains.enumerated() {
          let last = t[t.count - 1], gap = k - last.k
          let dd = d(c, last.c)
          if gap > 0 && gap <= 6 && dd <= 0.03 * Double(gap) && dd < bestD { best = i; bestD = dd }
        }
        if let i = best { chains[i].append((k, c)) } else { chains.append([(k, c)]) }
      }
    }
    chains = chains.filter { t in
      t[t.count - 1].k - t[0].k >= 10 && t.map { $0.c.score }.reduce(0, +) / Double(t.count) >= S
    }
    if P.holdFixed > 0 {
      // a ball stuck or put away: in the same place (0.015) on ≥ holdFixed of the clip's analysed frames
      let an = (0..<min(n, frames.count)).filter { frames[$0] != nil }
      chains = chains.filter { t in
        let mid = t[t.count / 2].c
        let hits = an.filter { k in (frames[k] ?? []).contains { d($0, mid) <= 0.015 } }.count
        return Double(hits) < P.holdFixed * Double(an.count)
      }
    }
    // good: something trusted is followed and the path around it is not weak
    let good: [Bool] = (0..<n).map { i in
      guard followed[i] != nil else { return false }
      let p = i < path.count ? path[i] : nil
      let near = (max(0, i - 5)..<min(n, i + 6)).compactMap { $0 < path.count ? path[$0]?.score : nil }
      return !(p != nil && !near.isEmpty && near.reduce(0, +) / Double(near.count) < P.holdWeak)
    }
    var out = followed
    let order = chains.indices.sorted { a, b in
      chains[a].map { $0.c.score }.reduce(0, +) < chains[b].map { $0.c.score }.reduce(0, +)
    }
    for ci in order {
      let t = chains[ci]
      let a = t[0].k, b = t[t.count - 1].k
      // unique: no other chain at the same time
      if chains.indices.contains(where: { $0 != ci && chains[$0][0].k < b && chains[$0][chains[$0].count - 1].k > a }) {
        continue
      }
      for k in a...b where !good[k] {
        out[k] = interp(t, at: k)
      }
    }
    return out
  }

  /// numpy.interp over the chain's frames, x and y.
  static func interp(_ t: [(k: Int, c: BallCandidate)], at k: Int) -> BallXY {
    if k <= t[0].k { return BallXY(x: t[0].c.cx, y: t[0].c.cy) }
    for i in 1..<t.count where k <= t[i].k {
      let a = t[i - 1], b = t[i]
      if b.k == a.k { return BallXY(x: b.c.cx, y: b.c.cy) }
      let f = Double(k - a.k) / Double(b.k - a.k)
      return BallXY(x: a.c.cx + (b.c.cx - a.c.cx) * f, y: a.c.cy + (b.c.cy - a.c.cy) * f)
    }
    let l = t[t.count - 1].c
    return BallXY(x: l.cx, y: l.cy)
  }

  // MARK: lead

  /// The camera's target: `leadShare` of the way to the ball `lead` frames later (the whole clip is analysed first).
  public static func lead(_ followed: [BallXY?], params P: BallChoiceParams) -> [BallXY?] {
    guard P.lead > 0, P.leadShare > 0 else { return followed }
    let g = P.leadShare
    return followed.indices.map { k in
      guard let p = followed[k] else { return nil }
      guard k + P.lead < followed.count, let q = followed[k + P.lead] else { return p }
      return BallXY(x: (1 - g) * p.x + g * q.x, y: (1 - g) * p.y + g * q.y)
    }
  }

  /// Top-left people rows to the centre format of the lab's path code (`ball_parity.people_fixture`).
  public static func centre(_ people: [[[Double]]]) -> [[[Double]]] {
    people.map { row in row.filter { $0.count == 4 }.map { [$0[0] + $0[2] / 2, $0[1] + $0[3] / 2, $0[2], $0[3]] } }
  }
}
