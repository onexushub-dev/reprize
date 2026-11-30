package expo.modules.replaycamera

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** On a phone or emulator: a crash is kept without its message, handed on to the system's handler, and given once. */
@RunWith(AndroidJUnit4::class)
class CrashRecorderDeviceTest {
  @Test fun aCrashIsKeptWithoutItsMessageAndGivenOnce() {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val original = Thread.getDefaultUncaughtExceptionHandler()
    var passedOn = 0
    try {
      Thread.setDefaultUncaughtExceptionHandler { _, _ -> passedOn++ }
      CrashRecorder.take(context)
      CrashRecorder.install(context)
      Thread.getDefaultUncaughtExceptionHandler()!!.uncaughtException(Thread.currentThread(), IllegalStateException("joao@mail.com"))
      val exits = CrashRecorder.take(context)
      assertEquals(1, passedOn)
      assertEquals("crash", exits.single()["kind"])
      assertTrue("$exits".contains("IllegalStateException") && "$exits".contains("CrashRecorderDeviceTest"))
      assertFalse("$exits".contains("joao"))
      assertTrue(CrashRecorder.take(context).isEmpty())
    } finally {
      Thread.setDefaultUncaughtExceptionHandler(original)
    }
  }
}
