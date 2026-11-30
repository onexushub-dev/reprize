package expo.modules.replaycamera.core

/**
 * How one camera open ends: exactly one of [onReady] / [onOpenError], and [onRuntimeError] for what fails after ready.
 * The camera calls throw as often as they report (a Galaxy A32 throws in createCaptureSession instead of calling
 * onConfigureFailed); inside a camera callback nobody catches that and the app closes, so they all run in [guard].
 */
class OpenOutcome(
  private val isCurrent: () -> Boolean,
  private val close: () -> Unit,
  private val onReady: () -> Unit,
  private val onOpenError: (String) -> Unit,
  private val onRuntimeError: (String) -> Unit,
) {
  private enum class State { OPENING, READY, FAILED }
  private var state = State.OPENING

  fun ready() {
    if (state != State.OPENING) return
    state = State.READY
    onReady()
  }

  fun failed(message: String) {
    if (state == State.FAILED || !isCurrent()) return
    val wasReady = state == State.READY
    state = State.FAILED
    close()
    if (wasReady) onRuntimeError(message) else onOpenError(message)
  }

  fun guard(block: () -> Unit) {
    try {
      block()
    } catch (e: Exception) {
      failed("$e")
    }
  }
}
