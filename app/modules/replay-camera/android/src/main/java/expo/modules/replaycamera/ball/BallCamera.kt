package expo.modules.replaycamera.ball

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Port of `BallCameraParams` (the lab's story camera C). */
data class BallCameraParams(
  var deadZone: Double = 0.10,
  var smoothA: Double = 3.0,
  var smoothB: Double = 300.0,
  var weightNoBall: Double = 0.2,
  var anchorY: Double = 0.05,
  var top: Double = 0.15,
  var bottom: Double = 0.10,
  var bridge: Int = 10,
  /** The end of the clip (2026-12-01, every sport; `BallCamera.swift`, the lab's `calm_end.py`). */
  var calmMove: Double = 0.02,
  var calmTail: Int = 10,
  var calmHold: Int = 5,
  var calmDrift: Int = 40,
  var calmPull: Double = 0.5,
  /** 2026-12-02: the calm end starts at most `calmLast` rows before the end, and only when the camera jolts there. */
  var calmLast: Int = 20,
  var calmJoltWindow: Int = 5,
  var calmJolt: Double = 0.20,
) {
  companion object {
    /** Basketball (test 50). */
    val basketball: BallCameraParams get() = BallCameraParams().apply { smoothA = 1.0; smoothB = 100.0 }

    /** Beach tennis (tests 49b, 52). */
    val beachTennis: BallCameraParams get() = BallCameraParams().apply { smoothA = 0.3; smoothB = 30.0 }
  }
}

/**
 * The 9:16 camera that follows the ball (port of `BallCamera.swift`). Rects are x, y, width, height, 0..1 of the upright
 * video, one per 100 ms frame.
 */
object BallCamera {
  /**
   * `ball`: trusted points; `today`: today's 9:16 Modo Foco rects; `aim`: the target x per frame instead of the ball's.
   * `center`: the x where there is no target yet, instead of today's (tennis: the near player); `keep`: per frame, the
   * range [lo, hi] the crop's centre should stay in (tennis' Jogadores: the near player whole), null = free.
   */
  fun rects(ball: List<BallXY?>, today: List<List<Double>>, width: Double, height: Double, zoom: Double,
            params: BallCameraParams = BallCameraParams(), aim: List<Double?>? = null, center: List<Double>? = null,
            keep: List<List<Double>?>? = null, playEnd: Int? = null): List<List<Double>> {
    val p = params
    val n = ball.size
    val wmax = min(1.0, (9.0 / 16.0) * height / width)
    val hmax = min(1.0, (16.0 / 9.0) * width / height)
    val w = wmax / zoom
    val h = hmax / zoom
    val cx0 = center ?: (0 until n).map { today[it][0] + today[it][2] / 2 }
    val cy0 = (0 until n).map { today[it][1] + today[it][3] / 2 }
    val cx: List<Double> = if (w < 0.999) {
      val tx = targetX(aim ?: ball.map { it?.x }, cx0, p.bridge)
      val wt = ball.map { if (it == null) p.weightNoBall else 1.0 }.toMutableList()
      val lo = tx.map { it - p.deadZone * w }.toMutableList()
      val hi = tx.map { it + p.deadZone * w }.toMutableList()
      if (keep != null) {
        for (k in 0 until min(n, keep.size)) {
          val r = keep[k] ?: continue
          var l2 = max(lo[k], r[0])
          var h2 = min(hi[k], r[1])
          if (l2 > h2) {
            l2 = min(max(tx[k], r[0]), r[1])
            h2 = l2
          }
          lo[k] = l2
          hi[k] = h2
        }
      }
      val free = bandPath(lo, hi, wt, cx0, 0.0, p.smoothA, p.smoothB)
      if (playEnd != null && playEnd >= 0 && playEnd < n - 1 && jolt(free, playEnd, w, p.calmJoltWindow) >= p.calmJolt) {
        // the end of the clip jolts: held, then a glide toward the centre (`calm_end.calm_path`)
        val x0 = (lo[playEnd] + hi[playEnd]) / 2
        for (k in playEnd + 1 until n) {
          val u = min(1.0, max(0.0, (k - playEnd - p.calmHold).toDouble() / p.calmDrift))
          val x = x0 + p.calmPull * (0.5 - x0) * (u * u * (3 - 2 * u))
          lo[k] = x
          hi[k] = x
          wt[k] = 1.0
        }
        bandPath(lo, hi, wt, cx0, 0.0, p.smoothA, p.smoothB)
      } else free
    } else List(n) { 0.5 }
    val cy: List<Double> = if (h < 0.999) {
      val by = bridged(ball.map { it?.y }, p.bridge)
      val lo = by.map { v -> v?.let { it - (0.5 - p.bottom) * h } ?: Double.NEGATIVE_INFINITY }
      val hi = by.map { v -> v?.let { it + (0.5 - p.top) * h } ?: Double.POSITIVE_INFINITY }
      bandPath(lo, hi, List(n) { 1.0 }, cy0, p.anchorY, p.smoothA, p.smoothB)
    } else List(n) { 0.5 }
    return (0 until n).map { i ->
      val x = min(max(cx[i], w / 2), 1 - w / 2) - w / 2
      val y = min(max(cy[i], h / 2), 1 - h / 2) - h / 2
      listOf(x, y, w, h)
    }
  }

  /** `sg_framing.target_x` "hold". */
  /**
   * `calm_end.play_end`: the last row where the ball is seen moving (one of the analysed picture's own candidates there
   * and `step` rows before, `calmMove` of the height apart or more), or `calmLast` rows before the end when later; null
   * when none or fewer than `calmTail` rows follow.
   */
  fun playEnd(ball: List<BallXY?>, grid: List<List<BallCandidate>?>, width: Double, height: Double, step: Int,
              params: BallCameraParams): Int? {
    val n = ball.size
    fun real(k: Int): Boolean {
      val q = ball[k] ?: return false
      val f = (if (k < grid.size) grid[k] else null) ?: return false
      return f.any { Math.abs(it.cx - q.x) + Math.abs(it.cy - q.y) < 1e-4 }
    }
    var last: Int? = null
    if (step > 0 && n > step) {
      for (k in step until n) {
        if (!real(k) || !real(k - step)) continue
        val dx = (ball[k]!!.x - ball[k - step]!!.x) * width / height
        val dy = ball[k]!!.y - ball[k - step]!!.y
        if (Math.sqrt(dx * dx + dy * dy) >= params.calmMove) last = k
      }
    }
    val l = last ?: return null
    return if (n - 1 - l >= params.calmTail) max(l, n - 1 - params.calmLast) else null
  }

  /** `calm_end.jolt`: the biggest move of the path over `window` rows from row L on, in crop widths. */
  internal fun jolt(x: List<Double>, from: Int, cropWidth: Double, window: Int): Double {
    val t = x.subList(from, x.size)
    if (t.isEmpty() || cropWidth <= 0) return 0.0
    if (t.size <= window) return t.maxOf { Math.abs(it - t[0]) } / cropWidth
    var m = 0.0
    for (k in 0 until t.size - window) m = max(m, Math.abs(t[k + window] - t[k]))
    return m / cropWidth
  }

  internal fun targetX(balls: List<Double?>, fallback: List<Double>, bridge: Int): List<Double> {
    val x = fallback.toMutableList()
    val idx = balls.indices.filter { balls[it] != null }
    for (i in idx) x[i] = balls[i]!!
    for (t in 0 until idx.size - 1) {
      val a = idx[t]
      val b = idx[t + 1]
      val va = balls[a]!!
      val vb = balls[b]!!
      if (b - a > 1 && b - a <= bridge) {
        for (k in a + 1 until b) x[k] = linspace(va, vb, b - a + 1, k - a)
      } else if (b - a > bridge) {
        for (k in a + 1 until b) x[k] = va
      }
    }
    val l = idx.lastOrNull()
    if (l != null && l + 1 < x.size) for (k in l + 1 until x.size) x[k] = balls[l]!!
    return x
  }

  /** `sg_lazy3.bridged`: gaps up to `gap` frames filled by a straight line, null elsewhere. */
  internal fun bridged(vals: List<Double?>, gap: Int): List<Double?> {
    val out = vals.toMutableList()
    val idx = vals.indices.filter { vals[it] != null }
    for (t in 0 until idx.size - 1) {
      val p = idx[t]
      val q = idx[t + 1]
      if (q - p > 1 && q - p <= gap) for (k in p + 1 until q) out[k] = linspace(vals[p]!!, vals[q]!!, q - p + 1, k - p)
    }
    return out
  }

  /** numpy.linspace(a, b, count)[i] */
  internal fun linspace(a: Double, b: Double, count: Int, i: Int): Double {
    val div = (count - 1).toDouble()
    if (i == count - 1) return b
    return a + i.toDouble() * ((b - a) / div)
  }

  /** `sg_lazy3.band_path` (see the Swift). */
  internal fun bandPath(lo: List<Double>, hi: List<Double>, weight: List<Double>, anchor: List<Double>, anchorWeight: Double,
                        a: Double, b: Double, iters: Int = 40): List<Double> {
    val wa = anchorWeight
    val n = lo.size
    if (n == 0) return emptyList()
    val d0 = DoubleArray(n) { wa + 1e-6 }
    val d1 = DoubleArray(max(0, n - 1))
    val d2 = DoubleArray(max(0, n - 2))
    for (i in 0 until n - 1) {
      d0[i] += a; d0[i + 1] += a; d1[i] -= a
    }
    if (n >= 3) {
      for (i in 0 until n - 2) {
        d0[i] += b; d0[i + 1] += 4 * b; d0[i + 2] += b
        d1[i] -= 2 * b; d1[i + 1] -= 2 * b
        d2[i] += b
      }
    }
    val ra = wa + 1e-6
    val d1l = d1.toList()
    val d2l = d2.toList()
    var c = (0 until n).map { if (lo[it].isFinite()) (lo[it] + hi[it]) / 2 else anchor[it] }
    for (iter in 0 until iters) {
      val diag = d0.copyOf()
      val rhs = DoubleArray(n)
      for (i in 0 until n) {
        val out = c[i] < lo[i] || c[i] > hi[i]
        val y = min(max(c[i], lo[i]), hi[i])
        val wd = if (out) weight[i] else 0.0
        diag[i] += wd
        rhs[i] = wd * (if (y.isFinite()) y else 0.0) + ra * anchor[i]
      }
      val next = solvePenta(diag.toList(), d1l, d2l, rhs.toList())
      var delta = 0.0
      for (i in 0 until n) delta = max(delta, abs(next[i] - c[i]))
      c = next
      if (delta < 1e-5) break
    }
    return c
  }

  /** Symmetric pentadiagonal solve (Gaussian elimination without pivoting; the matrix is positive definite). */
  internal fun solvePenta(diag: List<Double>, off1: List<Double>, off2: List<Double>, rhs: List<Double>): List<Double> {
    val n = diag.size
    val m = Array(n) { DoubleArray(5) }
    val r = rhs.toDoubleArray()
    for (i in 0 until n) {
      if (i >= 2) m[i][0] = off2[i - 2]
      if (i >= 1) m[i][1] = off1[i - 1]
      m[i][2] = diag[i]
      if (i + 1 < n) m[i][3] = off1[i]
      if (i + 2 < n) m[i][4] = off2[i]
    }
    for (k in 0 until n) {
      if (k + 1 >= n) break
      val piv = m[k][2]
      for (i in (k + 1)..min(n - 1, k + 2)) {
        val s = i - k
        val f = m[i][2 - s] / piv
        if (f == 0.0) continue
        for (j in 0..2) if (k + j < n) m[i][2 - s + j] -= f * m[k][2 + j]
        r[i] -= f * r[k]
      }
    }
    val x = DoubleArray(n)
    for (i in n - 1 downTo 0) {
      var s = r[i]
      if (i + 1 < n) s -= m[i][3] * x[i + 1]
      if (i + 2 < n) s -= m[i][4] * x[i + 2]
      x[i] = s / m[i][2]
    }
    return x.toList()
  }
}
