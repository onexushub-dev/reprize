package expo.modules.replaycamera.ball

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/** Basketball's package (2026-12-10, `BallChoice`): the lab's framing, as `BallChoiceTests.swift`. */
class BallChoiceTest {
  @Test fun computeMatchesLabPackage() {
    val cases = fixture("ball-parity-bb.json").getJSONArray("cases")
    assertTrue(cases.length() >= 5)
    for (i in 0 until cases.length()) {
      val c = cases.getJSONObject(i)
      val v = c.getJSONArray("videoSize").doubles()
      val r = BallFraming.compute(candidateFrames(c.getJSONArray("frames")), v[0], v[1], rows(c.getJSONArray("todayPortrait")),
        rows(c.getJSONArray("todayNative")), BallSport.basketball, people = boxRows(c.getJSONArray("people")))
      val e = c.getJSONObject("expect")
      val clip = c.getString("clip")
      assertEquals(clip, e.getDouble("zoom"), r.zoom.zoom, 1e-9)
      val want = rows(e.getJSONArray("rects"))
      assertEquals(clip, want.size, r.rects.size)
      var worst = 0.0
      for (k in want.indices) for (j in 0 until 4) worst = maxOf(worst, abs(want[k][j] - r.rects[k][j]))
      assertTrue("$clip $worst", worst < 1e-6)
    }
  }

  @Test fun colourMatchesOpenCV() {
    val l = BallColor.lab8(200 / 255.0, 100 / 255.0, 50 / 255.0)
    assertEquals(listOf(137.0, 164.0, 173.0), l.toList())
    val g = BallColor.lab8(0.5, 0.5, 0.5)
    assertEquals(128.0, g[1], 0.0)
    assertEquals(128.0, g[2], 0.0)
  }

  @Test fun leadAndColourRule() {
    val p = BallChoiceParams.basketball
    val f = listOf(BallXY(0.0, 0.0), BallXY(0.1, 0.0), null, BallXY(0.5, 0.5), null)
    val l = BallChoice.lead(f, p)
    assertEquals(0.2 * 0.5, l[0]!!.x, 1e-12)
    assertEquals(f[1], l[1])
    assertNull(l[2])
    fun c(s: Double, a: Double) = BallCandidate(0.5, 0.5, 0.01, 0.01, s, listOf(a, 128.0))
    val grid = listOf(listOf(c(0.9, 160.0)), null, listOf(c(0.9, 162.0)), null, listOf(c(0.85, 158.0), c(0.5, 120.0), c(0.1, 100.0)))
    val out = BallChoice.color(grid, p)
    assertEquals(0.85, out[4]!![0].score, 0.0)
    assertEquals(0.5 * 0.3, out[4]!![1].score, 1e-12)
    assertEquals(0.1, out[4]!![2].score, 0.0)
  }

  /** The patch the verifier sees: PIL's crop (black outside) + bilinear resize (values from PIL, rounded to 8 bits). */
  @Test fun verifierPatchMatchesPIL() {
    val w = 128
    val px = FloatArray(w * w * 3)
    for (y in 0 until w) for (x in 0 until w) {
      val i = 3 * (y * w + x)
      px[i] = 2f * x / 255; px[i + 1] = ((x + y) % 256) / 255f; px[i + 2] = (255f - x) / 255
    }
    val pic = BallVerify.Picture(w, w, px)
    fun at(p: FloatArray, y: Int, x: Int) = listOf(p[3 * (y * 32 + x)], p[3 * (y * 32 + x) + 1], p[3 * (y * 32 + x) + 2])
    fun near(want: List<Double>, got: List<Float>) = want.zip(got).forEach { (a, b) -> assertEquals(a, b.toDouble(), 0.0045) }
    val p = BallVerify.resize(pic, 32, 32, 64, 64, 32)
    near(listOf(0.2549, 0.2588, 0.8706), at(p, 0, 0))
    near(listOf(0.3647, 0.3529, 0.8196), at(p, 5, 7))
    near(listOf(0.7412, 0.7373, 0.6314), at(p, 31, 31))
    val q = BallVerify.resize(pic, 100, -10, 40, 40, 32)
    near(listOf(0.0, 0.0, 0.0), at(q, 0, 0))
    near(listOf(0.8824, 0.5020, 0.5569), at(q, 20, 10))
    near(listOf(0.0, 0.0, 0.0), at(q, 31, 31))
  }
}
