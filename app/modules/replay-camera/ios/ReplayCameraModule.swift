import AVFoundation
import ExpoModulesCore
import GameController
import Speech

struct SessionOptions: Record {
  @Field var lens: String = "ultraWide"
  /// Where zoom is continuous (here) the starting zoom: 0.5 = ultra-wide, 1 = wide. Absent = the lens decides.
  @Field var zoom: Double?
  @Field var maxQuality: String = "1080p60"
  @Field var bufferSeconds: Double = 60
  /// The setup screen's camera: preview only, 30 fps at most, no buffer until `startBuffering` (2026-11-08 spec §3.1).
  @Field var preview: Bool = false
}

struct SaveClipOptions: Record {
  @Field var source: String = "screen"
  @Field var at: Double = 0
  /// How much of the buffer the file keeps, from its end; 0 = the whole buffer (older callers).
  @Field var keepMs: Double = 0
}

final class ReplayException: Exception, @unchecked Sendable {
  private let errorCode: String
  private let detail: String

  init(_ code: String, _ detail: String) {
    errorCode = code
    self.detail = detail
    super.init()
  }

  override var code: String { errorCode }
  override var reason: String { detail }

  static func from(_ failure: ReplayEngine.Failure) -> ReplayException {
    switch failure {
    case .lowStorage: return ReplayException("LOW_STORAGE", "Less than 500 MB free")
    case .permission: return ReplayException("CAMERA_PERMISSION", "Camera permission not granted")
    case .unavailable(let e): return ReplayException("CAMERA_UNAVAILABLE", "\(e)")
    case .noSession: return ReplayException("NO_SESSION", "No replay session is running")
    case .encoder(let e): return ReplayException("ENCODER_FAILED", e.map { "\($0)" } ?? "encoder failed")
    }
  }
}

struct CropRect: Record {
  @Field var x: Double = 0
  @Field var y: Double = 0
  @Field var width: Double = 1
  @Field var height: Double = 1
}

struct FocusOption: Record {
  @Field var path: String = ""
  @Field var aspect: String = "landscape"
  /// Seguir a Bola: the crop fills the whole frame (a 9:16 crop in a 9:16 frame), not the video's fitted spot.
  @Field var fill: Bool = false
}

struct ExportClipOptions: Record {
  @Field var clipPath: String = ""
  @Field var startMs: Double = 0
  @Field var endMs: Double = 0
  @Field var speed: Double = 1
  @Field var muted: Bool = false
  @Field var rotation: Int = 0
  @Field var crop: CropRect?
  @Field var focus: FocusOption?
  @Field var width: Int = 1080
  @Field var height: Int = 1920
  @Field var overlayPngPath: String?
  @Field var background: String = "#0A0A0A"
  /// Names the export for `onExportProgress` and `cancelExport` (2026-11-23); nil = neither.
  @Field var exportId: String?
}

struct AnalyzeFocusOptions: Record {
  @Field var clipPath: String = ""
  @Field var startMs: Double = 0
  @Field var endMs: Double = 0
  @Field var outPath: String = ""
  /// Where the people of each analysed picture are kept, so a stopped analysis goes on from there ("" = not kept).
  @Field var peoplePath: String = ""
  @Field var debug: Bool = false
  /// TEMP(lab-4k): analyse one frame every `everyMs` (100 = today, 200 = the 5 fps test); the file keeps 100 ms rows.
  @Field var everyMs: Double = 100
}

/// Seguir a Bola (spec 2026-11-09 §4.3): the cut, the detections cache, the framing file and today's Modo Foco file.
struct AnalyzeBallOptions: Record {
  @Field var clipPath: String = ""
  @Field var startMs: Double = 0
  @Field var endMs: Double = 0
  @Field var detPath: String = ""
  @Field var outPath: String = ""
  @Field var focusPath: String = ""
  /// The sport whose profile (`BallSport`: model, path, camera, zoom, verdict) is used; basketball by default.
  @Field var sport: String = "basquete"
  /// TEMP(lab-4k): frames wider than this are scaled down before the tiles (0 = native size, today).
  @Field var maxWidth: Int = 0
  /// The range, interval and people file of the clip's Jogadores analysis: when `focusPath` is missing or has no person
  /// boxes, Bola finds the people in its own pass and writes that file (plan 2026-11-12, I1). No range = never.
  @Field var focusStartMs: Double = 0
  @Field var focusEndMs: Double = 0
  @Field var focusEveryMs: Double = 100
  @Field var peoplePath: String = ""
  /// TEMP(lab-pass): the people and ball detectors one after the other on each frame, to time against side by side.
  @Field var sequential: Bool = false
  /// TEMP(lab-motion): only the tiles where the picture changed go to the ball model (lab tests 53 and 54).
  @Field var motionTiles: Bool = false
  /// Tennis: search the far band again enlarged (Bola's framing; false when only Jogadores is wanted).
  @Field var farBand: Bool = true
  /// Tennis: where Jogadores' framing (the câmera de tênis) is written, in Bola's format ("" = not written).
  @Field var playersOutPath: String = ""
}

/// Seguir a Bola, kept out of `definition()` like the other do/catch helpers.
private func analyzeBallResult(_ o: AnalyzeBallOptions) async throws -> [String: Any] {
  guard let sport = BallSport.of(o.sport) else {
    throw ReplayException("BALL_FAILED", "No Seguir a Bola for the sport \(o.sport)")
  }
  do {
    let players = BallAnalyzer.Players(startMs: o.focusStartMs, endMs: o.focusEndMs, everyMs: o.focusEveryMs,
                                       peoplePath: o.peoplePath)
    let r = try await BallAnalyzer.analyze(clipPath: o.clipPath, startMs: o.startMs, endMs: o.endMs, detPath: o.detPath,
                                           outPath: o.outPath, focusPath: o.focusPath, sport: sport,
                                           maxWidth: o.maxWidth, players: players, sideBySide: !o.sequential,
                                           motionTiles: o.motionTiles, farBand: o.farBand,
                                           playersPath: o.playersOutPath)
    // Test 47a: "unsuitable" = analysed (or judged before), but the mode would not look good: reason says why
    return ["status": r.verdict.isEmpty ? "ready" : "unsuitable", "reason": r.verdict, "analysed": r.analysed,
            "reused": r.reused, "ballFrames": r.ballFrames, "trustedFrames": r.trustedFrames,
            "ballShare": r.ballShare, "zoom": r.zoom, "elapsedMs": r.elapsedMs, "focus": r.focus,
            "stages": r.stages.json, "panP95": r.panP95, "turnsPer10s": r.turnsPer10s,
            "playSeconds": r.playSeconds, "farBand": r.farBand]
  } catch BallAnalyzer.Failure.cancelled {
    throw ReplayException("CANCELLED", "Ball analysis cancelled")
  } catch BallAnalyzer.Failure.interrupted {
    throw ReplayException("BALL_INTERRUPTED", "Ball analysis interrupted (app in the background)")
  } catch BallAnalyzer.Failure.hot {
    throw ReplayException("BALL_HOT", "Ball analysis stopped: the phone is too hot")
  } catch BallAnalyzer.Failure.noModel {
    throw ReplayException("BALL_NO_MODEL", "The ball model is missing from this build")
  } catch {
    throw ReplayException("BALL_FAILED", "\(error)")
  }
}

/// Seguir a Bola's first-use probe: ms for one 19-region frame.
private func probeBallResult() async throws -> Double {
  do {
    return try await BallAnalyzer.probe()
  } catch BallAnalyzer.Failure.noModel {
    throw ReplayException("BALL_NO_MODEL", "The ball model is missing from this build")
  } catch {
    throw ReplayException("BALL_FAILED", "\(error)")
  }
}

/// Kept out of `definition()`: the module's result builder is big enough that a do/catch inside it makes the type
/// checker give up ("failed to produce diagnostic").
private func concatVideosResult(paths: [String], outPath: String) async throws -> [String: Any] {
  do {
    let result = try await VideoConcat.concat(paths: paths, outPath: outPath)
    return ["path": result.path, "durationMs": result.durationMs]
  } catch VideoConcat.Failure.mismatch {
    throw ReplayException("CONCAT_MISMATCH", "the clips differ in size or codec")
  } catch {
    throw ReplayException("ENCODER_FAILED", "\(error)")
  }
}

private func cutClipResult(inPath: String, outPath: String, startMs: Double, endMs: Double, muted: Bool) async throws
  -> [String: Any]
{
  do {
    let result = try await ClipCut.cut(inPath: inPath, outPath: outPath, startMs: startMs, endMs: endMs, muted: muted)
    return ["path": result.path, "durationMs": result.durationMs]
  } catch {
    throw ReplayException("CUT_FAILED", "\(error)")
  }
}

public class ReplayCameraModule: Module {
  private var engine: ReplayEngine { ReplayEngine.shared }

  public func definition() -> ModuleDefinition {
    Name("ReplayCamera")

    Events("onTrigger", "onThermalChange", "onInterrupted", "onResumed", "onError", "onGestureDebug", "onGestureTrace", "onWatchStatus",
           "onRemoteStatus", "onRemoteState", "onRemoteResult", "onRemotePairing", "onRemoteStop",
           "onRemoteStart", "onRemoteFrame", "onRemoteCheck", "onRemoteVoice", "onCaptureButton", "onAudioChange",
           "onDiag", // onDiag: TEMP(diag-remote)
           "onBallProgress", "onUploadProgress", "onUploadDone", "onUploadRetry", "onDownloadDone", "onDownloadRetry",
           "onExportProgress")

    OnCreate {
      self.engine.emit = { [weak self] name, body in self?.sendEvent(name, body) }
      WatchBridge.shared.emit = { [weak self] name, body in self?.sendEvent(name, body) }
      RemoteHost.shared.emit = { [weak self] name, body in self?.sendEvent(name, body) }
      RemoteController.shared.emit = { [weak self] name, body in self?.sendEvent(name, body) }
      RemoteVoice.shared.emit = { [weak self] name, body in self?.sendEvent(name, body) }
      ClipExporter.onProgress = { [weak self] exportId, progress in
        self?.sendEvent("onExportProgress", ["exportId": exportId, "progress": progress])
      }
      BallAnalyzer.emit = { [weak self] clipPath, done, total, state in
        self?.sendEvent("onBallProgress", ["clipPath": clipPath, "done": done, "total": total, "state": state])
      }
      WatchBridge.shared.preview = self.engine.watchPreview
      self.engine.remotePreview.onFrame = { RemoteHost.shared.sendFrame($0) }
      RemoteHost.shared.onPreview = { [weak self] on in self?.engine.remotePreview.ask(on) }
      WatchBridge.shared.activate()
      BackgroundUploader.shared.emit = { [weak self] name, body in self?.sendEvent(name, body) }
      BackgroundUploader.shared.restore()
      BackgroundDownloader.shared.emit = { [weak self] name, body in self?.sendEvent(name, body) }
      BackgroundDownloader.shared.restore()
    }

    AsyncFunction("startSession") { (opts: SessionOptions) in
      do {
        try self.engine.start(lens: opts.lens, zoom: opts.zoom, maxQuality: opts.maxQuality, bufferSeconds: opts.bufferSeconds,
                              preview: opts.preview)
      } catch let failure as ReplayEngine.Failure {
        throw ReplayException.from(failure)
      }
    }

    AsyncFunction("startBuffering") { (promise: Promise) in
      self.engine.startBuffering { promise.resolve(nil) }
    }

    // The setup screen paused for inactivity: the preview camera at its lowest rate, still running for the remote.
    Function("setCameraIdle") { (on: Bool) in self.engine.setIdle(on) }

    AsyncFunction("stopSession") { (promise: Promise) in
      self.engine.stop { promise.resolve(nil) }
    }

    AsyncFunction("saveClip") { (o: SaveClipOptions, promise: Promise) in
      self.engine.saveClip(keepSeconds: o.keepMs / 1000) { result in
        switch result {
        case .success(let clip):
          promise.resolve(["clipPath": clip.path, "durationMs": clip.durationMs, "shortSide": clip.shortSide])
        case .failure(let failure): promise.reject(ReplayException.from(failure))
        }
      }
    }

    // The phone's physical position from the accelerometer, so the setup screen can get out of the way when it is on its side.
    Function("getUpright") { () -> String in
      switch self.engine.gesture.currentUpright() {
      case .portrait: return "portrait"
      case .portraitUpsideDown: return "portraitUpsideDown"
      case .landscapeLeft: return "landscapeLeft"
      case .landscapeRight: return "landscapeRight"
      }
    }

    // The raw accelerometer reading, so the setup screen can ask for a phone truly on its side (nil before the first one).
    Function("getGravity") { () -> [String: Double]? in
      guard let g = self.engine.gesture.currentGravity() else { return nil }
      return ["x": g.x, "y": g.y, "z": g.z]
    }

    // Screen economy while recording: the JS side dims the picture (the camera stays in view, 2026-11-21); nothing
    // native changes, and the phone's brightness is never touched. Kept so older JS keeps working.
    Function("setScreenEconomy") { (on: Bool) in
      DispatchQueue.main.async { MainActor.assumeIsolated { ScreenEconomy.set(on, pausePreview: false) } }
    }

    // Screen economy on the remote phone: nothing native to stop (the screen dims on the JS side); kept for older JS.
    Function("setRemoteScreenDim") { (on: Bool) in
      DispatchQueue.main.async {
        MainActor.assumeIsolated { ScreenEconomy.set(on, pausePreview: false) }
      }
    }

    // The phone's real output volume. The volume remote reads presses as volume changes and parks the volume after
    // each one; the volume library reports its hidden slider instead, which goes stale (2026-10-28 field log).
    Function("outputVolume") { () -> Double in Double(AVAudioSession.sharedInstance().outputVolume) }

    // The Bluetooth remote as a capture event (iOS 17.2+, see CaptureButtons): true while a screen listens to it.
    // Returns whether this phone delivers them; the volume path keeps working either way.
    Function("setCaptureButtons") { (enabled: Bool) -> Bool in
      DispatchQueue.main.async { MainActor.assumeIsolated { CaptureButtons.shared.set(enabled) } }
      return CaptureButtons.supported
    }

    // The BLE peripherals iOS holds connected now: how the app sees the Bluetooth selfie remote (BluetoothProbe).
    // `ask` false never makes iOS ask for Bluetooth: it answers "notDetermined" instead.
    AsyncFunction("bluetoothConnected") { (ask: Bool, promise: Promise) in
      BluetoothProbe.shared.run(ask: ask) { promise.resolve($0) }
    }

    // Whether iOS holds a hardware keyboard connected now. A Bluetooth selfie remote is one (a HID keyboard that presses
    // "volume up"), classic-Bluetooth ones included, which BluetoothProbe never sees: how a volume-up press is told from
    // the iPhone's own "+" button (2026-12-02).
    Function("hardwareKeyboard") { () -> Bool in GCKeyboard.coalesced != nil }

    // TEMP(diag-remote): what the capture-event path has installed right now (window, previews, camera, MPVolumeView).
    AsyncFunction("diagCaptureState") { (promise: Promise) in
      DispatchQueue.main.async { MainActor.assumeIsolated { promise.resolve(CaptureButtons.shared.diagState()) } }
    }

    // TEMP(diag-remote): the audio session the volume remote depends on.
    Function("diagAudioState") { () -> String in ReplayEngine.audioState() }

    // TEMP(diag-remote): battery, charging and heat in one line (Modo Foco cost in the field test).
    Function("diagPower") { () -> String in ReplayEngine.powerState() }

    // Whether this phone records a quality ("2160p30" = 4K) with the camera the app opens; asked before a game starts.
    Function("supportsQuality") { (quality: String) -> Bool in CaptureController.supports(quality: quality) }

    // The microphone mute, before or during a game (2026-12-02): the recording gets silence, the voice command still hears.
    Function("setMicMuted") { (muted: Bool) in
      self.engine.micMute.muted = muted
    }

    Function("setGestureEnabled") { (enabled: Bool) in
      self.engine.gesture.enabled = enabled
    }

    /// Gesture test (spike screen): emit onGestureTrace for every sample.
    Function("setGestureTrace") { (enabled: Bool) in
      self.engine.gesture.traceEnabled = enabled
    }

    // Continuous zoom: 0.5x (ultra-wide) to 5x, one virtual camera so crossing 1x never restarts the session.
    Function("getZoomRange") { () -> [String: Any] in
      let range = CaptureController.zoomRange()
      return ["min": range.min, "max": range.max, "continuous": true]
    }

    Function("setZoom") { (factor: Double, animated: Bool) in
      self.engine.capture.setZoom(factor, animated: animated)
    }

    Function("signalSaved") { (sound: Bool, flash: Bool) in
      self.engine.feedback.saved(sound: sound, flash: flash, activeCamera: self.engine.capture.camera)
    }

    // "started" | "ended": a recording started or ended from the remote's hold, with its own sound and torch pattern.
    Function("signalAction") { (kind: String, sound: Bool, flash: Bool) in
      self.engine.feedback.action(kind, sound: sound, flash: flash, activeCamera: self.engine.capture.camera)
    }

    AsyncFunction("exportClip") { (o: ExportClipOptions) async throws -> [String: Any] in
      do {
        var options = ClipExporter.Options(
          clipPath: o.clipPath, startMs: o.startMs, endMs: o.endMs, speed: o.speed, muted: o.muted,
          rotation: o.rotation,
          crop: o.crop.map { CGRect(x: $0.x, y: $0.y, width: $0.width, height: $0.height) },
          width: o.width, height: o.height, overlayPngPath: o.overlayPngPath, background: UIColor(hex: o.background))
        options.focus = o.focus.map { (path: $0.path, aspect: $0.aspect, fill: $0.fill) }
        options.exportId = o.exportId
        let result = try await ClipExporter.export(options)
        return ["path": result.path, "durationMs": result.durationMs]
      } catch ClipExporter.Failure.cancelled {
        throw ReplayException("CANCELLED", "export cancelled")
      } catch {
        throw ReplayException("ENCODER_FAILED", "\(error)")
      }
    }

    AsyncFunction("shareToInstagramStory") { (videoPath: String, metaAppId: String) async -> String in
      await InstagramStory.share(videoPath: videoPath, metaAppId: metaAppId) ? "opened" : "unavailable"
    }

    AsyncFunction("shareFiles") { (paths: [String]) async -> String in
      await MultiShare.share(paths: paths)
    }

    AsyncFunction("concatVideos") { (paths: [String], outPath: String) async throws -> [String: Any] in
      try await concatVideosResult(paths: paths, outPath: outPath)
    }

    // Sharing (2026-11-22): the sender's cut and silence in the file, passthrough only (never re-encoded).
    AsyncFunction("cutClip") { (inPath: String, outPath: String, startMs: Double, endMs: Double, muted: Bool) async throws -> [String: Any] in
      try await cutClipResult(inPath: inPath, outPath: outPath, startMs: startMs, endMs: endMs, muted: muted)
    }

    // Extra time after the app leaves the front (the shared clips' cuts, 2026-11-22).
    AsyncFunction("beginBackgroundWork") { (name: String) async -> Int in
      await BackgroundWork.begin(name: name)
    }

    AsyncFunction("endBackgroundWork") { (key: Int) async in
      await BackgroundWork.end(key: key)
    }

    AsyncFunction("createThumbnail") { (clipPath: String, atMs: Double) async throws -> String in
      try await ClipThumbnail.make(clipPath: clipPath, atMs: atMs)
    }

    AsyncFunction("findContentStart") { (clipPath: String) async -> Double in
      await ClipContent.firstPictureMs(clipPath: clipPath)
    }

    AsyncFunction("analyzeFocus") { (o: AnalyzeFocusOptions) async throws -> [String: Any] in
      do {
        let r = try await FocusAnalyzer.analyze(clipPath: o.clipPath, startMs: o.startMs, endMs: o.endMs,
                                                outPath: o.outPath, peoplePath: o.peoplePath, debug: o.debug,
                                                everyMs: o.everyMs)
        return ["status": r.ready ? "ready" : "none", "frames": r.frames, "reused": r.reused,
                "framesWithPeople": r.framesWithPeople, "meanPeople": r.meanPeople, "elapsedMs": r.elapsedMs,
                "stages": r.stages.json, "panP95": r.panP95, "turnsPer10s": r.turnsPer10s]
      } catch FocusAnalyzer.Failure.cancelled {
        throw ReplayException("CANCELLED", "Focus analysis cancelled")
      } catch FocusAnalyzer.Failure.interrupted {
        throw ReplayException("FOCUS_INTERRUPTED", "Focus analysis interrupted (app in the background)")
      } catch {
        throw ReplayException("FOCUS_FAILED", "\(error)")
      }
    }

    Function("cancelFocus") { (clipPath: String) in FocusAnalyzer.cancel(clipPath: clipPath) }

    AsyncFunction("analyzeBall") { (o: AnalyzeBallOptions) async throws -> [String: Any] in
      try await analyzeBallResult(o)
    }

    Function("cancelBall") { (clipPath: String) in BallAnalyzer.cancel(clipPath: clipPath) }
    Function("cancelExport") { (exportId: String) in ClipExporter.cancel(exportId) }

    AsyncFunction("classifySport") { (clipPath: String, startMs: Double, endMs: Double) async -> [String: Double] in
      await SportCheck.classify(clipPath: clipPath, startMs: startMs, endMs: endMs)
    }

    AsyncFunction("probeBall") { () async throws -> Double in
      try await probeBallResult()
    }

    Function("getWatchStatus") { () -> String in WatchBridge.shared.status }

    Function("watchSync") { (recording: Bool, clipCount: Int, startedAt: Double?) in
      WatchBridge.shared.sync(recording: recording, clipCount: clipCount, startedAt: startedAt)
    }

    Function("watchSetSaveAllowed") { (allowed: Bool) in
      WatchBridge.shared.setSaveAllowed(allowed)
    }

    Function("watchSignal") { (saved: Bool) in
      WatchBridge.shared.signal(saved: saved)
    }

    // Second iPhone as a remote. Camera phone side:
    Function("remoteHostStart") { RemoteHost.shared.start() }

    Function("remoteHostStop") { RemoteHost.shared.stop() }

    Function("remoteHostBeginPairing") { () -> [String: Any]? in
      guard let pairing = RemoteHost.shared.beginPairing() else { return nil }
      return ["url": pairing.url, "code": pairing.code, "expiresAt": pairing.expiresAt, "qrPath": pairing.qrPath]
    }

    Function("remoteHostEndPairing") { RemoteHost.shared.endPairing() }

    Function("remoteHostPeers") { () -> [[String: Any]] in
      RemoteHost.shared.peers.map { ["id": $0.id, "name": $0.name, "connected": RemoteHost.shared.isConnected(id: $0.id)] }
    }

    // "Are you there?" to one paired remote; the answer arrives as `onRemoteCheck`.
    Function("remoteHostCheck") { (id: String) in RemoteHost.shared.check(id: id) }

    Function("remoteHostRemove") { (id: String) in RemoteHost.shared.remove(id: id) }

    Function("remoteHostControllers") { () -> Int in RemoteHost.shared.controllers }

    Function("remoteSync") { (recording: Bool, clipCount: Int, startedAt: Double?) in
      RemoteHost.shared.sync(recording: recording, clipCount: clipCount, startedAt: startedAt)
    }

    Function("remoteSignal") { (saved: Bool) in RemoteHost.shared.signal(saved: saved) }

    // Remote phone side:
    Function("remoteControllerStart") { RemoteController.shared.start() }

    Function("remoteControllerStop") { RemoteController.shared.stop() }

    Function("remoteControllerHost") { () -> [String: String]? in
      guard let host = RemoteController.shared.host else { return nil }
      return ["id": host.id, "name": host.name]
    }

    Function("remoteControllerForget") { RemoteController.shared.forget() }

    Function("remoteControllerPairWithLink") { (hostId: String, secret: String, hostName: String) in
      RemoteController.shared.pair(hostId: hostId, secret: secret, hostName: hostName)
    }

    Function("remoteControllerPairWithCode") { (code: String) in RemoteController.shared.pair(code: code) }

    Function("remoteControllerSave") { RemoteController.shared.save() }

    Function("remoteControllerEndRecording") { RemoteController.shared.endRecording() }

    Function("remoteControllerStartRecording") { RemoteController.shared.startRecording() }

    Function("remoteControllerPreview") { (on: Bool) in RemoteController.shared.preview(on) }

    // The save command by voice on the remote phone; heard commands arrive as `onRemoteVoice`.
    Function("remoteVoiceSetEnabled") { (on: Bool, locale: String) in
      RemoteVoice.shared.set(on, locale: VoiceLocale(rawValue: locale) ?? .enUS)
    }

    Function("getMicrophonePermission") { () -> String in
      switch AVCaptureDevice.authorizationStatus(for: .audio) {
      case .authorized: return "granted"
      case .notDetermined: return "undetermined"
      default: return "denied"
      }
    }

    AsyncFunction("requestMicrophonePermission") { (promise: Promise) in
      AVCaptureDevice.requestAccess(for: .audio) { promise.resolve($0) }
    }

    // The name this phone shows to the other one while pairing, and the way to change it.
    Function("remoteDeviceName") { () -> String in DeviceIdentity.name }

    Function("remoteSetDeviceName") { (name: String) in DeviceIdentity.setCustomName(name) }

    // The locale is the app's language as a tag ("pt-BR" or "en-US"); anything else is treated as English.
    Function("isVoiceSupported") { (locale: String) in VoiceTrigger.isSupported(VoiceLocale(rawValue: locale) ?? .enUS) }

    Function("getSpeechPermission") { () -> String in
      switch SFSpeechRecognizer.authorizationStatus() {
      case .authorized: return "granted"
      case .notDetermined: return "undetermined"
      default: return "denied"
      }
    }

    Function("setVoiceEnabled") { (enabled: Bool, locale: String) in
      self.engine.voice.setEnabled(enabled, locale: VoiceLocale(rawValue: locale) ?? .enUS)
    }

    AsyncFunction("requestSpeechPermission") { (promise: Promise) in
      VoiceTrigger.requestPermission { promise.resolve($0) }
    }

    Function("signalSaveFailed") { (sound: Bool) in
      self.engine.feedback.failed(sound: sound)
    }

    AsyncFunction("requestPermissions") { (promise: Promise) in
      ReplayEngine.requestPermissions { promise.resolve($0) }
    }

    View(ReplayCameraView.self) {}

    // Background upload of shared clips (sharing design §5.4, spike 1).
    Function("uploadStart") { (items: [UploadItem]) in BackgroundUploader.shared.start(items) }
    Function("uploadState") { () -> [[String: Any]] in BackgroundUploader.shared.state() }
    Function("uploadReset") { BackgroundUploader.shared.reset() }
    Function("uploadPause") { BackgroundUploader.shared.pause() }
    Function("uploadResume") { (cellular: Bool) in BackgroundUploader.shared.resume(cellular: cellular) }
    Function("uploadRemove") { (ids: [String]) in BackgroundUploader.shared.remove(ids) }
    Function("uploadRestore") { BackgroundUploader.shared.restore() }
    // Background download of received clips (sharing design §5.5).
    Function("downloadStart") { (items: [DownloadItem], paused: Bool) in BackgroundDownloader.shared.start(items, paused: paused) }
    Function("downloadState") { () -> [[String: Any]] in BackgroundDownloader.shared.state() }
    Function("downloadPause") { BackgroundDownloader.shared.pause() }
    Function("downloadResume") { BackgroundDownloader.shared.resume() }
    Function("downloadRemove") { (ids: [String]) in BackgroundDownloader.shared.remove(ids) }
    Function("downloadRestore") { BackgroundDownloader.shared.restore() }
    Function("downloadReset") { BackgroundDownloader.shared.reset() }

    // Spike 3 of the sharing design: children kept out of screenshots and screen recordings (CaptureShield.swift).
    View(CaptureShieldView.self) {
      Events("onShieldState")
      Prop("enabled") { (view: CaptureShieldView, on: Bool) in view.enabled = on }
    }
  }
}
