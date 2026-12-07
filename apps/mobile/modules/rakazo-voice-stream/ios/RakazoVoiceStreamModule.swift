import ExpoModulesCore

struct StartOptions: Record {
  @Field var chunkMs: Int = 20
  @Field var prebufferMs: Int = 60
}

/// Live call audio for the app: the microphone out as 24 kHz mono PCM16 chunks, and the bot's voice
/// in. Bytes cross the bridge as base64. Version 1 of this API is what the JavaScript wrapper
/// checks for before it offers a live call.
public class RakazoVoiceStreamModule: Module {
  private static let apiVersion = 1
  private lazy var engine = VoiceEngine(
    events: VoiceEngineEvents(
      micPcm: { [weak self] pcm, seq in self?.sendEvent("onMicPcm", ["pcm": pcm, "seq": seq]) },
      level: { [weak self] mic, out in self?.sendEvent("onLevel", ["mic": mic, "out": out]) },
      playback: { [weak self] state, generation, playedMs in
        self?.sendEvent(
          "onPlayback", ["state": state, "generation": generation, "playedMs": playedMs])
      },
      route: { [weak self] route, echo in
        self?.sendEvent("onRoute", ["route": route, "echoCancellation": echo])
      },
      interruption: { [weak self] state in self?.sendEvent("onInterruption", ["state": state]) },
      error: { [weak self] code, message in
        self?.sendEvent("onError", ["code": code, "message": message])
      }))

  public func definition() -> ModuleDefinition {
    Name("RakazoVoiceStream")
    Events("onMicPcm", "onLevel", "onPlayback", "onRoute", "onInterruption", "onError")

    Function("getCapabilities") { () -> [String: Any] in
      [
        "apiVersion": Self.apiVersion,
        "echoCancellation": self.engine.capabilityEchoCancellation,
        "sampleRate": Int(VoiceEngine.sampleRate),
      ]
    }

    AsyncFunction("start") { (options: StartOptions) throws -> [String: Any] in
      do {
        let started = try self.engine.start(chunkMs: options.chunkMs, prebufferMs: options.prebufferMs)
        return ["echoCancellation": started.echoCancellation, "route": started.route]
      } catch let failure as VoiceEngineFailure {
        throw Exception(name: "ERR_VOICE_STREAM_\(failure.code.uppercased())", description: failure.message)
      }
    }

    AsyncFunction("stop") { self.engine.stop() }

    Function("setMicMuted") { (muted: Bool) in self.engine.setMicMuted(muted) }

    Function("enqueuePlayback") { (pcmBase64: String, generation: Int) in
      self.engine.enqueue(pcmBase64: pcmBase64, generation: generation)
    }

    Function("flush") { (generation: Int) -> Int in self.engine.flush(generation) }

    OnDestroy { self.engine.stop() }
  }
}
