package expo.modules.replaycamera.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class MicGateTest {
  private fun run(gate: MicGate, vararg samples: Int): List<Int> {
    val a = ShortArray(samples.size) { samples[it].toShort() }
    gate.apply(a)
    return a.map { it.toInt() }
  }

  @Test fun test_openGateLeavesSoundAsItIs() {
    val gate = MicGate(1000, 0.01)
    assertEquals(MicGate.Pass.OPEN, gate.pass)
    assertEquals(listOf(100, -200, 300), run(gate, 100, -200, 300))
  }

  @Test fun test_muteFadesOutThenStaysSilent() {
    val gate = MicGate(1000, 0.004) // 4 frames
    gate.muted = true
    assertEquals(MicGate.Pass.RAMP, gate.pass)
    assertEquals(listOf(750, 500, 250, 0, 0, 0), run(gate, 1000, 1000, 1000, 1000, 1000, 1000))
    assertEquals(MicGate.Pass.SILENT, gate.pass)
    assertEquals(listOf(0, 0), run(gate, 1234, -1234))
  }

  @Test fun test_unmuteFadesBackIn() {
    val gate = MicGate(1000, 0.004)
    gate.muted = true
    run(gate, *IntArray(10) { 1000 })
    gate.muted = false
    assertEquals(listOf(250, 500, 750, 1000, 1000), run(gate, 1000, 1000, 1000, 1000, 1000))
    assertEquals(MicGate.Pass.OPEN, gate.pass)
  }

  @Test fun test_fadeCarriesAcrossChunks() {
    val gate = MicGate(1000, 0.004)
    gate.muted = true
    assertEquals(listOf(750, 500), run(gate, 1000, 1000))
    assertEquals(listOf(250, 0, 0), run(gate, 1000, 1000, 1000))
  }

  @Test fun test_closeNowSkipsTheFade() {
    val gate = MicGate(1000, 0.004)
    gate.muted = true
    gate.closeNow()
    assertEquals(MicGate.Pass.SILENT, gate.pass)
    assertEquals(listOf(0, 0), run(gate, 1000, 1000))
  }

  @Test fun test_byteBufferIsGatedInPlaceUpToTheBytesRead() {
    val gate = MicGate(1000, 0.004)
    gate.muted = true
    val buf = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
    repeat(4) { buf.putShort(1000) }
    buf.position(5) // the position is left alone
    gate.apply(buf, 4) // only the first two samples were read
    val out = ShortArray(4).also { buf.duplicate().order(ByteOrder.LITTLE_ENDIAN).apply { position(0) }.asShortBuffer().get(it) }
    assertArrayEquals(shortArrayOf(750, 500, 1000, 1000), out)
    assertEquals(5, buf.position())
  }
}
