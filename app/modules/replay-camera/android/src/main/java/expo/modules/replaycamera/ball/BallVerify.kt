package expo.modules.replaycamera.ball

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.media.MediaMetadataRetriever
import org.json.JSONArray
import org.json.JSONObject
import org.tensorflow.lite.Interpreter
import java.io.Closeable
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Basketball's ball verifier and ball colour (2026-12-10, port of `BallVerify.swift`): a tiny network looks at each
 * candidate (a square 3x its box, 32x32 RGB, cut from the frame at 1280 px on its long side) and its score becomes
 * `score x (0.2 + 0.8 x p)`; on the same picture each candidate's colour is measured (Lab a, b of the middle half of its
 * box), for `BallChoice.color`. Kept next to the detections (`<clip>.balldet.ver.json`, by picture time).
 */
object BallVerify {
  const val MODEL = "ball_verifier_basket_v1"
  const val FLOOR = 0.2
  const val SIDE = 32
  private const val CONTEXT = 3.0
  const val FRAME_LONG = 1280.0

  /** One picture as RGB floats 0..1, top row first. */
  class Picture(val width: Int, val height: Int, val px: FloatArray) {
    companion object {
      fun of(bm: Bitmap): Picture {
        val w = bm.width
        val h = bm.height
        val argb = IntArray(w * h)
        bm.getPixels(argb, 0, w, 0, 0, w, h)
        val px = FloatArray(w * h * 3)
        for (i in 0 until w * h) {
          val c = argb[i]
          px[3 * i] = ((c shr 16) and 0xff) / 255f
          px[3 * i + 1] = ((c shr 8) and 0xff) / 255f
          px[3 * i + 2] = (c and 0xff) / 255f
        }
        return Picture(w, h, px)
      }
    }
  }

  /** The model (CPU: ~65 thousand parameters), one patch at a time. */
  class Net(context: Context) : Closeable {
    private val interpreter: Interpreter
    private val input = ByteBuffer.allocateDirect(SIDE * SIDE * 3 * 4).order(ByteOrder.nativeOrder())
    private val output = Array(1) { FloatArray(1) }

    init {
      val bytes = context.assets.open("$MODEL.tflite").use { it.readBytes() }
      val model = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder()).apply { put(bytes); rewind() }
      interpreter = Interpreter(model, Interpreter.Options().setNumThreads(2))
    }

    /** NHWC 32x32x3 patch → probability. */
    fun run(patch: FloatArray): Double {
      input.rewind()
      input.asFloatBuffer().put(patch)
      interpreter.run(input, output)
      return output[0][0].toDouble()
    }

    override fun close() = interpreter.close()
  }

  /** The detections with the verifier's scores and every candidate's colour. */
  fun apply(context: Context, video: expo.modules.replaycamera.focus.ClipScan.Video, dets: List<BallFraming.Detection>,
            cachePath: String): List<BallFraming.Detection> {
    class Kept(val p: List<Double>, val ab: List<List<Double>?>)
    val kept = HashMap<Double, Kept>()
    try {
      val f = JSONObject(File(cachePath).readText())
      if (f.optString("model") == MODEL) {
        val frames = f.getJSONArray("frames")
        for (i in 0 until frames.length()) {
          val fr = frames.getJSONObject(i)
          val p = fr.getJSONArray("p")
          val ab = fr.optJSONArray("ab")
          kept[fr.getDouble("t")] = Kept((0 until p.length()).map { p.getDouble(it) },
            (0 until (ab?.length() ?: 0)).map { j -> ab!!.optJSONArray(j)?.let { a -> listOf(a.getDouble(0), a.getDouble(1)) } })
        }
      }
    } catch (e: Exception) {
      // none kept yet
    }
    val want = dets.filter { d -> d.candidates.isNotEmpty() && kept[d.tMs]?.p?.size != d.candidates.size }.sortedBy { it.tMs }
    if (want.isNotEmpty()) {
      Net(context).use { net ->
        val r = MediaMetadataRetriever()
        try {
          r.setDataSource(video.path)
          for (d in want) {
            val bm = r.getFrameAtTime((d.tMs * 1000).toLong(), MediaMetadataRetriever.OPTION_CLOSEST) ?: continue
            val pic = Picture.of(upright(bm, video.rotation))
            val p = d.candidates.map { c -> net.run(patch(pic, c)) }
            kept[d.tMs] = Kept(p, d.candidates.map { color(pic, it) })
          }
        } finally {
          r.release()
        }
      }
      val out = JSONArray(kept.keys.sorted().map { t ->
        val k = kept[t]!!
        JSONObject().put("t", t).put("p", JSONArray(k.p.map { Math.rint(it * 10000) / 10000 }))
          .put("ab", JSONArray(k.ab.map { a -> a?.let { JSONArray(it.map { v -> Math.rint(v * 10) / 10 }) } ?: JSONObject.NULL }))
      })
      try {
        val tmp = File("$cachePath.tmp")
        tmp.writeText(JSONObject().put("v", 1).put("model", MODEL).put("frames", out).toString())
        tmp.renameTo(File(cachePath))
      } catch (e: Exception) {
        // kept next time
      }
    }
    return rescore(dets, kept.mapValues { Pair(it.value.p, it.value.ab) })
  }

  /** The verifier's scores (rounded as the iPhone's) and colours on the detections. */
  fun rescore(dets: List<BallFraming.Detection>, kept: Map<Double, Pair<List<Double>, List<List<Double>?>>>): List<BallFraming.Detection> =
    dets.map { d ->
      val k = kept[d.tMs]
      if (k == null || k.first.size != d.candidates.size) d
      else d.copy(candidates = d.candidates.mapIndexed { i, c ->
        val s = c.score * (FLOOR + (1 - FLOOR) * k.first[i])
        c.copy(score = (if (s >= 0) Math.floor(s * 10000 + 0.5) else -Math.floor(-s * 10000 + 0.5)) / 10000,
          ab = if (i < k.second.size) k.second[i] else null)
      })
    }

  /** The frame upright and at most `FRAME_LONG` px on its long side (bilinear). */
  private fun upright(bm: Bitmap, rotation: Int): Bitmap {
    val s = min(1.0, FRAME_LONG / max(bm.width, bm.height)).toFloat()
    val m = Matrix()
    m.postScale(s, s)
    if (rotation != 0) m.postRotate(rotation.toFloat())
    return Bitmap.createBitmap(bm, 0, 0, bm.width, bm.height, m, true)
  }

  /** Lab a, b averaged over the middle half of the candidate's box (at least 2 px each way), as `cor_cache.py`. */
  fun color(pic: Picture, c: BallCandidate): List<Double>? {
    val w0 = pic.width.toDouble()
    val h0 = pic.height.toDouble()
    val x = c.cx * w0
    val y = c.cy * h0
    val w = max(2.0, c.width * w0 * 0.5)
    val h = max(2.0, c.height * h0 * 0.5)
    val x0 = max(0.0, x - w / 2).toInt()
    val x1 = min(w0, x + w / 2).toInt() + 1
    val y0 = max(0.0, y - h / 2).toInt()
    val y1 = min(h0, y + h / 2).toInt() + 1
    var sa = 0.0
    var sb = 0.0
    var n = 0
    for (yy in y0 until min(y1, pic.height)) for (xx in x0 until min(x1, pic.width)) {
      val i = 3 * (yy * pic.width + xx)
      val lab = BallColor.lab8(pic.px[i].toDouble(), pic.px[i + 1].toDouble(), pic.px[i + 2].toDouble())
      sa += lab[1]; sb += lab[2]; n += 1
    }
    return if (n > 0) listOf(sa / n, sb / n) else null
  }

  /** The candidate's 32x32 patch, NHWC RGB (PIL: crop to the rounded box, black outside, bilinear resize). */
  fun patch(pic: Picture, c: BallCandidate): FloatArray {
    val w = pic.width.toDouble()
    val h = pic.height.toDouble()
    val minSide = 6.0 * max(w, h) / FRAME_LONG
    val s = max(minSide, CONTEXT * max(c.width * w, c.height * h))
    val cx = c.cx * w
    val cy = c.cy * h
    val x0 = swiftRound(cx - s / 2)
    val y0 = swiftRound(cy - s / 2)
    val x1 = swiftRound(cx + s / 2)
    val y1 = swiftRound(cy + s / 2)
    return resize(pic, x0, y0, max(1, x1 - x0), max(1, y1 - y0), SIDE)
  }

  private fun swiftRound(v: Double) = (if (v >= 0) Math.floor(v + 0.5) else -Math.floor(-v + 0.5)).toInt()

  /** PIL's BILINEAR resize (the support grows with the scale when shrinking), separable, black outside the picture. */
  fun resize(pic: Picture, x0: Int, y0: Int, w: Int, h: Int, side: Int): FloatArray {
    fun weights(inSize: Int): List<Pair<Int, FloatArray>> {
      val scale = inSize.toDouble() / side
      val fs = max(scale, 1.0)
      return (0 until side).map { o ->
        val center = (o + 0.5) * scale
        val lo = max(0, (center - fs + 0.5).toInt())
        val hi = min(inSize, (center + fs + 0.5).toInt())
        val ws = ArrayList<Double>()
        var total = 0.0
        for (j in lo until max(lo, hi)) {
          val v = max(0.0, 1 - abs((j - center + 0.5) / fs))
          ws.add(v); total += v
        }
        Pair(lo, FloatArray(ws.size) { (if (total > 0) ws[it] / total else ws[it]).toFloat() })
      }
    }
    val wx = weights(w)
    val wy = weights(h)
    fun at(x: Int, y: Int, ch: Int): Float {
      val xx = x0 + x
      val yy = y0 + y
      if (xx < 0 || yy < 0 || xx >= pic.width || yy >= pic.height) return 0f
      return pic.px[3 * (yy * pic.width + xx) + ch]
    }
    val tmp = FloatArray(side * h * 3)
    for (y in 0 until h) for (o in 0 until side) {
      val (st, ws) = wx[o]
      for (ch in 0 until 3) {
        var acc = 0f
        for (j in ws.indices) acc += ws[j] * at(st + j, y, ch)
        tmp[3 * (y * side + o) + ch] = acc
      }
    }
    val out = FloatArray(side * side * 3)
    for (oy in 0 until side) {
      val (st, ws) = wy[oy]
      for (ox in 0 until side) for (ch in 0 until 3) {
        var acc = 0f
        for (j in ws.indices) acc += ws[j] * tmp[3 * ((st + j) * side + ox) + ch]
        out[3 * (oy * side + ox) + ch] = acc
      }
    }
    return out
  }
}
