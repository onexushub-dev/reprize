import AVFoundation
import CoreImage
import CoreML
import Foundation

/// Basketball's ball verifier and ball colour (2026-12-10, `BallSport.choice`; lab `verificador.py` floor 0.2 and
/// `escolha.py` `cor`). The verifier is the Reprize Studio's `BallVerifier` (the same picture, crop and resize, so the
/// probabilities match the lab's), moved here so the phone runs it: a tiny network looks at each candidate (a square 3x
/// its box, as 32x32 RGB) and its score becomes `score x (0.2 + 0.8 x p)`. On the same picture each candidate's colour
/// is measured (Lab a, b of the middle half of its box, as OpenCV's 8-bit conversion), for `BallChoice.color`.
///
/// What it finds is kept next to the detections (`<clip>.balldet.ver.json`, by picture time), so a changed cut only
/// looks at the new pictures.
enum BallVerify {
  static let modelName = "ball_verifier_basket_v1"
  static let floor = 0.2
  static let side = 32
  static let context = 3.0
  /// The lab's frames are 1280 px on their long side.
  static let frameLong = 1280.0

  enum Failure: Error { case noModel }

  private static let lock = NSLock()
  private static var loaded: MLModel?

  static func model() throws -> MLModel {
    lock.lock(); defer { lock.unlock() }
    if let m = loaded { return m }
    var url = try BallAnalyzer.Detector.modelURL(modelName)
    if url == nil {
      // studio-cli and `swift run`: the Reprize Studio's Models folder (as its own verifier found it)
      let repo = URL(fileURLWithPath: #filePath).resolvingSymlinksInPath().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent()
      let u = repo.appendingPathComponent("reprize-studio/Models/\(modelName).mlmodelc")
      if FileManager.default.fileExists(atPath: u.path) { url = u }
    }
    guard let u = url else { throw Failure.noModel }
    let config = MLModelConfiguration()
    config.computeUnits = .cpuOnly  // ~65 thousand parameters: the CPU is faster than a trip to the Neural Engine
    let m = try MLModel(contentsOf: u, configuration: config)
    loaded = m
    return m
  }

  /// The detections with the verifier's scores and every candidate's colour. `cachePath`: kept results by picture time.
  static func apply(video: ClipScan.Video, detections dets: [BallFraming.Detection],
                    cachePath: String) throws -> [BallFraming.Detection] {
    struct Kept { var p: [Double]; var ab: [[Double]?] }
    var kept: [Double: Kept] = [:]
    if let f = ClipScan.readJSON(cachePath) as? [String: Any], f["model"] as? String == modelName,
       let frames = f["frames"] as? [[String: Any]] {
      for fr in frames {
        guard let t = (fr["t"] as? NSNumber)?.doubleValue, let p = fr["p"] as? [NSNumber] else { continue }
        let ab = (fr["ab"] as? [Any] ?? []).map { ($0 as? [NSNumber])?.map { $0.doubleValue } }
        kept[t] = Kept(p: p.map { $0.doubleValue }, ab: ab)
      }
    }
    let want = dets.filter { d in !d.candidates.isEmpty && kept[d.tMs].map { $0.p.count != d.candidates.count } ?? true }
      .map { $0.tMs }.sorted()
    if !want.isEmpty {
      let net = try model()
      try Frames.read(video: video, times: want) { k, cg in
        let pic = Picture(cg)
        guard let d = dets.first(where: { abs($0.tMs - want[k]) < 0.5 }) else { return }
        let cands = d.candidates.map { [$0.cx, $0.cy, $0.width, $0.height, $0.score] }
        let p = try probabilities(net, pic, cands)
        kept[d.tMs] = Kept(p: p, ab: d.candidates.map { color(pic, $0) })
      }
      let out: [[String: Any]] = kept.keys.sorted().map { t in
        let k = kept[t]!
        return ["t": t, "p": k.p.map { ($0 * 10_000).rounded() / 10_000 },
                "ab": k.ab.map { $0.map { $0.map { ($0 * 10).rounded() / 10 } } as Any? ?? NSNull() }]
      }
      ClipScan.writeJSON(["v": 1, "model": modelName, "frames": out], to: cachePath)
    }
    return dets.map { d in
      guard let k = kept[d.tMs], k.p.count == d.candidates.count else { return d }
      var e = d
      for i in e.candidates.indices {
        let s = e.candidates[i].score * (floor + (1 - floor) * k.p[i])
        e.candidates[i].score = (s * 10_000).rounded() / 10_000
        e.candidates[i].ab = i < k.ab.count ? k.ab[i] : nil
      }
      return e
    }
  }

  /// Lab a, b (OpenCV's 8-bit Lab: a + 128, b + 128) averaged over the middle half of the candidate's box (at least
  /// 2 px each way), as `cor_cache.py` measures it.
  static func color(_ pic: Picture, _ c: BallCandidate) -> [Double]? {
    let W = Double(pic.width), H = Double(pic.height)
    let x = c.cx * W, y = c.cy * H, w = max(2, c.width * W * 0.5), h = max(2, c.height * H * 0.5)
    let x0 = Int(max(0, x - w / 2)), x1 = Int(min(W, x + w / 2)) + 1
    let y0 = Int(max(0, y - h / 2)), y1 = Int(min(H, y + h / 2)) + 1
    var sa = 0.0, sb = 0.0, n = 0.0
    for yy in y0..<min(y1, pic.height) {
      for xx in x0..<min(x1, pic.width) {
        let i = 3 * (yy * pic.width + xx)
        let lab = BallColor.lab8(Double(pic.px[i]), Double(pic.px[i + 1]), Double(pic.px[i + 2]))
        sa += lab.a; sb += lab.b; n += 1
      }
    }
    return n > 0 ? [sa / n, sb / n] : nil
  }

  /// Reads the video once, front to back, and hands over the frame closest to each of `times` (ms, sorted), upright
  /// and scaled to `frameLong` px on its long side (the Studio's `BallVerifier.Frames`, synchronous).
  enum Frames {
    static func read(video: ClipScan.Video, times: [Double], each: (Int, CGImage) throws -> Void) throws {
      guard !times.isEmpty else { return }
      let reader = try AVAssetReader(asset: video.asset)
      let first = max(0, times[0] / 1000 - 0.1), last = times[times.count - 1] / 1000 + 0.1
      reader.timeRange = CMTimeRange(start: CMTime(seconds: first, preferredTimescale: 600_000),
                                     end: CMTime(seconds: last, preferredTimescale: 600_000))
      let out = AVAssetReaderTrackOutput(track: video.track, outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
      out.alwaysCopiesSampleData = false
      reader.add(out)
      guard reader.startReading() else { throw reader.error ?? Failure.noModel }
      defer { reader.cancelReading() }
      // No colour management: the decoder's RGB as it is, like ffmpeg made the lab's frames.
      let ctx = CIContext(options: [.cacheIntermediates: false, .workingColorSpace: NSNull(), .outputColorSpace: NSNull()])
      func picture(_ sb: CMSampleBuffer) -> CGImage? {
        guard let pb = CMSampleBufferGetImageBuffer(sb) else { return nil }
        var img = CIImage(cvPixelBuffer: pb, options: [.colorSpace: NSNull()]).oriented(video.orientation)
        img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
        let scale = min(1, frameLong / max(img.extent.width, img.extent.height))
        if scale < 1 {
          img = img.applyingFilter("CILanczosScaleTransform", parameters: [kCIInputScaleKey: scale,
                                                                          kCIInputAspectRatioKey: 1.0])
        }
        let w = (img.extent.width).rounded(), h = (img.extent.height).rounded()
        return ctx.createCGImage(img, from: CGRect(x: 0, y: 0, width: w, height: h),
                                 format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB))
      }
      var k = 0
      var prev: (t: Double, sb: CMSampleBuffer)?
      while k < times.count, let sb = out.copyNextSampleBuffer() {
        let t = CMSampleBufferGetPresentationTimeStamp(sb).seconds * 1000
        while k < times.count && t >= times[k] - 0.5 {
          let use = prev.map { abs($0.t - times[k]) < abs(t - times[k]) ? $0.sb : sb } ?? sb
          if let cg = picture(use) { try autoreleasepool { try each(k, cg) } }
          k += 1
        }
        prev = (t, sb)
      }
    }
  }

  /// One picture as RGB floats 0..1, top row first (the lab's frame).
  struct Picture {
    let width: Int, height: Int
    var px: [Float]
    init(_ cg: CGImage) {
      width = cg.width; height = cg.height
      var rgba = [UInt8](repeating: 0, count: width * height * 4)
      let ctx = CGContext(data: &rgba, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                          space: CGColorSpace(name: CGColorSpace.sRGB)!,
                          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
      ctx.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
      px = [Float](repeating: 0, count: width * height * 3)
      for i in 0..<(width * height) {
        px[3 * i] = Float(rgba[4 * i]) / 255
        px[3 * i + 1] = Float(rgba[4 * i + 1]) / 255
        px[3 * i + 2] = Float(rgba[4 * i + 2]) / 255
      }
    }
  }

  static func probabilities(_ net: MLModel, _ pic: Picture, _ cands: [[Double]]) throws -> [Double] {
    guard !cands.isEmpty else { return [] }
    let n = cands.count, S = side
    let arr = try MLMultiArray(shape: [NSNumber(value: n), 3, NSNumber(value: S), NSNumber(value: S)], dataType: .float32)
    let ptr = arr.dataPointer.bindMemory(to: Float.self, capacity: n * 3 * S * S)
    let W = Double(pic.width), H = Double(pic.height)
    let minSide = 6.0 * max(W, H) / frameLong
    for (k, c) in cands.enumerated() {
      let s = max(minSide, context * max(c[2] * W, c[3] * H))
      let cx = c[0] * W, cy = c[1] * H
      // PIL: crop to the rounded box (black outside the picture), then resize to 32x32
      let x0 = Int((cx - s / 2).rounded()), y0 = Int((cy - s / 2).rounded())
      let x1 = Int((cx + s / 2).rounded()), y1 = Int((cy + s / 2).rounded())
      let patch = resize(pic, x0: x0, y0: y0, w: max(1, x1 - x0), h: max(1, y1 - y0), to: S)
      let base = k * 3 * S * S
      for ch in 0..<3 {
        for i in 0..<(S * S) { ptr[base + ch * S * S + i] = patch[3 * i + ch] }
      }
    }
    let input = try MLDictionaryFeatureProvider(dictionary: ["patches": MLFeatureValue(multiArray: arr)])
    let outFeat = try net.prediction(from: input)
    guard let p = outFeat.featureValue(for: "ball")?.multiArrayValue else { return Array(repeating: 1, count: n) }
    return (0..<n).map { p[$0].doubleValue }
  }

  /// PIL's BILINEAR resize (a triangle filter whose support grows with the scale when shrinking), separable, on the box
  /// x0..<x0+w, y0..<y0+h of the picture (black outside it, as PIL's crop).
  static func resize(_ pic: Picture, x0: Int, y0: Int, w: Int, h: Int, to S: Int) -> [Float] {
    func weights(_ inSize: Int) -> [(start: Int, w: [Float])] {
      let scale = Double(inSize) / Double(S)
      let fs = max(scale, 1.0)
      let support = 1.0 * fs
      return (0..<S).map { o in
        let center = (Double(o) + 0.5) * scale
        let lo = max(0, Int(center - support + 0.5)), hi = min(inSize, Int(center + support + 0.5))
        var ws: [Float] = []
        var total = 0.0
        for j in lo..<max(lo, hi) {
          let x = (Double(j) - center + 0.5) / fs
          let v = max(0, 1 - abs(x))
          ws.append(Float(v)); total += v
        }
        return (lo, total > 0 ? ws.map { $0 / Float(total) } : ws)
      }
    }
    let wx = weights(w), wy = weights(h)
    func at(_ x: Int, _ y: Int, _ ch: Int) -> Float {
      let X = x0 + x, Y = y0 + y
      guard X >= 0, Y >= 0, X < pic.width, Y < pic.height else { return 0 }
      return pic.px[3 * (Y * pic.width + X) + ch]
    }
    var tmp = [Float](repeating: 0, count: S * h * 3)
    for y in 0..<h {
      for o in 0..<S {
        let (st, ws) = wx[o]
        for ch in 0..<3 {
          var acc: Float = 0
          for (j, v) in ws.enumerated() { acc += v * at(st + j, y, ch) }
          tmp[3 * (y * S + o) + ch] = acc
        }
      }
    }
    var out = [Float](repeating: 0, count: S * S * 3)
    for oy in 0..<S {
      let (st, ws) = wy[oy]
      for ox in 0..<S {
        for ch in 0..<3 {
          var acc: Float = 0
          for (j, v) in ws.enumerated() { acc += v * tmp[3 * ((st + j) * S + ox) + ch] }
          out[3 * (oy * S + ox) + ch] = acc
        }
      }
    }
    return out
  }
}
