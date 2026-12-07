import { LiveVoiceError } from "@rakazo/adapter-kit";
import { MAX_LIVE_ANSWER_SDP_CHARS, MAX_LIVE_OFFER_SDP_CHARS } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import { validateAnswerSdp, validateOfferSdp } from "./offer-sdp.js";

const offer = (...media: string[]) =>
  ["v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", ...media.map((m) => `m=${m} 9 RTP/AVP 0`)].join(
    "\r\n",
  );

describe("validateOfferSdp", () => {
  it("accepts an audio plus data channel offer", () => {
    expect(() => validateOfferSdp(offer("audio", "application"))).not.toThrow();
  });

  it.each([
    ["a video section", offer("audio", "video")],
    ["no v=0 line", "s=-\r\nm=audio 9 RTP/AVP 0"],
    ["no audio section", offer("application")],
  ])("refuses %s as a bad request", (_name, sdp) => {
    expect(() => validateOfferSdp(sdp)).toThrow(ClientError);
    expect(() => validateOfferSdp(sdp)).toThrow(expect.objectContaining({ kind: "BAD_REQUEST" }));
  });

  it("refuses an oversize offer before reading it", () => {
    const oversize = `v=0\r\nm=audio 9 RTP/AVP 0\r\n${"a".repeat(MAX_LIVE_OFFER_SDP_CHARS)}`;
    expect(() => validateOfferSdp(oversize)).toThrow(ClientError);
  });
});

describe("validateAnswerSdp", () => {
  it("accepts an answer that starts with v=0", () => {
    expect(() => validateAnswerSdp(offer("audio"))).not.toThrow();
  });

  it.each([
    ["is not an SDP", "hello"],
    ["is too large", `v=0${"a".repeat(MAX_LIVE_ANSWER_SDP_CHARS)}`],
  ])("rejects an answer that %s as a protocol error", (_name, sdp) => {
    expect(() => validateAnswerSdp(sdp)).toThrow(LiveVoiceError);
    expect(() => validateAnswerSdp(sdp)).toThrow(expect.objectContaining({ code: "protocol" }));
  });
});
