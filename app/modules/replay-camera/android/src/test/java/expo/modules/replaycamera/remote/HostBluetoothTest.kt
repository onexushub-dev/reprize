package expo.modules.replaycamera.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HostBluetoothTest {
  private var granted = false
  private var asked = 0
  private var answer: (() -> Unit)? = null
  private var started = 0
  private val bluetooth = HostBluetooth(granted = { granted }, ask = { done -> asked++; answer = done })

  /** Asking here looped for ever once refused: the dialog closes by itself, the app comes back and asks again. */
  @Test fun `coming to the front never asks for the permission`() {
    repeat(3) { bluetooth.start { started++ } }
    assertEquals(0, asked)
    assertEquals(3, started)
  }

  @Test fun `opening a pairing asks, and opens nothing yet`() {
    assertFalse(bluetooth.readyToPair { })
    assertEquals(1, asked)
  }

  @Test fun `the answer is passed on`() {
    var told = 0
    bluetooth.readyToPair { told++ }
    answer!!.invoke()
    assertEquals(1, told)
  }

  @Test fun `with the permission a pairing opens without asking`() {
    granted = true
    assertTrue(bluetooth.readyToPair { })
    assertEquals(0, asked)
  }
}
