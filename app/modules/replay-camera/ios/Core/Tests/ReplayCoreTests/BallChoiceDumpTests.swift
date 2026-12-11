import Foundation
import XCTest
@testable import ReplayCore

/// Lab check (2026-12-10): with BALL_CHOICE_DUMP=<in.json>, runs basketball's package on the lab's inputs and writes
/// the steps next to it (<in>.out.json) for `pacote_confere.py`. Without it, nothing runs.
final class BallChoiceDumpTests: XCTestCase {
  func testDump() throws {
    guard let p = ProcessInfo.processInfo.environment["BALL_CHOICE_DUMP"] else { return }
    let obj = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: p))) as! [String: Any]
    let W = (obj["W"] as! NSNumber).doubleValue, H = (obj["H"] as! NSNumber).doubleValue
    let grid: [[BallCandidate]?] = (obj["frames"] as! [Any]).map { f in
      guard let rows = f as? [[Any]] else { return nil }
      return rows.map { v in
        var c = BallCandidate(cx: (v[0] as! NSNumber).doubleValue, cy: (v[1] as! NSNumber).doubleValue,
                              width: (v[2] as! NSNumber).doubleValue, height: (v[3] as! NSNumber).doubleValue,
                              score: (v[4] as! NSNumber).doubleValue)
        if v.count > 5, let ab = v[5] as? [NSNumber] { c.ab = ab.map { $0.doubleValue } }
        return c
      }
    }
    let people = (obj["people"] as! [[[NSNumber]]]).map { $0.map { $0.map { $0.doubleValue } } }
    let today = (obj["today"] as! [[NSNumber]]).map { $0.map { $0.doubleValue } }
    let native = (obj["native"] as! [[NSNumber]]).map { $0.map { $0.doubleValue } }
    BallFraming.debug = [:]
    let r = BallFraming.compute(grid: grid, width: W, height: H, today: today, native: native, sport: .basketball,
                                people: people)
    var out = BallFraming.debug ?? [:]
    out["rects"] = r.rects
    BallFraming.debug = nil
    try JSONSerialization.data(withJSONObject: out).write(to: URL(fileURLWithPath: p + ".out.json"))
  }
}
