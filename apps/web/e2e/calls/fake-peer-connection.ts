import type { Page } from "@playwright/test";

/** What the page records about each peer connection it created. */
interface PeerRecord {
  senders: Array<{ track: MediaStreamTrack | null }>;
  channels: string[];
  closed: boolean;
}

type PeerWindow = Window & { __fakePeers?: PeerRecord[] };

/**
 * Replaces RTCPeerConnection before the app loads. A real handshake cannot complete against the
 * scripted provider's answer, so this peer accepts any SDP, reports connected, and hands the app
 * a remote stream from an oscillator so the output analyser moves. The microphone is the
 * browser's own fake device; the test reads its gate through `fakePeerMicEnabled`.
 */
export async function installFakePeerConnection(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const records: PeerRecord[] = [];
    (window as PeerWindow).__fakePeers = records;
    // A browser offer: one audio section, and the application section of the unused data channel.
    const offer = [
      "v=0",
      "o=- 1 1 IN IP4 127.0.0.1",
      "s=-",
      "t=0 0",
      "m=audio 9 UDP/TLS/RTP/SAVPF 111",
      "a=mid:0",
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
      "a=mid:1",
      "",
    ].join("\r\n");

    class FakePeerConnection extends EventTarget {
      connectionState = "new";
      iceGatheringState = "new";
      localDescription: { type: string; sdp: string } | null = null;
      ontrack: ((event: { streams: MediaStream[]; track: MediaStreamTrack }) => void) | null = null;
      private readonly record: PeerRecord = { senders: [], channels: [], closed: false };
      private context: AudioContext | null = null;

      constructor() {
        super();
        records.push(this.record);
      }

      addTrack(track: MediaStreamTrack) {
        const sender = { track };
        this.record.senders.push(sender);
        return sender;
      }

      createDataChannel(label: string) {
        this.record.channels.push(label);
        return new EventTarget();
      }

      async createOffer() {
        return { type: "offer", sdp: offer };
      }

      async setLocalDescription(description: { type: string; sdp: string }) {
        this.localDescription = description;
        this.iceGatheringState = "complete";
        this.dispatchEvent(new Event("icegatheringstatechange"));
      }

      async setRemoteDescription() {
        this.connectionState = "connected";
        this.dispatchEvent(new Event("connectionstatechange"));
        const context = new AudioContext();
        this.context = context;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        gain.gain.value = 0.2;
        const destination = context.createMediaStreamDestination();
        oscillator.connect(gain).connect(destination);
        oscillator.start();
        const [track] = destination.stream.getAudioTracks();
        if (track) this.ontrack?.({ streams: [destination.stream], track });
      }

      close() {
        this.record.closed = true;
        this.connectionState = "closed";
        void this.context?.close();
      }
    }

    window.RTCPeerConnection = FakePeerConnection as unknown as typeof RTCPeerConnection;
  });
}

/** Whether the newest peer's microphone track is open. False while the gate is shut. */
export async function fakePeerMicEnabled(page: Page): Promise<boolean | undefined> {
  return page.evaluate(() => {
    const peers = (window as PeerWindow).__fakePeers ?? [];
    return peers.at(-1)?.senders[0]?.track?.enabled;
  });
}

/** The labels of the data channels the newest peer opened. */
export async function fakePeerChannels(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as PeerWindow).__fakePeers?.at(-1)?.channels ?? []);
}

/** Whether the newest peer was closed by the app. */
export async function fakePeerClosed(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as PeerWindow).__fakePeers?.at(-1)?.closed ?? false);
}
