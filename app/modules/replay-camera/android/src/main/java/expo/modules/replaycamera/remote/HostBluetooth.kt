package expo.modules.replaycamera.remote

/**
 * When the camera phone asks for the Bluetooth permission: only as a pairing opens, which is a tap. The host starts
 * every time the app comes to the front, and asking there looped for ever once refused: the system's dialog closes by
 * itself, the app comes to the front and asks again (Galaxy S23 and A32, 1.0.3).
 */
class HostBluetooth(private val granted: () -> Boolean, private val ask: (answered: () -> Unit) -> Unit) {
  /** Without the permission the host starts anyway: it advertises nothing until the permission is there. */
  fun start(work: () -> Unit) = work()

  /** True when a pairing can open now; else the permission is asked for and [answered] runs after the answer. */
  fun readyToPair(answered: () -> Unit): Boolean {
    if (granted()) return true
    ask(answered)
    return false
  }
}
