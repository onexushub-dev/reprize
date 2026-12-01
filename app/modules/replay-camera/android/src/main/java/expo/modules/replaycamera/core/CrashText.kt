package expo.modules.replaycamera.core

/** What of a crash may leave the phone: class names and code positions. Messages never do (they can hold paths or text). */
object CrashText {
  const val MAX_CAUSES = 4
  const val MAX_FRAMES = 40

  data class Part(val type: String, val frames: List<String>)

  fun of(error: Throwable): List<Part> {
    val parts = mutableListOf<Part>()
    var e: Throwable? = error
    while (e != null && parts.size < MAX_CAUSES) {
      parts += Part(e.javaClass.name, e.stackTrace.take(MAX_FRAMES).map { "$it" })
      e = e.cause
    }
    return parts
  }

  /** The main thread's Java frames in the system's ANR trace. */
  fun mainThread(trace: String): List<String> {
    val lines = trace.lines()
    val start = lines.indexOfFirst { it.trimStart().startsWith("\"main\"") }
    if (start < 0) return emptyList()
    return lines.drop(start + 1).takeWhile { it.isNotBlank() }
      .map { it.trim() }.filter { it.startsWith("at ") }.map { it.removePrefix("at ") }.take(MAX_FRAMES)
  }
}
