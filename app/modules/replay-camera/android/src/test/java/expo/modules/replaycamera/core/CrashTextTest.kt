package expo.modules.replaycamera.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CrashTextTest {
  @Test fun `a crash keeps its types and frames, never a message`() {
    val e = IllegalStateException("/data/user/0/clips/joao.mp4", RuntimeException("secret@mail.com"))
    val parts = CrashText.of(e)
    assertEquals(listOf("java.lang.IllegalStateException", "java.lang.RuntimeException"), parts.map { it.type })
    assertTrue(parts[0].frames.first().startsWith("expo.modules.replaycamera.core.CrashTextTest."))
    assertFalse(parts.toString().contains("joao") || parts.toString().contains("secret"))
  }

  @Test fun `a cause that points to itself ends`() {
    val a = RuntimeException("a"); val b = RuntimeException("b", a); a.initCause(b)
    assertTrue(CrashText.of(a).size <= CrashText.MAX_CAUSES)
  }

  @Test fun `long stacks are cut`() {
    val e = RuntimeException().apply { stackTrace = Array(500) { StackTraceElement("a.B", "c", "B.kt", it) } }
    assertEquals(CrashText.MAX_FRAMES, CrashText.of(e)[0].frames.size)
  }

  @Test fun `an ANR gives the main thread's frames only`() {
    val trace = """
      Cmd line: app.reprize.mobile
      "main" prio=5 tid=1 Blocked
        | group="main" sCount=1
        at expo.modules.replaycamera.remote.RemoteHost.refresh(RemoteHost.kt:175)
        - waiting to lock <0x0123> held by thread 12
        native: #00 pc 0004e5f4  /apex/lib64/libc.so (syscall+28)
        at android.os.Looper.loop(Looper.java:313)

      "replay-engine" prio=5 tid=12 Runnable
        at other.Thread.run(X.kt:1)
    """.trimIndent()
    assertEquals(
      listOf("expo.modules.replaycamera.remote.RemoteHost.refresh(RemoteHost.kt:175)", "android.os.Looper.loop(Looper.java:313)"),
      CrashText.mainThread(trace),
    )
  }

  @Test fun `a trace without a main thread gives nothing`() = assertEquals(emptyList<String>(), CrashText.mainThread("x"))
}
