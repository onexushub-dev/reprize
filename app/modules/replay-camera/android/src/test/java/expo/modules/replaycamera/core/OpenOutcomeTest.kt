package expo.modules.replaycamera.core

import org.junit.Assert.assertEquals
import org.junit.Test

class OpenOutcomeTest {
  private val events = mutableListOf<String>()
  private var current = true
  private val outcome = OpenOutcome(
    isCurrent = { current },
    close = { events += "close" },
    onReady = { events += "ready" },
    onOpenError = { events += "open: $it" },
    onRuntimeError = { events += "runtime: $it" },
  )

  /** Galaxy A32: createCaptureSession throws instead of calling onConfigureFailed, and took the app down. */
  @Test fun `an exception while opening is an open error`() {
    outcome.guard { throw IllegalStateException("endConfigure") }
    assertEquals(listOf("close", "open: java.lang.IllegalStateException: endConfigure"), events)
  }

  @Test fun `an open error is told once`() {
    outcome.guard { throw IllegalStateException("a") }
    outcome.failed("camera disconnected")
    assertEquals(1, events.count { it.startsWith("open") })
  }

  @Test fun `ready after an open error is ignored`() {
    outcome.failed("no")
    outcome.ready()
    assertEquals(listOf("close", "open: no"), events)
  }

  @Test fun `a failure after ready is a runtime error`() {
    outcome.ready()
    outcome.failed("camera disconnected")
    assertEquals(listOf("ready", "close", "runtime: camera disconnected"), events)
  }

  @Test fun `an exception of an open that was given up says nothing`() {
    current = false
    outcome.guard { throw IllegalStateException("late") }
    assertEquals(emptyList<String>(), events)
  }
}
