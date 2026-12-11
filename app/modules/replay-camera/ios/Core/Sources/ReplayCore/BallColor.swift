import Foundation

/// OpenCV's 8-bit RGB → Lab (`cv2.COLOR_BGR2LAB` on uint8, as the lab's `cor_cache.py` measures a candidate's colour):
/// sRGB gamma removed, D65 white, L scaled to 0..255, a and b shifted by 128, each rounded to a whole level.
public enum BallColor {
  public static func lab8(_ r: Double, _ g: Double, _ b: Double) -> (L: Double, a: Double, b: Double) {
    func lin(_ c: Double) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
    let R = lin(r), G = lin(g), B = lin(b)
    let X = (0.412453 * R + 0.357580 * G + 0.180423 * B) / 0.950456
    let Y = 0.212671 * R + 0.715160 * G + 0.072169 * B
    let Z = (0.019334 * R + 0.119193 * G + 0.950227 * B) / 1.088754
    func f(_ t: Double) -> Double { t > 0.008856 ? cbrt(t) : 7.787 * t + 16.0 / 116.0 }
    let L = Y > 0.008856 ? 116 * cbrt(Y) - 16 : 903.3 * Y
    let a = 500 * (f(X) - f(Y)) + 128, bb = 200 * (f(Y) - f(Z)) + 128
    func q(_ v: Double) -> Double { min(255, max(0, v.rounded())) }
    return (q(L * 255 / 100), q(a), q(bb))
  }
}
