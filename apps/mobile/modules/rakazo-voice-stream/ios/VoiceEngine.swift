import AVFAudio
import Foundation
import os

/// What the engine reports. The module turns each into a JavaScript event.
struct VoiceEngineEvents {
  var micPcm: (_ pcmBase64: String, _ seq: Int) -> Void
  var level: (_ mic: Double, _ out: Double) -> Void
  var playback: (_ state: String, _ generation: Int, _ playedMs: Int) -> Void
  var route: (_ route: String, _ echoCancellation: Bool) -> Void
  var interruption: (_ state: String) -> Void
  var error: (_ code: String, _ message: String) -> Void
}

struct VoiceEngineFailure: Error {
  let code: String
  let message: String
}

/// A value the audio threads read while the control queue writes it.
final class Atomic<Value>: @unchecked Sendable {
  private let lock = UnsafeMutablePointer<os_unfair_lock>.allocate(capacity: 1)
  private var stored: Value
  init(_ value: Value) {
    stored = value
    lock.initialize(to: os_unfair_lock())
  }
  deinit {
    lock.deinitialize(count: 1)
    lock.deallocate()
  }
  var value: Value {
    get {
      os_unfair_lock_lock(lock)
      defer { os_unfair_lock_unlock(lock) }
      return stored
    }
    set {
      os_unfair_lock_lock(lock)
      stored = newValue
      os_unfair_lock_unlock(lock)
    }
  }
  /// Reads and changes the value in one step.
  func update<Result>(_ change: (inout Value) -> Result) -> Result {
    os_unfair_lock_lock(lock)
    defer { os_unfair_lock_unlock(lock) }
    return change(&stored)
  }
}

/// Decides whether a captured chunk may leave. Muting takes the same lock the emit decision holds,
/// so once `setMuted(true)` returns no new chunk is handed on.
final class MicGate: @unchecked Sendable {
  private let lock = UnsafeMutablePointer<os_unfair_lock>.allocate(capacity: 1)
  private var muted = false
  init() { lock.initialize(to: os_unfair_lock()) }
  deinit {
    lock.deinitialize(count: 1)
    lock.deallocate()
  }
  func setMuted(_ value: Bool) {
    os_unfair_lock_lock(lock)
    muted = value
    os_unfair_lock_unlock(lock)
  }
  var isMuted: Bool {
    os_unfair_lock_lock(lock)
    defer { os_unfair_lock_unlock(lock) }
    return muted
  }
  func emitIfOpen(_ emit: () -> Void) {
    os_unfair_lock_lock(lock)
    defer { os_unfair_lock_unlock(lock) }
    if !muted { emit() }
  }
}

/// Converts the voice-processed microphone buffers to 24 kHz mono PCM16 and cuts them into chunks.
/// Runs on the engine's tap thread, so it keeps its own state and touches the control side only
/// through the gate and the level and sequence atomics.
final class MicPipeline {
  private let converter: AVAudioConverter
  private let monoFormat: AVAudioFormat
  private let ratio: Double
  private let chunkSamples: Int
  private let gate: MicGate
  private let level: Atomic<Float>
  private let sequence: Atomic<Int>
  private let emit: (String, Int) -> Void
  private var pending: [Int16] = []

  init?(
    input: AVAudioFormat, chunkMs: Int, gate: MicGate, level: Atomic<Float>, sequence: Atomic<Int>,
    emit: @escaping (String, Int) -> Void
  ) {
    guard input.sampleRate > 0, input.channelCount > 0,
      let mono = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: input.sampleRate, channels: 1, interleaved: false),
      let target = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: VoiceEngine.sampleRate, channels: 1, interleaved: true),
      let converter = AVAudioConverter(from: mono, to: target)
    else { return nil }
    self.converter = converter
    monoFormat = mono
    ratio = VoiceEngine.sampleRate / input.sampleRate
    chunkSamples = Int(VoiceEngine.sampleRate) * chunkMs / 1000
    self.gate = gate
    self.level = level
    self.sequence = sequence
    self.emit = emit
  }

  func process(_ buffer: AVAudioPCMBuffer) {
    if gate.isMuted {
      pending.removeAll(keepingCapacity: true)
      level.value = 0
      return
    }
    // Voice processing can deliver several channels; the first is the cleaned microphone.
    guard let channel = buffer.floatChannelData?[0], buffer.frameLength > 0,
      let mono = AVAudioPCMBuffer(pcmFormat: monoFormat, frameCapacity: buffer.frameLength),
      let target = AVAudioPCMBuffer(
        pcmFormat: converter.outputFormat,
        frameCapacity: AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64)
    else { return }
    mono.frameLength = buffer.frameLength
    mono.floatChannelData![0].update(from: channel, count: Int(buffer.frameLength))
    var supplied = false
    var failure: NSError?
    converter.convert(to: target, error: &failure) { _, status in
      if supplied {
        status.pointee = .noDataNow
        return nil
      }
      supplied = true
      status.pointee = .haveData
      return mono
    }
    guard failure == nil, let samples = target.int16ChannelData?[0], target.frameLength > 0 else { return }
    let converted = UnsafeBufferPointer(start: samples, count: Int(target.frameLength))
    level.value = Float(rms(converted))
    pending.append(contentsOf: converted)
    while pending.count >= chunkSamples {
      let chunk = pending.prefix(chunkSamples).withUnsafeBytes { Data($0) }
      pending.removeFirst(chunkSamples)
      let seq = sequence.update { (value: inout Int) -> Int in
        defer { value += 1 }
        return value
      }
      gate.emitIfOpen { emit(chunk.base64EncodedString(), seq) }
    }
  }

  private func rms(_ samples: UnsafeBufferPointer<Int16>) -> Double {
    guard !samples.isEmpty else { return 0 }
    var sum = 0.0
    for sample in samples {
      let value = Double(sample) / 32768
      sum += value * value
    }
    return (sum / Double(samples.count)).squareRoot()
  }
}

/// One AVAudioEngine for the whole call: voice-processed capture and generation-tagged playback.
/// Control state lives on one serial queue. The audio threads read only the gate and the atomics.
final class VoiceEngine: @unchecked Sendable {
  static let sampleRate = 24_000.0
  private static let levelInterval = DispatchTimeInterval.milliseconds(35)
  private static let levelGain = 4.0

  private let events: VoiceEngineEvents
  private let queue = DispatchQueue(label: "rakazo.voice-stream")
  private let gate = MicGate()
  private let micLevel = Atomic<Float>(0)
  private let outLevel = Atomic<Float>(0)
  private let sequence = Atomic<Int>(0)

  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var playFormat: AVAudioFormat?
  private var echoCancellation = false
  private var chunkMs = 20
  private var prebufferMs = 60
  private var observers: [NSObjectProtocol] = []
  private var levelTimer: DispatchSourceTimer?
  private var prebufferTimer: DispatchWorkItem?
  private var smoothedMic = 0.0
  private var smoothedOut = 0.0
  private var lastReported = (mic: 0.0, out: 0.0)

  // Playback accounting. `epoch` changes on every drop of the queue, so a completion from a buffer
  // that was dropped can never count as played.
  private var floor = 0
  private var generation = 0
  private var epoch = 0
  private var scheduledBuffers = 0
  private var bufferedMs = 0.0
  private var playing = false
  private var playedFrames = 0

  init(events: VoiceEngineEvents) {
    self.events = events
  }

  var capabilityEchoCancellation: Bool {
    #if targetEnvironment(simulator)
      return false
    #else
      return true
    #endif
  }

  func setMicMuted(_ muted: Bool) {
    gate.setMuted(muted)
  }

  func start(chunkMs: Int, prebufferMs: Int) throws -> (echoCancellation: Bool, route: String) {
    try queue.sync {
      if engine != nil { return (echoCancellation, Self.currentRoute()) }
      self.chunkMs = min(100, max(20, chunkMs))
      self.prebufferMs = max(0, prebufferMs)
      floor = 0
      generation = 0
      resetPlayback()
      sequence.value = 0
      smoothedMic = 0
      smoothedOut = 0
      lastReported = (0, 0)
      do {
        try configureSession()
        try buildEngine()
      } catch {
        tearDown()
        if let failure = error as? VoiceEngineFailure { throw failure }
        throw VoiceEngineFailure(code: "engine", message: error.localizedDescription)
      }
      observe()
      startLevelTimer()
      return (echoCancellation, Self.currentRoute())
    }
  }

  func stop() {
    queue.sync { tearDown() }
  }

  func enqueue(pcmBase64: String, generation incoming: Int) {
    queue.async { [self] in
      guard engine != nil, let player, let playFormat, incoming >= floor,
        let data = Data(base64Encoded: pcmBase64), data.count >= 2
      else { return }
      if incoming > generation {
        // A newer generation takes over: whatever is left of the older one is dropped.
        let ended = playedMilliseconds
        let hadAudio = scheduledBuffers > 0 || playing
        resetPlayback()
        if hadAudio { events.playback("idle", generation, ended) }
        generation = incoming
        floor = incoming
      }
      let frames = data.count / 2
      guard let buffer = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: AVAudioFrameCount(frames)),
        let target = buffer.floatChannelData?[0]
      else { return }
      buffer.frameLength = AVAudioFrameCount(frames)
      data.withUnsafeBytes { raw in
        for index in 0..<frames {
          target[index] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: index * 2, as: Int16.self))) / 32768
        }
      }
      let scheduledEpoch = epoch
      let scheduledGeneration = incoming
      scheduledBuffers += 1
      bufferedMs += Double(frames) * 1000 / Self.sampleRate
      player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
        self?.queue.async {
          self?.rendered(frames: frames, generation: scheduledGeneration, epoch: scheduledEpoch)
        }
      }
      if !playing { startWhenBuffered() }
    }
  }

  /// Drops everything queued, makes `newFloor` the lowest generation that plays, and returns the
  /// milliseconds that were actually rendered for the generation it ended.
  func flush(_ newFloor: Int) -> Int {
    queue.sync {
      let ended = playedMilliseconds
      let hadAudio = scheduledBuffers > 0 || playing
      resetPlayback()
      if hadAudio { events.playback("idle", generation, ended) }
      floor = max(floor, newFloor)
      generation = max(generation, newFloor)
      return ended
    }
  }

  // MARK: - Control (on the queue)

  private var playedMilliseconds: Int {
    Int(Double(playedFrames) * 1000 / Self.sampleRate)
  }

  private func configureSession() throws {
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
      try session.setActive(true)
    } catch {
      throw VoiceEngineFailure(code: "engine", message: error.localizedDescription)
    }
  }

  private func buildEngine() throws {
    let engine = AVAudioEngine()
    let input = engine.inputNode
    // Before anything attaches: it switches the input and output nodes together. The simulator has
    // no voice processing, and the call still works there without echo cancellation.
    do {
      try input.setVoiceProcessingEnabled(true)
      echoCancellation = true
    } catch {
      echoCancellation = false
    }
    guard let format = AVAudioFormat(
      commonFormat: .pcmFormatFloat32, sampleRate: Self.sampleRate, channels: 1, interleaved: false)
    else { throw VoiceEngineFailure(code: "engine", message: "No playback format") }
    let player = AVAudioPlayerNode()
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: format)
    self.engine = engine
    self.player = player
    playFormat = format
    do {
      try installMicTap()
      let outLevel = self.outLevel
      player.installTap(onBus: 0, bufferSize: 1024, format: nil) { buffer, _ in
        guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
        var sum: Float = 0
        for index in 0..<Int(buffer.frameLength) { sum += samples[index] * samples[index] }
        outLevel.value = (sum / Float(buffer.frameLength)).squareRoot()
      }
      engine.prepare()
      try engine.start()
    } catch let failure as VoiceEngineFailure {
      throw failure
    } catch {
      throw VoiceEngineFailure(code: "engine", message: error.localizedDescription)
    }
  }

  /// The input format is read after voice processing is on: it can change to several channels.
  private func installMicTap() throws {
    guard let engine else { return }
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    let events = self.events
    guard let pipeline = MicPipeline(
      input: format, chunkMs: chunkMs, gate: gate, level: micLevel, sequence: sequence,
      emit: { events.micPcm($0, $1) })
    else { throw VoiceEngineFailure(code: "capture", message: "No microphone input") }
    input.removeTap(onBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      pipeline.process(buffer)
    }
  }

  private func tearDown() {
    levelTimer?.cancel()
    levelTimer = nil
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers = []
    resetPlayback()
    if let engine {
      engine.inputNode.removeTap(onBus: 0)
      player?.removeTap(onBus: 0)
      player?.stop()
      engine.stop()
    }
    engine = nil
    player = nil
    playFormat = nil
    micLevel.value = 0
    outLevel.value = 0
    // The audio session stays active: JavaScript releases it when the call ends.
  }

  /// Drops queued audio and forgets what was played of the generation it held.
  private func resetPlayback() {
    prebufferTimer?.cancel()
    prebufferTimer = nil
    epoch += 1
    scheduledBuffers = 0
    bufferedMs = 0
    playing = false
    playedFrames = 0
    player?.stop()
  }

  private func startWhenBuffered() {
    if bufferedMs >= Double(prebufferMs) {
      beginPlaying()
      return
    }
    guard prebufferTimer == nil else { return }
    // Audio shorter than the prebuffer still has to be heard.
    let timer = DispatchWorkItem { [weak self] in
      guard let self else { return }
      prebufferTimer = nil
      if scheduledBuffers > 0, !playing { beginPlaying() }
    }
    prebufferTimer = timer
    queue.asyncAfter(deadline: .now() + .milliseconds(prebufferMs), execute: timer)
  }

  private func beginPlaying() {
    prebufferTimer?.cancel()
    prebufferTimer = nil
    guard let engine, let player else { return }
    if !engine.isRunning {
      events.error("playback", "The audio engine is not running")
      return
    }
    player.play()
    playing = true
    events.playback("playing", generation, playedMilliseconds)
  }

  private func rendered(frames: Int, generation renderedGeneration: Int, epoch renderedEpoch: Int) {
    guard renderedEpoch == epoch, renderedGeneration == generation else { return }
    playedFrames += frames
    scheduledBuffers -= 1
    if scheduledBuffers == 0 {
      playing = false
      bufferedMs = 0
      player?.pause()
      events.playback("idle", generation, playedMilliseconds)
    }
  }

  // MARK: - Levels

  private func startLevelTimer() {
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + Self.levelInterval, repeating: Self.levelInterval)
    timer.setEventHandler { [weak self] in self?.reportLevels() }
    timer.resume()
    levelTimer = timer
  }

  private func reportLevels() {
    let mic = min(1, Double(micLevel.value) * Self.levelGain)
    let out = min(1, Double(outLevel.value) * Self.levelGain)
    // Fast attack, slow release, so the orb follows speech without flicker.
    smoothedMic = mic > smoothedMic ? mic : smoothedMic * 0.8 + mic * 0.2
    smoothedOut = out > smoothedOut ? out : smoothedOut * 0.8 + out * 0.2
    guard abs(smoothedMic - lastReported.mic) > 0.002 || abs(smoothedOut - lastReported.out) > 0.002
    else { return }
    lastReported = (smoothedMic, smoothedOut)
    events.level(smoothedMic, smoothedOut)
  }

  // MARK: - System changes

  private func observe() {
    guard let engine else { return }
    let center = NotificationCenter.default
    let session = AVAudioSession.sharedInstance()
    observers = [
      center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
        self?.queue.async { self?.recoverFromConfigurationChange() }
      },
      center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: nil) { [weak self] _ in
        self?.queue.async {
          guard let self, self.engine != nil else { return }
          self.events.route(Self.currentRoute(), self.echoCancellation)
        }
      },
      center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: nil) { [weak self] note in
        let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
        let type = raw.flatMap(AVAudioSession.InterruptionType.init(rawValue:))
        self?.queue.async {
          guard let self, self.engine != nil, let type else { return }
          // Never resumed here: the call decides whether to carry on.
          self.events.interruption(type == .began ? "began" : "ended")
        }
      },
    ]
  }

  /// The engine stops itself on a route or format change. Queued audio is gone with it.
  private func recoverFromConfigurationChange() {
    guard let engine else { return }
    let hadAudio = scheduledBuffers > 0 || playing
    let ended = playedMilliseconds
    resetPlayback()
    if hadAudio { events.playback("idle", generation, ended) }
    do {
      try installMicTap()
      engine.prepare()
      try engine.start()
      events.route(Self.currentRoute(), echoCancellation)
    } catch {
      events.error("engine", error.localizedDescription)
    }
  }

  private static func currentRoute() -> String {
    guard let output = AVAudioSession.sharedInstance().currentRoute.outputs.first else { return "other" }
    switch output.portType {
    case .builtInSpeaker: return "speaker"
    case .builtInReceiver: return "receiver"
    case .bluetoothHFP, .bluetoothA2DP, .bluetoothLE: return "bluetooth"
    case .headphones, .headsetMic, .usbAudio, .lineOut: return "wired"
    default: return "other"
    }
  }
}
