# Voice and calls

Talk to your bots instead of typing, have them read replies aloud, or call them.

## Set up a voice provider

Your server may supply a default voice connection. To use your own, open **Settings → Voice**,
pick a **Provider** and add its **API key**:

- **ElevenLabs**, **OpenAI**, **Fish Audio** and **xAI** can speak and transcribe. If xAI is
  connected in **Models**, with a SuperGrok or X Premium sign-in or a key, leave the **API key**
  empty to use that connection.
- **OpenRouter** speaks and transcribes with models from many providers. If OpenRouter is
  connected in **Models**, leave the **API key** empty to use that connection. **Speech model**
  suggests the models OpenRouter lists, and each model has its own voices. A model that returns
  only raw audio is converted to WAV, so it still plays. Speech is billed on your OpenRouter
  account; Rakazo does not track that spend.
- **Cartesia** speaks only.
- **Self-hosted** uses your own OpenAI-compatible speech server, such as Kokoro or Whisper. Enter its
  **Server URL**. If another server transcribes, enter it as **Transcription server URL**, with its own
  **Transcription API key** if it needs one.
- **macOS** uses the voices installed on the Mac running your server, with no key. It appears only
  when the server runs on a Mac.

Then choose a **Voice**, and use **Hear a sample** to check it. **Speech model** and
**Transcription model** let you pick the provider's models.

Voice settings apply to every [space](./spaces.md). A space can customize them in its settings.

## Talk instead of typing

On web and desktop, hold the microphone in the composer and speak; release to send. Slide up to
lock recording so you don't have to keep holding.

On mobile, tap the microphone to dictate into the message box. Tap **Stop dictating** to finish,
then review or send the text.

## Hear replies

- To hear one reply, choose **Speak this reply** on the message.
- To hear every reply from a bot, open its settings, expand **Advanced**, and turn on
  **Read replies aloud**. The **Voice** next to it overrides your default voice for that bot.

## Call a bot

On web and desktop, choose **Call** at the top of the chat. On mobile, open a one-to-one bot chat
and tap the waveform **Call** button beside the empty message box. **Send** appears there instead
when there's something to send. During a call you can
**Mute**, open the **Transcript**, minimize the call and keep using the app, or **Hang up**. The
transcript stays in the chat afterwards.

To switch languages during a call, turn on **Detect call language automatically** in
**Settings → Voice**. This setting applies to new calls on this device. It uses the configured
transcription provider instead of the device or browser recognizer and asks before sharing audio.
Supported languages and any charges depend on the provider.

Bots can call you too: ask "call me at 5 to go over the day", or a bot may call when you've missed
the same reminder several times. You'll see that the bot is calling you; answer or **Decline**. A
missed call shows **Call back** in the chat.

## Live voice calls

When your server supports it, **Call** opens a live call instead: you talk, the bot answers at once,
and you can interrupt it. There is no separate button. If live calls are off, or anything goes
wrong while connecting, the same call carries on as the turn-based call above, in the same chat.

During a live call:

- The orb shows what is happening: connecting, the bot speaking, listening, working, muted, or
  waiting for you on screen. A short caption follows what is being said. **Stop** appears while a
  bot is working, and ends that work. **Mute** closes your microphone.
- Ask for work the way you would in the chat. The bot does it in the chat as it normally would, and
  you hear the outcome when there is a pause in the talk. Anything long stays in the chat.
- Approvals and codes stay on screen. The bot cannot approve for you, and you cannot approve by
  voice. When a bot asks for a password or code, your microphone closes, nothing you say is kept,
  and the call tells you to hang up and enter it on screen.
- Only one live call runs for you at a time. Starting another, on this device or another, ends the
  first.
- A call ends when you hang up or say goodbye, when it has been quiet for a while, when it reaches
  the longest length your server allows, or when you sign out. A call that is waiting on background
  work may stay quiet longer, then ends. The work still lands in the chat as an ordinary message.
- After hang-up, the chat keeps the call as a card with the final turns of the conversation. Audio
  is never kept by Rakazo.

### Turn it on

- **Funded by your server.** When the operator adds live calls to the server's voice settings,
  everyone with calls on can use them with no setup. See [Deployment speech](./deployment-voice.md).
- **On your own key.** When your own voice connection is for a provider that offers live calls,
  **Live voice calls** appears in **Settings → Voice**, off by default. A live minute costs more than
  a spoken reply and is billed to your own account, so you choose when to use it. Rakazo does not
  track that spend.

The first live call asks you to share your voice with the provider. Your voice streams live to that
provider during the call, along with the text your bot reads back. This is a separate choice from
speech consent, and the provider's own retention terms apply. Your key stays on the server: browsers
and phones never receive it.

Live calls use the call buttons you already know on web, desktop and mobile. On mobile they need a
build that includes the native voice module, and the phone must be able to cancel echo on its
current audio route; otherwise the call stays turn-based. See [the mobile app](./mobile-app.md#live-calls).

## On mobile

Choose **Device voice** in a bot's settings to have the phone read its replies. Automatic call
language still uses the configured provider to transcribe your microphone audio.

During calls, the microphone stays closed while the bot speaks and reopens after a short pause to
avoid picking up the reply from the speaker. When the app is in English, on-device speech
recognition follows the phone's preferred language. To use Portuguese recognition on a phone
set to English, choose **Português (Brasil)** in **Settings → General → Language**.

On Android, a call keeps going with the screen off. A live call needs the headset, speaker or
earpiece to cancel echo, so on a route where it cannot the call stays turn-based.

## Join a meeting

Open **Meetings** in a bot chat to send the bot to Zoom, Google Meet, or a Microsoft Teams work meeting and get a speaker-labeled transcript. See [Meetings](./meetings.md) to join a call, find the transcript, and ask about it.
