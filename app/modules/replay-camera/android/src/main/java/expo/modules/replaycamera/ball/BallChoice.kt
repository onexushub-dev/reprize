package expo.modules.replaycamera.ball

import kotlin.math.abs
import kotlin.math.cbrt
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * Basketball's ball choice (2026-12-10, port of `BallChoice.swift`; the lab's `escolha.py` "novo + mão + duas bolas"
 * with firm pieces, colour and lead). Order: colour → two balls → path → trusted (+ firm pieces) → main play + floor →
 * held ball; then once more without the candidates the rules dropped (retrack), and the camera on the lead target.
 * People rows: the Jogadores file's boxes (x, y, width, height, 0..1, top-left), one row per 100 ms frame.
 */
data class BallChoiceParams(
  var verifier: Boolean = true,
  var colorDist: Double = 25.0,
  var colorSeconds: Double = 3.0,
  var colorRef: Double = 0.8,
  var colorWeight: Double = 0.3,
  var twoScore: Double = 0.6,
  var twoFrac: Double = 0.2,
  var twoWeight: Double = 0.3,
  var firm: Double = 0.4,
  var mainPlay: Boolean = true,
  var floor: Boolean = true,
  var retrack: Boolean = true,
  var hold: Double = 0.7,
  var holdWeak: Double = 0.3,
  var holdFixed: Double = 0.7,
  var lead: Int = 3,
  var leadShare: Double = 0.2,
) {
  companion object {
    val basketball: BallChoiceParams get() = BallChoiceParams()
  }
}

object BallChoice {
  private data class Chained(val k: Int, val c: BallCandidate)

  /** The recording's ball colour (the lab's medians: the upper middle of the sorted values); null under 3 references. */
  fun ballColor(grid: List<List<BallCandidate>?>, p: BallChoiceParams): Pair<Double, Double>? {
    val ref = ArrayList<List<Double>>()
    val rows = if (p.colorSeconds > 0) min(grid.size, (p.colorSeconds * 10).toInt()) else grid.size
    for (k in 0 until rows) for (c in grid[k] ?: emptyList()) if (c.score >= p.colorRef) c.ab?.let { ref.add(it) }
    if (ref.size < 3) return null
    val a = ref.map { it[0] }.sorted()
    val b = ref.map { it[1] }.sorted()
    return Pair(a[a.size / 2], b[b.size / 2])
  }

  fun color(grid: List<List<BallCandidate>?>, p: BallChoiceParams): List<List<BallCandidate>?> {
    if (p.colorDist <= 0) return grid
    val (a0, b0) = ballColor(grid, p) ?: return grid
    return grid.map { fr ->
      fr?.map { c ->
        val ab = c.ab
        // the lab measured the colour of candidates scoring ≥ 0.2 only (`cor_cache.py`)
        if (c.score >= 0.2 && ab != null && hypot(ab[0] - a0, ab[1] - b0) > p.colorDist) c.copy(score = c.score * p.colorWeight)
        else c
      }
    }
  }

  fun twoBalls(grid: List<List<BallCandidate>?>, people: List<List<List<Double>>>, p: BallChoiceParams): List<List<BallCandidate>?> {
    if (p.twoScore <= 0) return grid
    fun row(k: Int) = if (k >= 0 && k < people.size) people[k] else emptyList()
    return grid.indices.map { k ->
      val fr = grid[k] ?: return@map null
      val strong = fr.indices.filter { fr[it].score >= p.twoScore }
      if (strong.size < 2) return@map fr
      var far = 0.0
      for (i in strong) for (j in strong) far = max(far, hypot(fr[i].cx - fr[j].cx, fr[i].cy - fr[j].cy))
      if (far <= 0.1) return@map fr
      val groups = (max(0, k - 10)..(k + 10)).count { BallPlay.mainGroup(row(it)) != null }
      if (groups in 1..2) return@map fr
      fun mass(c: BallCandidate): Double {
        var s = 0.0
        for (q in max(0, k - 5)..(k + 5)) for (b in row(q)) if (b.size == 4 && abs(b[0] + b[2] / 2 - c.cx) <= 0.15) s += b[3] * b[3]
        return s
      }
      val ms = strong.map { mass(fr[it]) }
      val top = ms.maxOrNull() ?: 0.0
      if (top <= 0) return@map fr
      val out = fr.toMutableList()
      for ((i, m) in strong.zip(ms)) if (m < p.twoFrac * top) out[i] = out[i].copy(score = out[i].score * p.twoWeight)
      out
    }
  }

  /** The trusted points plus the firm pieces of `path` (`trusted_conf`); `centre`: people rows as (cx, cy, w, h). */
  fun firm(trusted: List<BallXY?>, path: List<BallPoint?>, centre: List<List<List<Double>>>, w: Double, h: Double,
           p: BallChoiceParams, t: BallTrustParams = BallTrustParams()): List<BallXY?> {
    if (p.firm <= 0) return trusted
    val n = trusted.size
    val l = max(w, h)
    val pts = (0 until n).map { i ->
      val q = if (i < path.size) path[i] else null
      if (q != null && max(q.width * w, q.height * h) <= t.boxMaxFrac * l) q else null
    }
    fun d(a: BallPoint, b: BallPoint) = hypot((a.cx - b.cx) * w, (a.cy - b.cy) * h) / l
    val res = trusted.toMutableList()
    var i = 0
    while (i < n) {
      val first = pts[i]
      if (first == null) { i += 1; continue }
      var j = i
      while (j + 1 < n && pts[j] != null && pts[j + 1] != null && d(pts[j + 1]!!, pts[j]!!) <= t.jumpFrac) j += 1
      val seg = (i..j).toList()
      if (seg.size >= 3 && BallMath.mean(seg.map { pts[it]!!.score }) >= p.firm) {
        val spread = seg.maxOf { d(pts[it]!!, first) }
        for (k in seg) {
          if (res[k] != null) continue
          val q = pts[k]!!
          if (spread >= 0.03 || onPerson(q.cx, q.cy, if (k < centre.size) centre[k] else emptyList())) res[k] = BallXY(q.cx, q.cy)
        }
      }
      i = j + 1
    }
    return res
  }

  internal fun onPerson(x: Double, y: Double, rows: List<List<Double>>) =
    rows.any { b -> abs(x - b[0]) <= b[2] / 2 && b[1] - b[3] / 2 <= y && y <= b[1] + 0.35 * b[3] }

  internal fun inReach(x: Double, y: Double, rows: List<List<Double>>) =
    rows.any { b -> abs(x - b[0]) <= b[2] && b[1] - 0.75 * b[3] <= y && y <= b[1] + 0.55 * b[3] }

  /** The grid without the candidates of the points the rules dropped (4% of the long side, ±1 frame; empty → null). */
  fun withoutDropped(grid: List<List<BallCandidate>?>, trusted: List<BallXY?>, followed: List<BallXY?>, w: Double,
                     h: Double): List<List<BallCandidate>?> {
    val g = grid.toMutableList()
    val r = 0.04 * max(w, h)
    for (k in trusted.indices) {
      val a = trusted[k] ?: continue
      if (k < followed.size && followed[k] != null) continue
      for (j in (k - 1)..(k + 1)) {
        if (j < 0 || j >= g.size) continue
        val fr = g[j]
        if (fr == null || fr.isEmpty()) continue
        val kept = fr.filter { hypot((it.cx - a.x) * w, (it.cy - a.y) * h) > r }
        g[j] = if (kept.isEmpty()) null else kept
      }
    }
    return g
  }

  /** Held ball (`reserva`), last: `frames` is the grid the path was made from (before colour and two-ball weights). */
  fun hold(followed: List<BallXY?>, path: List<BallPoint?>, frames: List<List<BallCandidate>?>,
           centre: List<List<List<Double>>>, w: Double, h: Double, p: BallChoiceParams): List<BallXY?> {
    if (p.hold <= 0) return followed
    val n = followed.size
    val l = max(w, h)
    val s = p.hold
    fun d(a: BallCandidate, b: BallCandidate) = hypot((a.cx - b.cx) * w, (a.cy - b.cy) * h) / l
    fun row(k: Int) = if (k < centre.size) centre[k] else emptyList()
    var chains = ArrayList<MutableList<Chained>>()
    for (k in 0 until min(n, frames.size)) {
      for (c in frames[k] ?: emptyList()) {
        if (c.score < 0.8 * s || max(c.width * w, c.height * h) > 0.06 * l || !inReach(c.cx, c.cy, row(k))) continue
        var best: Int? = null
        var bestD = Double.POSITIVE_INFINITY
        for ((i, t) in chains.withIndex()) {
          val last = t[t.size - 1]
          val gap = k - last.k
          val dd = d(c, last.c)
          if (gap in 1..6 && dd <= 0.03 * gap && dd < bestD) { best = i; bestD = dd }
        }
        if (best != null) chains[best].add(Chained(k, c)) else chains.add(mutableListOf(Chained(k, c)))
      }
    }
    chains = ArrayList(chains.filter { t -> t.last().k - t[0].k >= 10 && BallMath.mean(t.map { it.c.score }) >= s })
    if (p.holdFixed > 0) {
      val an = (0 until min(n, frames.size)).filter { frames[it] != null }
      chains = ArrayList(chains.filter { t ->
        val mid = t[t.size / 2].c
        val hits = an.count { k -> (frames[k] ?: emptyList()).any { d(it, mid) <= 0.015 } }
        hits < p.holdFixed * an.size
      })
    }
    val good = (0 until n).map { i ->
      if (followed[i] == null) return@map false
      val q = if (i < path.size) path[i] else null
      val near = (max(0, i - 5) until min(n, i + 6)).mapNotNull { if (it < path.size) path[it]?.score else null }
      !(q != null && near.isNotEmpty() && BallMath.mean(near) < p.holdWeak)
    }
    val out = followed.toMutableList()
    val order = chains.indices.sortedBy { i -> chains[i].sumOf { it.c.score } }
    for (ci in order) {
      val t = chains[ci]
      val a = t[0].k
      val b = t.last().k
      if (chains.indices.any { it != ci && chains[it][0].k < b && chains[it].last().k > a }) continue
      for (k in a..b) if (!good[k]) out[k] = interp(t, k)
    }
    return out
  }

  private fun interp(t: List<Chained>, k: Int): BallXY {
    if (k <= t[0].k) return BallXY(t[0].c.cx, t[0].c.cy)
    for (i in 1 until t.size) {
      if (k > t[i].k) continue
      val a = t[i - 1]
      val b = t[i]
      if (b.k == a.k) return BallXY(b.c.cx, b.c.cy)
      val f = (k - a.k).toDouble() / (b.k - a.k)
      return BallXY(a.c.cx + (b.c.cx - a.c.cx) * f, a.c.cy + (b.c.cy - a.c.cy) * f)
    }
    val l = t.last().c
    return BallXY(l.cx, l.cy)
  }

  /** The camera's target: `leadShare` of the way to the ball `lead` frames later. */
  fun lead(followed: List<BallXY?>, p: BallChoiceParams): List<BallXY?> {
    if (p.lead <= 0 || p.leadShare <= 0) return followed
    val g = p.leadShare
    return followed.indices.map { k ->
      val q = followed[k] ?: return@map null
      val f = if (k + p.lead < followed.size) followed[k + p.lead] else null
      if (f == null) q else BallXY((1 - g) * q.x + g * f.x, (1 - g) * q.y + g * f.y)
    }
  }

  fun centre(people: List<List<List<Double>>>) =
    people.map { row -> row.filter { it.size == 4 }.map { listOf(it[0] + it[2] / 2, it[1] + it[3] / 2, it[2], it[3]) } }
}

/** OpenCV's 8-bit RGB → Lab (`cv2.COLOR_BGR2LAB` on uint8), port of `BallColor.swift`. r, g, b: 0..1. */
object BallColor {
  fun lab8(r: Double, g: Double, b: Double): DoubleArray {
    fun lin(c: Double) = if (c <= 0.04045) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    val rr = lin(r)
    val gg = lin(g)
    val bb = lin(b)
    val x = (0.412453 * rr + 0.357580 * gg + 0.180423 * bb) / 0.950456
    val y = 0.212671 * rr + 0.715160 * gg + 0.072169 * bb
    val z = (0.019334 * rr + 0.119193 * gg + 0.950227 * bb) / 1.088754
    fun f(t: Double) = if (t > 0.008856) cbrt(t) else 7.787 * t + 16.0 / 116.0
    val ll = if (y > 0.008856) 116 * cbrt(y) - 16 else 903.3 * y
    // Swift's `.rounded()`: half away from zero
    fun q(v: Double) = min(255.0, max(0.0, if (v >= 0) Math.floor(v + 0.5) else -Math.floor(-v + 0.5)))
    return doubleArrayOf(q(ll * 255 / 100), q(500 * (f(x) - f(y)) + 128), q(200 * (f(y) - f(z)) + 128))
  }
}

/** Basketball's "jogada principal" and "chão" rules (port of `BallPlay.swift`). People rows: top-left boxes. */
object BallPlay {
  private const val GAP = 0.12
  private const val MARGIN = 0.08
  private const val NEAR = 0.12
  private const val JUMP = 0.3
  private const val SOLO = 0.2
  private const val WIN = 10
  private const val HOLE = 2
  private const val VMAX = 0.012
  private const val FLOOR_SHARE = 0.6
  private const val ALT_SHARE = 0.3
  private const val ALT_SCORE = 0.1
  private const val MIN_RUN = 5
  private const val STILL_WIN = 15

  private fun runs(tr: List<List<Double>?>): List<List<Int>> {
    val out = ArrayList<List<Int>>()
    var cur = ArrayList<Int>()
    var last = -99
    for (k in tr.indices) {
      if (tr[k] == null) continue
      if (cur.isNotEmpty() && k - last > HOLE + 1) { out.add(cur); cur = ArrayList() }
      cur.add(k); last = k
    }
    if (cur.isNotEmpty()) out.add(cur)
    return out
  }

  /** The points of `tr` the "jogada" rule drops (the rest null). */
  fun drop(tr: List<List<Double>?>, people: List<List<List<Double>>>): List<List<Double>?> {
    val n = tr.size
    val groups = (0 until n).map { if (it < people.size) mainGroup(people[it]) else null }
    fun outside(k: Int, x: Double): Boolean {
      val gs = groups.subList(max(0, k - WIN), min(n, k + WIN + 1)).filterNotNull()
      if (gs.size < 3) return false
      val x0 = median(gs.map { it.first })
      val x1 = median(gs.map { it.second })
      if (x >= x0 - MARGIN && x <= x1 + MARGIN) return false
      val cs = (if (k < people.size) people[k] else emptyList()).map { it[0] + it[2] / 2 }
      val c = cs.minByOrNull { abs(it - x) } ?: return false
      if (abs(c - x) > NEAR) return false
      return !cs.any { it != c && abs(it - c) < SOLO }
    }
    val out = MutableList<List<Double>?>(n) { null }
    var prevEnd: List<Double>? = null
    for (run in runs(tr)) {
      val start = tr[run[0]]!!
      val jumped = prevEnd?.let { abs(start[0] - it[0]) > JUMP } ?: false
      if (jumped && run.count { outside(it, tr[it]!![0]) } >= 0.5 * run.size) {
        for (k in run) out[k] = tr[k]
        continue
      }
      prevEnd = tr[run.last()]
    }
    return out
  }

  /** The points of `tr` the "chão" rule drops (the rest null). */
  fun dropFloor(tr: List<List<Double>?>, people: List<List<List<Double>>>, grid: List<List<BallCandidate>?>): List<List<Double>?> {
    val n = tr.size
    val moving = movingPeople(people)
    val groups = (0 until n).map { if (it < moving.size) mainGroup(moving[it]) else null }
    fun span(k: Int): Pair<Double, Double>? {
      val gs = groups.subList(max(0, k - WIN), min(n, k + WIN + 1)).filterNotNull()
      if (gs.size < 3) return null
      return Pair(median(gs.map { it.first }) - MARGIN, median(gs.map { it.second }) + MARGIN)
    }
    fun off(k: Int, p: List<Double>): Boolean {
      val sp = span(k) ?: return false
      if (!(p[0] < sp.first || p[0] > sp.second)) return false
      return !(if (k < people.size) people[k] else emptyList()).any { b ->
        p[0] >= b[0] && p[0] <= b[0] + b[2] && p[1] >= b[1] && p[1] <= b[1] + 0.85 * b[3]
      }
    }
    fun other(run: List<Int>): Boolean {
      var seen = 0
      var hit = 0
      for (k in run) {
        val fr = (if (k < grid.size) grid[k] else null) ?: continue
        seen += 1
        val sp = span(k)
        if (sp != null && fr.any { it.score >= ALT_SCORE && it.cx >= sp.first && it.cx <= sp.second }) hit += 1
      }
      return seen > 0 && hit >= ALT_SHARE * seen
    }
    val out = MutableList<List<Double>?>(n) { null }
    for (run in runs(tr)) {
      if (run.size < MIN_RUN) continue
      val steps = run.zipWithNext { a, b -> hypot(tr[b]!![0] - tr[a]!![0], tr[b]!![1] - tr[a]!![1]) / (b - a) }
      if (!(median(steps) < VMAX && other(run) && run.count { off(it, tr[it]!!) } >= FLOOR_SHARE * run.size)) continue
      for (k in run) out[k] = tr[k]
    }
    return out
  }

  internal fun movingPeople(people: List<List<List<Double>>>): List<List<List<Double>>> {
    fun iou(a: List<Double>, b: List<Double>): Double {
      val ix = max(0.0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]))
      val iy = max(0.0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
      val u = a[2] * a[3] + b[2] * b[3] - ix * iy
      return if (u > 0) ix * iy / u else 0.0
    }
    fun seen(b: List<Double>, j: Int): Boolean {
      for (jj in (j - 1)..(j + 1)) if (jj >= 0 && jj < people.size && people[jj].any { iou(b, it) >= 0.5 }) return true
      return false
    }
    return people.indices.map { k -> people[k].filter { !(seen(it, k - STILL_WIN) && seen(it, k + STILL_WIN)) } }
  }

  /** (x0, x1) of the largest group of people in x (centres, neighbours within 0.12); none under 3 people. */
  fun mainGroup(row: List<List<Double>>): Pair<Double, Double>? {
    val xs = row.filter { it.size == 4 }.map { it[0] + it[2] / 2 }.sorted()
    if (xs.size < 3) return null
    var best = Triple(xs[0], xs[0], 1)
    var cur = mutableListOf(xs[0])
    for (x in xs.drop(1)) {
      if (x - cur.last() < GAP) cur.add(x) else cur = mutableListOf(x)
      if (cur.size > best.third) best = Triple(cur.first(), cur.last(), cur.size)
    }
    return if (best.third >= 3) Pair(best.first, best.second) else null
  }

  private fun median(v: List<Double>): Double {
    val s = v.sorted()
    val m = s.size / 2
    return if (s.size % 2 == 1) s[m] else (s[m - 1] + s[m]) / 2
  }
}
