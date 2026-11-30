package expo.modules.replaycamera

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import expo.modules.replaycamera.core.CrashText
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.abs

/**
 * Why the app closed, kept on the phone until the next start, which sends it (src/analytics/exits.ts) or, opted out,
 * throws it away. Kotlin crashes are written as they happen; crashes in native code, frozen screens (ANR) and memory
 * kills come from Android 11+'s own record. No messages are kept (CrashText).
 */
object CrashRecorder {
  private const val PREFS = "reprize.exits"
  private const val SEEN = "seen"
  private const val SAME_CRASH_MS = 10_000L
  private const val MAX_TRACE_CHARS = 400_000
  private var installed = false

  private fun file(context: Context) = File(context.noBackupFilesDir, "last-crash.json")

  @Synchronized fun install(context: Context) {
    if (installed) return
    installed = true
    val app = context.applicationContext
    val version = versionOf(app)
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      // JavaScript's own fatal errors are sent by the analytics SDK.
      if (!error.javaClass.name.endsWith("JavascriptException")) runCatching {
        file(app).writeText(JSONObject().put("at", System.currentTimeMillis()).put("version", version)
          .put("thread", thread.name.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.take(40))
          .put("parts", JSONArray(CrashText.of(error).map { JSONObject().put("type", it.type).put("frames", JSONArray(it.frames)) })).toString())
      }
      previous?.uncaughtException(thread, error)
    }
    // Comes back with the exit record, which does not know which version died.
    if (Build.VERSION.SDK_INT >= 30) runCatching { manager(app).setProcessStateSummary("$version".toByteArray()) }
  }

  private fun manager(context: Context) = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager

  @Suppress("DEPRECATION")
  private fun versionOf(context: Context) =
    runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionCode }.getOrDefault(0)

  /** The exits since the last call; each is given once. */
  fun take(context: Context): List<Map<String, Any?>> {
    val exits = mutableListOf<Map<String, Any?>>()
    val file = file(context)
    if (file.exists()) {
      runCatching { exits.add(crash(JSONObject(file.readText()))) }
      file.delete()
    }
    if (Build.VERSION.SDK_INT >= 30) runCatching { exits.addAll(records(context, exits.firstOrNull()?.get("at") as? Double)) }
    return exits
  }

  private fun crash(o: JSONObject): Map<String, Any?> {
    val stored = o.getJSONArray("parts")
    val parts = (0 until stored.length()).map { part(stored.getJSONObject(it)) }
    return exit("crash", o.getLong("at"), o.getInt("version"), "main", parts) + mapOf<String, Any?>("thread" to o.getString("thread"))
  }

  private fun part(o: JSONObject): Map<String, Any?> {
    val frames = o.getJSONArray("frames")
    return mapOf("type" to o.getString("type"), "frames" to (0 until frames.length()).map { frames.getString(it) })
  }

  private fun exit(kind: String, at: Long, version: Int, process: String, parts: List<Map<String, Any?>>): Map<String, Any?> =
    mapOf("kind" to kind, "at" to at.toDouble(), "version" to version, "process" to process, "parts" to parts)

  @androidx.annotation.RequiresApi(30)
  private fun records(context: Context, recorded: Double?): List<Map<String, Any?>> {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val seen = prefs.getLong(SEEN, 0)
    val found = manager(context).getHistoricalProcessExitReasons(context.packageName, 0, 16).filter { it.timestamp > seen }
    if (found.isNotEmpty()) prefs.edit().putLong(SEEN, found.maxOf { it.timestamp }).apply()
    return found.mapNotNull { e ->
      val kind = when (e.reason) {
        ApplicationExitInfo.REASON_CRASH -> "crash"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "native_crash"
        ApplicationExitInfo.REASON_ANR -> "anr"
        ApplicationExitInfo.REASON_LOW_MEMORY -> "low_memory"
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "resources"
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "init_failure"
        else -> return@mapNotNull null
      }
      // The same crash, already written with its stack.
      if (kind == "crash" && recorded != null && abs(e.timestamp - recorded) < SAME_CRASH_MS) return@mapNotNull null
      val frames = if (kind == "anr") anrFrames(e) else emptyList()
      val version = e.processStateSummary?.let { String(it).toIntOrNull() } ?: 0
      val process = if (e.processName == context.packageName) "main" else "other"
      val parts = if (frames.isEmpty()) emptyList() else listOf(mapOf<String, Any?>("type" to "ANR", "frames" to frames))
      exit(kind, e.timestamp, version, process, parts)
    }
  }

  @androidx.annotation.RequiresApi(30)
  private fun anrFrames(e: ApplicationExitInfo): List<String> = runCatching {
    e.traceInputStream?.bufferedReader()?.use { r ->
      val text = CharArray(MAX_TRACE_CHARS)
      var n = 0
      while (n < text.size) { val k = r.read(text, n, text.size - n); if (k < 0) break; n += k }
      CrashText.mainThread(String(text, 0, n))
    }
  }.getOrNull() ?: emptyList()
}
