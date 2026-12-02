package expo.modules.replaycamera.ball

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs
import kotlin.math.max

/** Seguir a Bola and Jogadores for tennis: the Kotlin port against `BallParityTennisTests.swift` (`ball-parity-tn.json`). */
class BallParityTennisTest {
  private val cases: List<JSONObject> = fixture("ball-parity-tn.json").getJSONArray("cases").let { a -> (0 until a.length()).map { a.getJSONObject(it) } }

  private fun det(c: JSONObject) = c.getJSONArray("detSize").doubles()
  private fun near(c: JSONObject) = optRows(c.getJSONArray("near"))
  private fun people(c: JSONObject) = boxRows(c.getJSONArray("people"))
  private fun grid(g: JSONObject) = candidateFrames(g.getJSONArray("frames"))
  private fun grids(c: JSONObject) = listOf(Triple("ball", c.getJSONObject("ball"), false), Triple("players", c.getJSONObject("players"), true))

  private fun firstPath(g: List<List<BallCandidate>?>, c: JSONObject): List<BallXY?> {
    val d = det(c)
    return BallTennis.firstPath(g, d[0], d[1], c.getInt("step"), BallSport.tenis.path)
  }

  private fun assertPoints(got: List<BallXY?>, want: List<List<Double>?>, what: String) {
    assertEquals(what, want.size, got.size)
    var bad = 0
    for (i in want.indices) {
      val g = got[i]
      val e = want[i]
      if ((g == null) != (e == null)) { bad += 1; continue }
      if (g == null || e == null) continue
      assertEquals("$what frame $i", e[0], g.x, 1e-5)
      assertEquals("$what frame $i", e[1], g.y, 1e-5)
    }
    assertEquals("$what: frames with / without the ball differ", 0, bad)
  }

  @Test fun profile() {
    val s = BallSport.tenis
    assertEquals(s, BallSport.of("tenis"))
    assertEquals("ball_tiny_tenis6", s.modelId)
    assertEquals(2, s.path.dp)
    assertTrue(s.path.fill)
    assertEquals(BallCameraParams.beachTennis, s.camera)
    assertNotNull(s.tennis)
  }

  @Test fun nearPlayer() {
    for (c in cases) {
      val clip = c.getString("clip")
      val got = BallTennis.nearPlayer(people(c))
      val want = near(c)
      assertEquals(clip, want.size, got.size)
      for (i in want.indices) {
        assertEquals("$clip near frame $i", want[i] == null, got[i] == null)
        val g = got[i] ?: continue
        for (j in 0 until 4) assertEquals("$clip near frame $i [$j]", want[i]!![j], g[j], 1e-5)
      }
    }
  }

  @Test fun farBand() {
    for (c in cases) {
      val g = grid(c.getJSONObject("players"))
      val b = BallTennis.band(firstPath(g, c), g, det(c)[0])
      val want = c.getJSONArray("band").doubles()
      assertEquals(c.getString("clip"), want[0], b.first, 1e-5)
      assertEquals(c.getString("clip"), want[1], b.second, 1e-5)
    }
  }

  @Test fun courtGate() {
    for (c in cases) for ((name, gg, _) in grids(c)) {
      val what = "${c.getString("clip")} $name"
      val g = grid(gg)
      val xc = BallTennis.courtX(firstPath(g, c))
      assertEquals(what, gg.getDouble("courtX"), xc, 1e-5)
      val gated = BallTennis.gate(g, xc, near(c))
      val want = optRows(gg.getJSONArray("gated"))
      assertEquals(what, want.size, gated.size)
      for (i in want.indices) {
        val f = gated[i]
        val e = want[i]
        assertEquals("$what gate frame $i", e == null, f == null)
        if (f == null || e == null) continue
        assertEquals("$what gate frame $i", e.size, f.size)
        for (j in e.indices) assertEquals("$what gate frame $i [$j]", e[j], f[j].score, 1e-9)
      }
    }
  }

  @Test fun path() {
    for (c in cases) for ((name, gg, _) in grids(c)) {
      val what = "${c.getString("clip")} $name"
      val d = det(c)
      val r = BallTennis.path(grid(gg), d[0], d[1], c.getInt("step"), BallSport.tenis.path, near(c), BallTennisParams())
      assertPoints(r.first.map { p -> p?.let { BallXY(it.cx, it.cy) } }, optRows(gg.getJSONArray("track")), "$what path")
      assertPoints(r.second, optRows(gg.getJSONArray("trusted")), "$what trusted")
    }
  }

  @Test fun cameras() {
    for (c in cases) for ((name, gg, keep) in grids(c)) {
      val what = "${c.getString("clip")} $name"
      val d = det(c)
      val tr = optRows(gg.getJSONArray("trusted")).map { p -> p?.let { BallXY(it[0], it[1]) } }
      // 2026-12-01: the calm end after the last row of play
      val end = BallCamera.playEnd(tr, grid(gg), d[0], d[1], c.getInt("step"), BallSport.tenis.camera)
      assertEquals("$what play end", if (gg.isNull("playEnd")) null else gg.getInt("playEnd"), end)
      val rects = BallTennis.rects(tr, near(c), d[0], d[1], BallSport.tenis.camera, keep, BallTennisParams(), end)
      val want = gg.getJSONArray("x").doubles()
      assertEquals(what, want.size, rects.size)
      var worst = 0.0
      for (i in want.indices) worst = max(worst, abs(rects[i][0] + rects[i][2] / 2 - want[i]))
      assertTrue("$what camera max diff $worst", worst < 1e-4)
    }
  }

  @Test fun zoomRegions() {
    // 1920 × 1080, band 0.2 of the height at 1.5x: 2880 × 324 px, one row of 9 tiles of 416 (277 frame px each)
    val r = BallTennis.zoomRegions(1920, 1080, 0.1, 0.3, 1.5, 416)
    assertEquals(9, r.size)
    assertEquals(BallDetect.Region(0, 108, 1.5), r.first())
    assertEquals(Math.round((2880 - 416) / 1.5).toInt(), r.last().x0)
    assertTrue(BallTennis.zoomRegions(1920, 1080, 0.3, 0.3, 1.5, 416).isEmpty())
  }

  @Test fun mergedKeepsOneOfTwoOverlappingBoxes() {
    val a = BallCandidate(0.5, 0.2, 0.005, 0.009, 0.3)
    val b = BallCandidate(0.5001, 0.2, 0.005, 0.009, 0.6)
    val m = BallTennis.merged(listOf(a), listOf(b), 1920, 1080)
    assertEquals(1, m.size)
    assertEquals(0.6, m[0].score, 1e-9)
    assertEquals(listOf(a), BallTennis.merged(listOf(a), emptyList(), 1920, 1080))
  }

  @Test fun framingFileHasBothCameras() {
    val c = cases.first()
    val d = det(c)
    val r = BallFraming.compute(grid(c.getJSONObject("ball")), d[0], d[1], emptyList(), emptyList(), BallSport.tenis,
      people = people(c), playersGrid = grid(c.getJSONObject("players")))
    assertEquals(c.getInt("n"), r.rects.size)
    assertEquals(c.getInt("n"), r.players?.size)
    val f = BallFraming.framingJSON(r, 0.0, d[0], d[1], BallSport.tenis.rules)
    assertTrue(f.has("players"))
    assertFalse(f.has("verdict"))
  }
}

/** The end of the clip (2026-12-01, every sport; `BallCalmEndTests` in Swift). */
class BallCalmEndTest {
  private fun ball(x: Double, y: Double) = BallCandidate(x, y, 0.005, 0.009, 0.8)

  @Test fun thePlayEndsAtTheLastBallSeenMoving() {
    val grid = MutableList<List<BallCandidate>?>(40) { null }
    val tr = MutableList<BallXY?>(40) { null }
    for (k in 0 until 40 step 2) {
      grid[k] = emptyList()
      if (k <= 20) { grid[k] = listOf(ball(0.2 + 0.02 * k, 0.5)); tr[k] = BallXY(0.2 + 0.02 * k, 0.5) }
      else if (k in 24..30) { grid[k] = listOf(ball(0.7, 0.3)); tr[k] = BallXY(0.7, 0.3) }
    }
    val p = BallCameraParams()
    assertEquals(20, BallCamera.playEnd(tr, grid, 1920.0, 1080.0, 2, p))
    tr[22] = BallXY(0.65, 0.32)
    assertEquals(20, BallCamera.playEnd(tr, grid, 1920.0, 1080.0, 2, p))
    assertEquals(null, BallCamera.playEnd(tr.subList(0, 25), grid.subList(0, 25), 1920.0, 1080.0, 2, p))
  }

  @Test fun afterThePlayTheCameraHoldsThenGlidesToTheCentre() {
    val n = 80
    val tr = MutableList<BallXY?>(n) { null }
    for (k in 0..20) tr[k] = BallXY(0.2, 0.5)
    for (k in 30 until n) tr[k] = BallXY(0.85, 0.3)
    val today = List(n) { listOf(0.35, 0.0, 0.3164, 1.0) }
    val calm = BallCamera.rects(tr, today, 1920.0, 1080.0, 1.0, BallCameraParams.beachTennis, playEnd = 20).map { it[0] + it[2] / 2 }
    val free = BallCamera.rects(tr, today, 1920.0, 1080.0, 1.0, BallCameraParams.beachTennis).map { it[0] + it[2] / 2 }
    assertTrue(free.last() > 0.75)
    assertEquals(0.2 + 0.5 * 0.3, calm.last(), 0.02)
    var travel = 0.0
    for (k in 21 until n) travel += abs(calm[k] - calm[k - 1])
    assertTrue("travel $travel", travel < 0.2)
  }

  @Test fun theCalmStartsAtMostTwoSecondsBeforeTheEnd() {
    val grid = MutableList<List<BallCandidate>?>(80) { null }
    val tr = MutableList<BallXY?>(80) { null }
    for (k in 0..20 step 2) { grid[k] = listOf(ball(0.2 + 0.02 * k, 0.5)); tr[k] = BallXY(0.2 + 0.02 * k, 0.5) }
    assertEquals(59, BallCamera.playEnd(tr, grid, 1920.0, 1080.0, 2, BallCameraParams()))
  }

  @Test fun anEndWithoutAJoltIsLeftAsItIs() {
    val n = 80
    val tr = MutableList<BallXY?>(n) { null }
    for (k in 0..20) tr[k] = BallXY(0.2, 0.5)
    val today = List(n) { listOf(0.35, 0.0, 0.3164, 1.0) }
    val calm = BallCamera.rects(tr, today, 1920.0, 1080.0, 1.0, BallCameraParams.beachTennis, playEnd = 20)
    val free = BallCamera.rects(tr, today, 1920.0, 1080.0, 1.0, BallCameraParams.beachTennis)
    assertEquals(free, calm)
  }
}
