package expo.modules.replaycamera

import com.google.mlkit.vision.pose.PoseDetectorOptionsBase
import org.junit.Assert.assertArrayEquals
import org.junit.Test

/**
 * The pose detector asks for the CPU only. With CPU and CPU_GPU (ML Kit's default) ML Kit runs a "mini benchmark" in
 * the process :mlkit_acceleration_mini_benchmark, and mediapipe-internal 17.0.0-beta10 aborts there (JNI "fid == null",
 * a field its own build removed). Seen on every Test Lab phone, builds 19 and 25.
 */
class GestureDetectorOptionsTest {
  @Test fun asksForTheCpuOnlySoNoBenchmarkRuns() {
    assertArrayEquals(intArrayOf(PoseDetectorOptionsBase.CPU), GestureDetector.poseOptions().preferredHardwareConfigs)
  }
}
