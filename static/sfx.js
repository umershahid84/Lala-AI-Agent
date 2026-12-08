// Lala's sound effects: little noises for his moves (a laugh, a boing when he jumps, a beat when he dances…).
// Everything is synthesized live with the browser's Web Audio API: no sound files, works offline.
// window.lalaSfx.play(name, volume) — volume 0..1. The 🔔 Sounds checkbox under his avatar turns them off.
(() => {
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  let ctx = null, master = null, noiseBuf = null;
  const enabled = () => document.getElementById("sfx-on")?.checked !== false;

  function audio() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      // a gentle limiter so stacked sounds never clip
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12; comp.ratio.value = 6;
      master.connect(comp).connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  // browsers only allow sound after the user has clicked or tapped somewhere
  window.addEventListener("pointerdown", () => audio(), { once: true, capture: true });

  // ------------------------------------------------------------------ building blocks
  function envGain(out, t, dur, vol, attack = 0.01, release = 0.08) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.setValueAtTime(vol, t + Math.max(attack, dur - release));
    g.gain.linearRampToValueAtTime(0, t + dur);
    g.connect(out);
    return g;
  }
  // an oscillator whose pitch follows [[time, freq], ...]
  function tone(out, { type = "sine", freqs, t, dur, vol = 0.3, attack, release }) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freqs[0][1], t + freqs[0][0]);
    for (const [at, f] of freqs.slice(1)) o.frequency.exponentialRampToValueAtTime(Math.max(20, f), t + at);
    o.connect(envGain(out, t, dur, vol, attack, release));
    o.start(t); o.stop(t + dur + 0.05);
    return o;
  }
  // filtered noise (whoosh, hi-hat, slap, breath)
  function noise(out, { t, dur, vol = 0.3, type = "bandpass", freqs = [[0, 1000]], q = 1, attack = 0.005, release }) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freqs[0][1], t + freqs[0][0]);
    for (const [at, fr] of freqs.slice(1)) f.frequency.exponentialRampToValueAtTime(fr, t + at);
    s.connect(f).connect(envGain(out, t, dur, vol, attack, release ?? dur * 0.6));
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  // one voiced syllable: a buzzing "voice" through mouth-shaped filters (formants), with a breathy "h" start
  const VOWELS = { a: [760, 1250, 2500], e: [500, 1850, 2550], i: [320, 2200, 2900], o: [500, 900, 2400], u: [350, 800, 2300] };
  function syllable(out, { t, dur, pitch, pitchEnd, vowel = "a", vowelEnd, vol = 0.35, breath = 0.25 }) {
    const src = ctx.createOscillator();
    src.type = "sawtooth";
    src.frequency.setValueAtTime(pitch, t);
    src.frequency.exponentialRampToValueAtTime(pitchEnd || pitch * 0.9, t + dur);
    const vib = ctx.createOscillator(), vibAmt = ctx.createGain();   // a little natural wobble
    vib.frequency.value = 6; vibAmt.gain.value = pitch * 0.02;
    vib.connect(vibAmt).connect(src.frequency);
    const amp = envGain(out, t, dur, vol, 0.03, dur * 0.5);
    VOWELS[vowel].forEach((f, i) => {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass"; bp.Q.value = 9 + i * 3;
      bp.frequency.setValueAtTime(f, t);
      if (vowelEnd) bp.frequency.linearRampToValueAtTime(VOWELS[vowelEnd][i], t + dur);
      const g = ctx.createGain(); g.gain.value = [1, 0.6, 0.25][i] * 3;
      src.connect(bp).connect(g).connect(amp);
    });
    src.start(t); src.stop(t + dur + 0.05); vib.start(t); vib.stop(t + dur + 0.05);
    if (breath) noise(out, { t, dur: Math.min(0.08, dur), vol: breath * vol, freqs: [[0, 1800]], q: 0.8 });
  }

  // ------------------------------------------------------------------ the sounds, one per move
  const SOUNDS = {
    // a hearty "ha-ha-ha-ha" (Lala's a guy: a fairly low voice), each "ha" a little lower and softer
    laugh(out, t) {
      const n = 6;
      for (let i = 0; i < n; i++) {
        const p = 205 - i * 9;
        syllable(out, { t: t + i * 0.17, dur: 0.14, pitch: p * 1.08, pitchEnd: p * 0.88, vowel: "a", vol: 0.42 * (1 - i * 0.09), breath: 0.5 });
      }
    },
    // the giggle move: a few quick "he-he"s that roll into a hearty "ha-ha-ha"
    giggle(out, t) {
      for (let i = 0; i < 3; i++) {
        const p = 255 - i * 6;
        syllable(out, { t: t + i * 0.11, dur: 0.08, pitch: p * 1.05, pitchEnd: p * 0.9, vowel: "e", vol: 0.3, breath: 0.6 });
      }
      for (let i = 0; i < 4; i++) {
        const p = 210 - i * 10;
        syllable(out, { t: t + 0.36 + i * 0.16, dur: 0.13, pitch: p * 1.08, pitchEnd: p * 0.88, vowel: "a", vol: 0.42 * (1 - i * 0.1), breath: 0.5 });
      }
    },
    // jump: a springy "boing", then a soft landing thud
    hop(out, t) {
      tone(out, { type: "sine", freqs: [[0, 180], [0.12, 620], [0.3, 420]], t, dur: 0.32, vol: 0.3 });
      tone(out, { type: "triangle", freqs: [[0, 360], [0.12, 1240], [0.3, 840]], t, dur: 0.28, vol: 0.08 });
      tone(out, { type: "sine", freqs: [[0, 120], [0.1, 55]], t: t + 0.42, dur: 0.12, vol: 0.35, attack: 0.002 });
    },
    // spin: a whoosh that rises and falls with the turn
    spin(out, t) {
      noise(out, { t, dur: 1.05, vol: 0.5, freqs: [[0, 300], [0.5, 3200], [1.0, 500]], q: 2.5, attack: 0.15, release: 0.4 });
      tone(out, { type: "sine", freqs: [[0, 300], [0.5, 900], [1.0, 350]], t, dur: 1.0, vol: 0.06, attack: 0.15 });
    },
    // dance: a little 2.5-second groove at the speed of his bounce (kick, hi-hat, bass, a bouncy tune)
    dance(out, t) {
      const beat = 0.42;
      const bass = [110, 110, 147, 131, 110, 110, 165, 147];
      const tune = [440, 554, 659, 554, 587, 494, 659, 880];
      for (let i = 0; i < 6; i++) {
        const bt = t + i * beat;
        tone(out, { type: "sine", freqs: [[0, 150], [0.12, 48]], t: bt, dur: 0.16, vol: 0.55, attack: 0.002 });          // kick
        noise(out, { t: bt + beat / 2, dur: 0.05, vol: 0.18, type: "highpass", freqs: [[0, 7000]], release: 0.04 });   // hi-hat
        tone(out, { type: "square", freqs: [[0, bass[i]]], t: bt, dur: beat * 0.8, vol: 0.06 });                       // bass
        tone(out, { type: "triangle", freqs: [[0, tune[i]]], t: bt + beat / 2, dur: beat * 0.4, vol: 0.12 });          // tune
      }
      tone(out, { type: "triangle", freqs: [[0, 880], [0.25, 1320]], t: t + 6 * beat, dur: 0.3, vol: 0.12 });          // "ta!"
    },
    // celebrate: party popper, then a "ta-da" fanfare and sparkles
    celebrate(out, t) {
      noise(out, { t, dur: 0.12, vol: 0.6, type: "highpass", freqs: [[0, 1500]], release: 0.1 });
      [523, 659, 784].forEach((f, i) => tone(out, { type: "triangle", freqs: [[0, f]], t: t + 0.1 + i * 0.11, dur: 0.14, vol: 0.18 }));
      [523, 659, 784, 1047].forEach((f) => tone(out, { type: "sawtooth", freqs: [[0, f]], t: t + 0.45, dur: 0.6, vol: 0.05, release: 0.35 }));
      tone(out, { type: "triangle", freqs: [[0, 1047]], t: t + 0.45, dur: 0.6, vol: 0.18, release: 0.35 });
      for (let i = 0; i < 8; i++) tone(out, { type: "sine", freqs: [[0, 1800 + Math.random() * 2200]], t: t + 0.5 + Math.random() * 0.8, dur: 0.08, vol: 0.06, attack: 0.002 });
    },
    // wave: a friendly two-note "hel-lo!" chirp
    wave(out, t) {
      syllable(out, { t, dur: 0.16, pitch: 190, pitchEnd: 200, vowel: "e", vol: 0.3, breath: 0.5 });
      syllable(out, { t: t + 0.17, dur: 0.32, pitch: 235, pitchEnd: 260, vowel: "o", vowelEnd: "u", vol: 0.32, breath: 0 });
      tone(out, { type: "sine", freqs: [[0, 1300], [0.12, 1750]], t: t + 0.55, dur: 0.18, vol: 0.06 });
    },
    // nod: an agreeing "mm-hm"
    nod(out, t) {
      syllable(out, { t, dur: 0.16, pitch: 170, pitchEnd: 165, vowel: "u", vol: 0.24, breath: 0 });
      syllable(out, { t: t + 0.2, dur: 0.22, pitch: 185, pitchEnd: 215, vowel: "u", vol: 0.26, breath: 0.3 });
    },
    // head shake: a disagreeing "uh-uh"
    shake(out, t) {
      syllable(out, { t, dur: 0.16, pitch: 200, pitchEnd: 195, vowel: "o", vol: 0.26, breath: 0 });
      syllable(out, { t: t + 0.22, dur: 0.2, pitch: 165, pitchEnd: 150, vowel: "o", vol: 0.26, breath: 0 });
    },
    // shrug: a puzzled "hmm?"
    shrug(out, t) {
      syllable(out, { t, dur: 0.55, pitch: 160, pitchEnd: 225, vowel: "u", vol: 0.26, breath: 0.2 });
    },
    // thumbs-up: a bright "ding!"
    thumbsUp(out, t) {
      [1318, 2637, 3951].forEach((f, i) => tone(out, { type: "sine", freqs: [[0, f]], t, dur: 0.9, vol: [0.22, 0.07, 0.03][i], attack: 0.003, release: 0.85 }));
    },
    // point: a quick "boop"
    point(out, t) {
      tone(out, { type: "sine", freqs: [[0, 520], [0.12, 880]], t, dur: 0.14, vol: 0.2 });
    },
    // facepalm: a slap and a sigh "ohh…"
    facepalm(out, t) {
      noise(out, { t: t + 0.35, dur: 0.08, vol: 0.7, type: "lowpass", freqs: [[0, 1800]], release: 0.07 });
      syllable(out, { t: t + 0.5, dur: 0.7, pitch: 190, pitchEnd: 130, vowel: "o", vowelEnd: "u", vol: 0.25, breath: 0.4 });
    },
    // search: a sonar "ping… ping"
    search(out, t) {
      for (let i = 0; i < 2; i++) {
        tone(out, { type: "sine", freqs: [[0, 1050]], t: t + i * 0.7, dur: 0.5, vol: 0.12, attack: 0.003, release: 0.45 });
        tone(out, { type: "sine", freqs: [[0, 1050]], t: t + i * 0.7 + 0.22, dur: 0.35, vol: 0.04, attack: 0.003, release: 0.3 });
      }
    },
    // bow: a soft harp sweep down
    bow(out, t) {
      [1568, 1319, 1047, 880, 784, 659, 523].forEach((f, i) => tone(out, { type: "triangle", freqs: [[0, f]], t: t + i * 0.06, dur: 0.5, vol: 0.08, attack: 0.003, release: 0.45 }));
    },
    // stretch: a big yawn "aaa-ohh"
    stretch(out, t) {
      syllable(out, { t, dur: 1.4, pitch: 240, pitchEnd: 150, vowel: "a", vowelEnd: "o", vol: 0.28, breath: 0.5 });
    },
  };
  const ALIAS = { jump: "hop" };

  // Real recordings: for these moves, a recorded sound in static/sounds/ is used when it's there (a real
  // person laughing sounds far better than any synthesizer). Without the file, the synthesized one plays.
  const RECORDED = { laugh: "laugh", giggle: "laugh" };
  const recorded = {};   // name -> AudioBuffer | null (null = no file, use the synthesizer)
  async function loadRecording(name) {
    if (name in recorded) return recorded[name];
    recorded[name] = null;
    for (const ext of ["mp3", "m4a", "ogg", "wav"]) {
      try {
        const r = await fetch(`/static/sounds/${name}.${ext}`);
        if (!r.ok) continue;
        recorded[name] = await ctx.decodeAudioData(await r.arrayBuffer());
        break;
      } catch {}
    }
    return recorded[name];
  }

  function play(name, volume = 1) {
    if (!enabled() || volume <= 0) return;
    name = ALIAS[name] || name;
    const fn = SOUNDS[name];
    if (!fn || !audio()) return;
    const rec = RECORDED[name];
    if (rec) {
      loadRecording(rec).then((buf) => {
        const out = ctx.createGain();
        out.gain.value = volume;
        out.connect(master);
        if (buf) {
          // long downloaded clips fade out after ~3 seconds, in step with his move
          const src = ctx.createBufferSource(), t = ctx.currentTime + 0.02, end = Math.min(buf.duration, 3.4);
          src.buffer = buf;
          src.connect(out);
          if (buf.duration > end) {
            out.gain.setValueAtTime(volume, t + end - 0.6);
            out.gain.linearRampToValueAtTime(0, t + end);
          }
          src.start(t);
          src.stop(t + end + 0.05);
        } else fn(out, ctx.currentTime + 0.02);
      });
      return;
    }
    const out = ctx.createGain();
    out.gain.value = volume;
    out.connect(master);
    fn(out, ctx.currentTime + 0.02);
  }

  // the 🔔 Sounds checkbox (remembered in this browser)
  const box = document.getElementById("sfx-on");
  if (box) {
    if (store.get("lala_sfx") === "0") box.checked = false;
    box.addEventListener("change", () => { store.set("lala_sfx", box.checked ? "1" : "0"); if (box.checked) play("point", 0.7); });
  }

  window.lalaSfx = { play, names: Object.keys(SOUNDS) };
})();
