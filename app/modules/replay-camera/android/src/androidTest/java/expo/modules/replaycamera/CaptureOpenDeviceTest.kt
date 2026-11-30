package expo.modules.replaycamera

import android.graphics.SurfaceTexture
import android.view.Surface
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** On a phone or emulator: a session that throws instead of failing (a released surface) ends as an open error. */
@RunWith(AndroidJUnit4::class)
class CaptureOpenDeviceTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext

  @Test fun aSessionThatThrowsIsAnOpenError() {
    InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(context.packageName, "android.permission.CAMERA")
    val capture = CaptureController(context)
    val texture = SurfaceTexture(0).apply { setDefaultBufferSize(1280, 720) }
    val dead = Surface(texture).apply { release() }
    val done = CountDownLatch(1)
    val heard = mutableListOf<String>()
    capture.open(capture.chooseMode("wide", "720p30"), listOf(dead),
      onReady = { heard += "ready"; done.countDown() },
      onOpenError = { heard += "open"; done.countDown() },
      onRuntimeError = { heard += "runtime"; done.countDown() })
    assertTrue("nothing heard", done.await(10, TimeUnit.SECONDS))
    assertEquals(listOf("open"), heard)
    capture.shutdown()
  }
}
