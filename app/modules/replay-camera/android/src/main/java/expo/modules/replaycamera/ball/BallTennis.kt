package expo.modules.replaycamera.ball

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/** Tennis' numbers (port of `BallTennisParams`; the Modo Foco lab, 2026-11-30). See the Swift for each field. */
data class BallTennisParams(
  val zoom: Double = 1.5,
  val smallPx: Double = 14.0,
  val padTop: Double = 0.06,
  val padBottom: Double = 0.04,
  val cap: Double = 0.2,
  val minSmall: Int = 5,
  val fallback: List<Double> = listOf(0.10, 0.65),
  val wf: Double = 0.35,
  val wn: Double = 0.4,
  val outside: Double = 0.2,
  val yf: Double = 0.3,
  val yn: Double = 0.9,
  val footMin: Double = 0.55,
  val heightShare: Double = 0.6,
  val moveCost: Double = 2.0,
  val hold: Int = 3,
  val keepPad: Double = 0.01,
)

/**
 * Tennis (port of `BallTennis.swift`): the far band searched again enlarged, the main court's corridor, the near player
 * and the two cameras ("seguir a bola" for Bola, the câmera de tênis for Jogadores).
 */
object BallTennis {
  /** Swift's `.rounded()`: half away from zero. */
  private fun roundHalfAway(v: Double): Int = (if (v >= 0) Math.floor(v + 0.5) else -Math.floor(-v + 0.5)).toInt()

  /** The near player per 100 ms row: [cx, cy, w, h] (centre format) or null. `rows`: person boxes, top-left. */
  fun nearPlayer(rows: List<List<List<Double>>>, p: BallTennisParams = BallTennisParams()): List<List<Double>?> {
    val n = rows.size
    val boxes = rows.map { r ->
      r.filter { it.size >= 4 }.map { listOf(it[0] + it[2] / 2, it[1] + it[3] / 2, it[2], it[3]) }
        .filter { it[1] + it[3] / 2 >= p.footMin }
    }
    val hs = ArrayList<Double>()
    for (bs in boxes) {
      if (bs.isEmpty()) continue
      var t = bs[0]
      for (b in bs.drop(1)) if (b[3] > t[3]) t = b
      hs.add(t[3])
    }
    val hmin = if (hs.isEmpty()) 1.0 else p.heightShare * BallMath.median(hs)
    val raw = arrayOfNulls<List<Double>>(n)
    var prev: List<Double>? = null
    for (k in 0 until n) {
      val bs = boxes[k].filter { it[3] >= hmin }
      if (bs.isEmpty()) continue
      val pv = prev
      fun key(b: List<Double>) = b[3] - (if (pv != null) 2 * abs(b[0] - pv[0]) else 0.0)
      var best = bs[0]
      for (b in bs.drop(1)) if (key(b) > key(best)) best = b
      raw[k] = best
      prev = best
    }
    val near = raw.copyOf()
    var last: Int? = null
    for (k in 0 until n) {
      val l = last
      if (raw[k] != null) last = k else if (l != null && k - l <= p.hold) near[k] = raw[l]
    }
    return near.toList()
  }

  /** `gate.hold`: every gap takes the last box before it (the first one before the first). */
  internal fun held(s: List<List<Double>?>): List<List<Double>?> {
    val out = s.toMutableList()
    var last: List<Double>? = null
    for (i in out.indices) if (out[i] == null) out[i] = last else last = out[i]
    val first = s.firstOrNull { it != null }
    return out.map { it ?: first }
  }

  /** The court's centre: the median x of a path's trusted points (0.5 without any). */
  fun courtX(tr: List<BallXY?>): Double {
    val xs = tr.mapNotNull { it?.x }
    return if (xs.isEmpty()) 0.5 else BallMath.median(xs)
  }

  /** `gate.gate2`: the candidates outside the main court's corridor score × `outside`. */
  fun gate(grid: List<List<BallCandidate>?>, courtX: Double, near: List<List<Double>?>,
           p: BallTennisParams = BallTennisParams()): List<List<BallCandidate>?> {
    val nh = held(near)
    return grid.indices.map { k ->
      val f = grid[k] ?: return@map null
      val nb = if (k < nh.size) nh[k] else null
      val xn = nb?.get(0) ?: courtX
      val yNear = nb?.let { it[1] + it[3] / 2 } ?: p.yn
      f.map { c ->
        val t = min(1.0, max(0.0, (c.cy - p.yf) / max(1e-3, yNear - p.yf)))
        val xc = courtX + t * (xn - courtX)
        val half = p.wf + t * (p.wn - p.wf)
        if (abs(c.cx - xc) > half) c.copy(score = BallMath.roundTo(c.score * p.outside, 3)) else c
      }
    }
  }

  /** `auto_band.band`: the far band (y0, y1) from a first path. `width`: the analysed frame's width in px. */
  fun band(tr: List<BallXY?>, grid: List<List<BallCandidate>?>, width: Double,
           p: BallTennisParams = BallTennisParams()): Pair<Double, Double> {
    val ys = ArrayList<Double>()
    for (k in tr.indices) {
      val q = tr[k] ?: continue
      val f = (if (k < grid.size) grid[k] else null) ?: continue
      if (f.isEmpty()) continue
      var z = f[0]
      for (c in f.drop(1)) if (abs(c.cx - q.x) + abs(c.cy - q.y) < abs(z.cx - q.x) + abs(z.cy - q.y)) z = c
      if (abs(z.cx - q.x) + abs(z.cy - q.y) < 0.01 && z.width * width < p.smallPx) ys.add(q.y)
    }
    var y0 = p.fallback[0]
    var y1 = p.fallback[1]
    if (ys.size >= p.minSmall) {
      y0 = max(0.0, BallPlayers.percentile(ys, 2.0) - p.padTop)
      y1 = min(1.0, BallPlayers.percentile(ys, 98.0) + p.padBottom)
    }
    return Pair(y0, min(y1, y0 + p.cap))
  }

  /** The model's regions over the band enlarged `zoom` times, as regions of the analysed frame (W × H px). */
  fun zoomRegions(width: Int, height: Int, y0: Double, y1: Double, zoom: Double, side: Int): List<BallDetect.Region> {
    val a = (y0 * height).toInt()
    val b = (y1 * height).toInt()
    if (b <= a || zoom <= 0) return emptyList()
    val bw = (width * zoom).roundToLong().toInt()
    val bh = ((b - a) * zoom).roundToLong().toInt()
    val out = ArrayList<BallDetect.Region>()
    for (y in BallDetect.starts(bh, side)) for (x in BallDetect.starts(bw, side)) {
      out.add(BallDetect.Region(roundHalfAway(x / zoom), a + roundHalfAway(y / zoom), zoom))
    }
    return out
  }

  /** The frame's candidates with the band's: one NMS over both (frame px), rounded as stored. */
  fun merged(base: List<BallCandidate>, zoomed: List<BallCandidate>, width: Int, height: Int): List<BallCandidate> {
    if (zoomed.isEmpty()) return base
    val w = width.toDouble()
    val h = height.toDouble()
    return BallDetect.frameCandidates((base + zoomed).map { BallDetect.Box(it.cx * w, it.cy * h, it.width * w, it.height * h, it.score) },
      width, height)
  }

  /** The trusted points of a first path (dp 1, no fill): the far band and the court's centre read it. */
  fun firstPath(grid: List<List<BallCandidate>?>, width: Double, height: Double, step: Int, params: BallPathParams,
                stale: List<List<BallCandidate>?> = emptyList()): List<BallXY?> {
    val first = params.copy(dp = 1, fill = false)
    return BallTrust.trusted(BallPath.track(grid, width, height, step, first, emptyList(), emptyList(), stale), width, height)
  }

  /** Path → trusted for one grid: the court's centre from a first path, the main court's corridor, the sport's path. */
  fun path(grid: List<List<BallCandidate>?>, width: Double, height: Double, step: Int, params: BallPathParams,
           near: List<List<Double>?>, t: BallTennisParams, stale: List<List<BallCandidate>?> = emptyList()): Pair<List<BallPoint?>, List<BallXY?>> {
    val tr1 = firstPath(grid, width, height, step, params, stale)
    val gated = gate(grid, courtX(tr1), near, t)
    val p = BallPath.track(gated, width, height, step, params, emptyList(), emptyList(), stale)
    return Pair(p, BallTrust.trusted(p, width, height))
  }

  /** The two cameras (`tcam.run`, app=1); `keep`: the câmera de tênis (the near player kept whole where it can). */
  fun rects(tr: List<BallXY?>, near: List<List<Double>?>, width: Double, height: Double, camera: BallCameraParams,
            keep: Boolean, t: BallTennisParams, playEnd: Int? = null): List<List<Double>> {
    val n = tr.size
    if (n == 0) return emptyList()
    val w = min(1.0, (9.0 / 16.0) * height / width)
    val h = min(1.0, (16.0 / 9.0) * width / height)
    val filled = held(near.map { b -> b?.let { listOf(it[0]) } }).map { it?.get(0) ?: 0.5 }
    val nx = (0 until n).map { if (it < filled.size) filled[it] else 0.5 }
    val today = nx.map { listOf(it - w / 2, (1 - h) / 2, w, h) }
    val bounds: List<List<Double>?>? = if (!keep) null else (0 until n).map { k ->
      val b = if (k < near.size) near[k] else null
      if (b == null) null else {
        val bl = b[0] - b[2] / 2
        val br = b[0] + b[2] / 2
        val lo = bl + 1.0 * b[2] - w / 2 + t.keepPad
        val hi = br - 1.0 * b[2] + w / 2 - t.keepPad
        if (lo <= hi) listOf(lo, hi) else null
      }
    }
    return BallCamera.rects(tr, today, width, height, 1.0, camera, null, nx, bounds, playEnd)
  }
}
