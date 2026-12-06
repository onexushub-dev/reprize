// Cut bench, ON THE MAC: what Apple's Vision sees in each labelled clip, 5 times a second over the clip's window, with the
// same requests the app can run on the phone: people (VNDetectHumanRectanglesRequest, the Modo Foco / gesture detector)
// and body pose (VNDetectHumanBodyPoseRequest, the gesture's), for the serve ("arm up") and players' positions.
// Writes signals/<id>.pose.json for every clip of dataset.json that has a label and no pose file yet.
//
// Usage (from docs/modelos/corte-automatico): bash mac-vision.sh
import AVFoundation
import Foundation
import Vision

let step = 0.2
let data = try! Data(contentsOf: URL(fileURLWithPath: "dataset.json"))
let clips = try! JSONSerialization.jsonObject(with: data) as! [[String: Any]]
try? FileManager.default.createDirectory(atPath: "signals", withIntermediateDirectories: true)

func r4(_ v: Double) -> Double { (v * 10000).rounded() / 10000 }

let joints: [VNHumanBodyPoseObservation.JointName] = [.nose, .neck, .leftWrist, .rightWrist, .leftShoulder, .rightShoulder, .root]

var done = 0
for c in clips {
  guard c["label"] is [Any], let id = c["id"] as? String, let file = c["file"] as? String,
        let win = c["window"] as? [Double], win.count == 2 else { continue }
  let out = "signals/\(id).pose.json"
  if FileManager.default.fileExists(atPath: out) { continue }
  let asset = AVURLAsset(url: URL(fileURLWithPath: file))
  let gen = AVAssetImageGenerator(asset: asset)
  gen.appliesPreferredTrackTransform = true
  gen.maximumSize = CGSize(width: 1920, height: 1920)
  let tol = CMTime(value: 1, timescale: 20)
  gen.requestedTimeToleranceBefore = tol
  gen.requestedTimeToleranceAfter = tol
  var frames: [[String: Any]] = []
  var t = win[0]
  while t < win[1] - 0.001 {
    autoreleasepool {
      var people: [[Double]] = []
      var poses: [[Double]] = []
      if let img = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) {
        let rects = VNDetectHumanRectanglesRequest()
        rects.upperBodyOnly = false
        let pose = VNDetectHumanBodyPoseRequest()
        try? VNImageRequestHandler(cgImage: img, options: [:]).perform([rects, pose])
        for o in rects.results ?? [] {
          let b = o.boundingBox  // origin bottom-left
          people.append([r4(Double(b.minX)), r4(Double(1 - b.maxY)), r4(Double(b.width)), r4(Double(b.height)), r4(Double(o.confidence))])
        }
        for o in pose.results ?? [] {
          guard let pts = try? o.recognizedPoints(.all) else { continue }
          var p: [VNHumanBodyPoseObservation.JointName: CGPoint] = [:]
          for j in joints { if let q = pts[j], q.confidence > 0.3 { p[j] = q.location } }
          let all = pts.values.filter { $0.confidence > 0.3 }.map { $0.location }
          guard all.count >= 4 else { continue }
          let minX = all.map { $0.x }.min()!, maxX = all.map { $0.x }.max()!
          let minY = all.map { $0.y }.min()!, maxY = all.map { $0.y }.max()!
          // how far the highest wrist is above the head, in torso lengths (> 0: an arm up, as in a serve or a smash)
          var up = -9.0
          let head = p[.nose] ?? p[.neck]
          let wrists = [p[.leftWrist], p[.rightWrist]].compactMap { $0 }
          if let head = head, let neck = p[.neck], let root = p[.root], let w = wrists.map({ $0.y }).max() {
            let torso = max(Double(neck.y - root.y), 0.01)
            up = Double(w - head.y) / torso
          }
          poses.append([r4(Double((minX + maxX) / 2)), r4(Double(1 - (minY + maxY) / 2)), r4(Double(maxY - minY)), r4(up)])
        }
      }
      frames.append(["people": people, "poses": poses])
    }
    t += step
  }
  let json: [String: Any] = ["id": id, "fps": 5, "frames": frames]
  let bytes = try! JSONSerialization.data(withJSONObject: json)
  try! bytes.write(to: URL(fileURLWithPath: out + ".tmp"))
  try? FileManager.default.removeItem(atPath: out)
  try! FileManager.default.moveItem(atPath: out + ".tmp", toPath: out)
  done += 1
  print(done, id, frames.count)
}
print("Done. Tell Claude.")
