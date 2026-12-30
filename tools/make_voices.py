#!/usr/bin/env python3
"""Record the Nepali voice lines in tools/voice_lines.json into assets/voice/<line>.<voice>.mp3.

Voice: Piper ne_NP-google-medium (OpenSLR 43 data, CC-BY-SA-4.0). The dataset only has women's voices,
so the men's and the kid's voices are the same speakers with pitch and formants shifted (speed kept).

  python3 -m venv venv && venv/bin/pip install piper-tts
  venv/bin/python -I tools/make_voices.py <path to ne_NP-google-medium.onnx> [--all]
Needs ffmpeg with libmp3lame.
"""
import json, os, subprocess, sys, tempfile, wave
from piper import PiperVoice, SynthesisConfig

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# voice slot -> (speaker id, pitch factor, length scale)
SLOTS = {'f1': (3, 1.0, 1.05), 'f2': (11, 1.0, 1.0), 'm1': (8, 0.74, 1.0), 'm2': (12, 0.78, 0.95), 'kid': (2, 1.2, 0.95)}


def slots_for(v):
    if isinstance(v, list): return v
    out = []
    if 'adult' in v: out += ['f1', 'f2', 'm1', 'm2']
    if 'kid' in v: out += ['kid']
    return out


def main(model):
    voice = PiperVoice.load(model)
    lines = json.load(open(os.path.join(ROOT, 'tools', 'voice_lines.json')))['lines']
    out_dir = os.path.join(ROOT, 'assets', 'voice'); os.makedirs(out_dir, exist_ok=True)
    index = {}
    with tempfile.TemporaryDirectory() as tmp:
        for lid, L in lines.items():
            index[lid] = {'ro': L['ro'], 'en': L['en'], 'ne': L['ne'], 'voices': []}
            for slot in slots_for(L['voices']):
                spk, pitch, ls = SLOTS[slot]
                mp3 = os.path.join(out_dir, f'{lid}.{slot}.mp3')
                index[lid]['voices'].append(slot)
                if os.path.exists(mp3) and not ALL: continue  # keep clips already recorded
                wav = os.path.join(tmp, 'a.wav')
                with wave.open(wav, 'wb') as w:
                    voice.synthesize_wav(L['ne'], w, syn_config=SynthesisConfig(speaker_id=spk, length_scale=ls, noise_scale=0.5, noise_w_scale=0.4))
                af = 'silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse'  # trim the ends only, keep pauses
                if pitch != 1.0: af = f'asetrate={int(22050 * pitch)},aresample=22050,atempo={1 / pitch:.4f},' + af
                af += ',highpass=f=90,afade=t=in:d=0.01,loudnorm=I=-18:TP=-2'
                subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', wav, '-af', af, '-ac', '1', '-ar', '22050', '-c:a', 'libmp3lame', '-b:a', '40k', mp3], check=True)
    json.dump(index, open(os.path.join(out_dir, 'lines.json'), 'w'), ensure_ascii=False, indent=0)
    n = sum(len(v['voices']) for v in index.values())
    size = sum(os.path.getsize(os.path.join(out_dir, f)) for f in os.listdir(out_dir))
    print(f'{n} clips, {size / 1024:.0f} KB in assets/voice')


ALL = '--all' in sys.argv  # re-record every clip, not only new ones

if __name__ == '__main__':
    main(sys.argv[1])
