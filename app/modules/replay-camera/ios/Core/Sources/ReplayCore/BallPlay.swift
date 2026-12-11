import Foundation

/// Basketball's "jogada principal" and "chão" rules (lab `avalia.py` `keep_main_play`, `drop_floor_ball`, 2026-12-08),
/// moved here from the Reprize Studio's `BallMainPlay` (the same code) so the phone runs them too (`BallChoice`,
/// 2026-12-10). A piece of the followed path that jumps far to a player alone away from the main group is dropped;
/// a slow piece (lying or rolling) away from the moving people and in nobody's hands is dropped when another ball is
/// possible in the play. People rows: the Jogadores file's boxes (x, y, width, height, top-left).
public enum BallPlay {
  static let gap = 0.12, margin = 0.08, near = 0.12, jump = 0.3, solo = 0.2, win = 10, hole = 2
  static let vmax = 0.012, floorShare = 0.6, altShare = 0.3, altScore = 0.1, minRun = 5, stillWin = 15

  /// The points of `tr` (x, y 0..1 per 100 ms frame) the rule drops (the rest nil).
  public static func drop(_ tr: [[Double]?], people: [[[Double]]]) -> [[Double]?] {
    let n = tr.count
    let groups: [(Double, Double)?] = (0..<n).map { $0 < people.count ? mainGroup(people[$0]) : nil }
    func outside(_ k: Int, _ x: Double) -> Bool {
      let gs = groups[max(0, k - win)..<min(n, k + win + 1)].compactMap { $0 }
      if gs.count < 3 { return false }
      let x0 = median(gs.map { $0.0 }), x1 = median(gs.map { $0.1 })
      if x >= x0 - margin && x <= x1 + margin { return false }
      let cs = (k < people.count ? people[k] : []).map { $0[0] + $0[2] / 2 }
      guard let c = cs.min(by: { abs($0 - x) < abs($1 - x) }), abs(c - x) <= near else { return false }
      return !cs.contains { $0 != c && abs($0 - c) < solo }
    }
    var runs: [[Int]] = [], cur: [Int] = [], last = -99
    for k in 0..<n where tr[k] != nil {
      if !cur.isEmpty && k - last > hole + 1 { runs.append(cur); cur = [] }
      cur.append(k); last = k
    }
    if !cur.isEmpty { runs.append(cur) }
    var out = [[Double]?](repeating: nil, count: n)
    var prevEnd: [Double]? = nil
    for run in runs {
      let start = tr[run[0]]!
      let jumped = prevEnd.map { abs(start[0] - $0[0]) > jump } ?? false
      if jumped && Double(run.filter { outside($0, tr[$0]![0]) }.count) >= 0.5 * Double(run.count) {
        for k in run { out[k] = tr[k] }
        continue
      }
      prevEnd = tr[run.last!]
    }
    return out
  }

  /// The points of `tr` the "chão" rule drops (the rest nil).
  public static func dropFloor(_ tr: [[Double]?], people: [[[Double]]], grid: [[BallCandidate]?]) -> [[Double]?] {
    let n = tr.count
    let moving = movingPeople(people)
    let groups: [(Double, Double)?] = (0..<n).map { $0 < moving.count ? mainGroup(moving[$0]) : nil }
    func span(_ k: Int) -> (Double, Double)? {
      let gs = groups[max(0, k - win)..<min(n, k + win + 1)].compactMap { $0 }
      if gs.count < 3 { return nil }
      return (median(gs.map { $0.0 }) - margin, median(gs.map { $0.1 }) + margin)
    }
    func off(_ k: Int, _ p: [Double]) -> Bool {
      guard let sp = span(k), p[0] < sp.0 || p[0] > sp.1 else { return false }
      return !(k < people.count ? people[k] : []).contains { b in
        p[0] >= b[0] && p[0] <= b[0] + b[2] && p[1] >= b[1] && p[1] <= b[1] + 0.85 * b[3]
      }
    }
    func other(_ run: [Int]) -> Bool {
      var seen = 0, hit = 0
      for k in run {
        guard k < grid.count, let fr = grid[k] else { continue }
        seen += 1
        if let sp = span(k), fr.contains(where: { $0.score >= altScore && $0.cx >= sp.0 && $0.cx <= sp.1 }) { hit += 1 }
      }
      return seen > 0 && Double(hit) >= altShare * Double(seen)
    }
    var runs: [[Int]] = [], cur: [Int] = [], last = -99
    for k in 0..<n where tr[k] != nil {
      if !cur.isEmpty && k - last > hole + 1 { runs.append(cur); cur = [] }
      cur.append(k); last = k
    }
    if !cur.isEmpty { runs.append(cur) }
    var out = [[Double]?](repeating: nil, count: n)
    for run in runs where run.count >= minRun {
      let steps = zip(run, run.dropFirst()).map { a, b in
        hypot(tr[b]![0] - tr[a]![0], tr[b]![1] - tr[a]![1]) / Double(b - a)
      }
      guard median(steps) < vmax, other(run),
            Double(run.filter { off($0, tr[$0]!) }.count) >= floorShare * Double(run.count) else { continue }
      for k in run { out[k] = tr[k] }
    }
    return out
  }

  /// Per row, only the people who move: a box seen the same (IoU ≥ 0.5) `stillWin` rows before AND after is dropped.
  static func movingPeople(_ people: [[[Double]]]) -> [[[Double]]] {
    func iou(_ a: [Double], _ b: [Double]) -> Double {
      let ix = max(0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]))
      let iy = max(0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
      let u = a[2] * a[3] + b[2] * b[3] - ix * iy
      return u > 0 ? ix * iy / u : 0
    }
    func seen(_ b: [Double], _ j: Int) -> Bool {
      for jj in (j - 1)...(j + 1) where jj >= 0 && jj < people.count {
        if people[jj].contains(where: { iou(b, $0) >= 0.5 }) { return true }
      }
      return false
    }
    return people.indices.map { k in people[k].filter { !(seen($0, k - stillWin) && seen($0, k + stillWin)) } }
  }

  /// (x0, x1) of the largest group of people in x (centres, neighbours within `gap`), none under 3 people.
  static func mainGroup(_ row: [[Double]]) -> (Double, Double)? {
    let xs = row.filter { $0.count == 4 }.map { $0[0] + $0[2] / 2 }.sorted()
    guard xs.count >= 3 else { return nil }
    var best = (xs[0], xs[0], 1), cur = [xs[0]]
    for x in xs.dropFirst() {
      cur = x - cur.last! < gap ? cur + [x] : [x]
      if cur.count > best.2 { best = (cur.first!, cur.last!, cur.count) }
    }
    return best.2 >= 3 ? (best.0, best.1) : nil
  }

  static func median(_ v: [Double]) -> Double {
    let s = v.sorted(), m = s.count / 2
    return s.count % 2 == 1 ? s[m] : (s[m - 1] + s[m]) / 2
  }
}
