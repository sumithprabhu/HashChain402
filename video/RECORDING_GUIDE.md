# Recording your voice and webcam for the demo video

The video is already built around you: screen recordings of the site and the Tachi explorer, animated
explainers, and a round bubble in the corner where your face goes (bigger at the start and the end). What it
still needs is you, saying the script in your own words. The edit follows your timing, so talk at a natural pace
and don't try to hit the script's clock.

ETHGlobal rules this guide keeps you inside: your own voice (no text-to-speech), recorded on a computer, no
sped-up footage, no music in place of talking, intro under 20 seconds, final video 2:00 to 4:00.

## What to hand over

Put the files in this folder: `agentic_markets/video/assets/`

| Do this | File name | Format |
|---|---|---|
| **Recommended:** one recording with picture and sound together | `narration.mov` (or `narration.mp4`) | Any QuickTime / Photo Booth / OBS file, 720p or 1080p, 30 fps |
| Or two files recorded at the same time | `webcam.mov` + `voice.wav` (or `voice.m4a`) | Same as above; start both, then clap once on camera so they can be lined up |

That's all. Don't trim, speed up, denoise or add music; the edit does the trimming, and nothing else is done
to your voice except one loudness level on the finished video.

Length: about 3 minutes 40 seconds to 3 minutes 55 seconds of talking is ideal. Anywhere from 3:20 to 3:58
works. A few seconds of silence at the start and end is fine.

## What to say

Read `docs/VIDEO_SCRIPT.md`, then say it **in your own words**, in this order. The order matters, because each
part has its own picture; the exact words don't.

1. **What it is** (keep this short, under about 12 seconds): Hashchain402, an x402 payment scheme where AI
   agents pay per API call by revealing the next value of a hash chain instead of signing a payment; runs on
   Bitcoin through Tachi.
2. **The problem**: with x402 today, every paid call is a signed payment, and the money key signs each one;
   batching cuts transactions but still signs per call.
3. **The mechanism**: PayWord from 1996; hash a secret n times, lock the last value on-chain with a deposit;
   paying one more unit reveals one step back; the seller checks with one hash; nobody can compute the next value
   without breaking keccak256.
4. **The SDK**: a seller adds one middleware; an agent swaps fetch for paidFetch; `delegate` hands a sub-agent a
   capped budget as one hash.
5. **ENS**: the agent knows the seller only by `riskdesk.hashchain402.eth`; the records are read live from
   Sepolia; x402 never checks who you pay, so the SDK checks every 402 against the name; the genuine offer
   matches, the impostor is refused before any money moves.
6. **Live on Bitcoin** (one sentence, new): all of this runs on Bitcoin through Tachi: three contracts on Tachi
   Signet, gas paid in sats.
7. **The real run on Tachi Signet**: owner grant with a hash-based signature, seller approved by ENS name; first
   call gets a 402, the agent opens a channel; 100 paid calls with zero transactions; 20 units to a sub-agent
   with no wallet, call 21 refused; a channel to an unapproved seller rejected on-chain; the seller claims all
   120 calls in one transaction: 2 payment transactions instead of 120.
8. **"Everything you saw is on-chain on Tachi"**: the grant, the open, the rejected transaction (failed with
   SellerNotAllowed), and the single claim.
9. **The vault**: the owner key is a Merkle tree of one-time Winternitz keys, so grant, revoke and withdraw need
   only hashes; a stolen agent key can at most spend the granted budget, on approved sellers, until the grant
   expires.
10. **Rigor** (one sentence, new): 82 tests, including a fuzz test that funds are always conserved; the scheme is
   written up as an x402 spec.
11. **Honest limits and next steps**: testnet, not audited; the chain's own signatures are still classical; it
   proves payment, not quality of service; the demo seller's ENS endpoint is local. Next: propose hashchain as
   an official x402 scheme, add more chains. Docs, spec and code are in the repo. Thanks.

Tips: pause for a breath between parts (it gives the edit a clean place to cut). If you fluff a line, stop,
pause two seconds, and say the sentence again; the edit keeps the good take. Say the numbers the way they are on
screen: "a hundred and twenty calls", "two transactions", "call twenty-one".

## How to record on a Mac

Pick one. All three record picture and sound into one file, which is what you want.

**QuickTime Player** (simplest)
1. File → New Movie Recording.
2. Click the small arrow next to the red button: Camera = your webcam, Microphone = your best mic,
   Quality = **Maximum**.
3. Record, talk, stop. File → Save as `narration.mov`.

**Photo Booth**
1. Choose the video mode (the film-strip button at the bottom left), record, stop.
2. Right-click the clip → Export, save as `narration.mov`. (Photo Booth mirrors the picture; that's fine.)

**OBS Studio** (most control)
1. Settings → Video: Base and Output 1920×1080 (or 1280×720), 30 fps. Settings → Output: Recording format
   `mp4` or `mov`, encoder Apple VT H264 or x264, quality "High".
2. Sources: Video Capture Device (your webcam), Audio Input Capture (your mic). Mute Desktop Audio.
3. Start Recording, talk, Stop. Rename the file to `narration.mp4`.

## Framing for a round bubble

The webcam is shown cropped to a circle, slightly above centre. In the corner it's 232 pixels across; at the
start and end it's 440.

- Camera at eye level, about an arm's length away. Your head and the top of your shoulders in frame.
- Keep your face in the **middle third** of the picture, eyes about a third of the way down. Anything near the
  edges of a 16:9 picture is cut off by the circle.
- Look at the camera lens, not at the screen, at least when you start and finish.
- A plain, uncluttered background a metre or more behind you. No bright window behind you.
- Light on your face from the front or the side (a window in front of you, or a lamp behind the laptop).

## Sound

The voice is the whole video, so the microphone matters more than the camera.

- Use the best mic you have: a USB mic or a headset beats the laptop's built-in one. AirPods are fine, but
  check in System Settings → Sound → Input that the right one is selected.
- Mic about a hand's width or two from your mouth, a little to the side so breaths don't pop.
- A small room with soft things (sofa, curtains, a bed, a wardrobe of clothes) sounds much better than a bare
  room. Close the door and windows; turn off fans, AC and notifications.
- Do a 10-second test, play it back on headphones, then record the real thing.
- Speak at your normal conversational pace, a bit slower than you'd talk to a friend. Smile on the first line.

## What happens after you drop the files in

The person or agent finishing the edit runs, from `agent-video-toolkit/projects/hashchain402-ethglobal/`:

```bash
scripts/prepare_media.sh              # webcam -> public/narrator/webcam.mp4, voice -> public/audio/voice.wav
scripts/captions.sh                   # local whisper transcription -> burned captions (no upload, no API)
python3 scripts/apply_timing.py --apply   # scene lengths follow your voice
```

then checks it in Remotion Studio, renders, and runs the toolkit's QC. Nothing of yours is uploaded anywhere.
