// Plain synthetic beats, only to judge timing by ear.
export class Sound {
  constructor() { this.on = true; }

  wake() {
    if (!this.on) return;
    this.c ||= new AudioContext();
    if (this.c.state === 'suspended') this.c.resume();
    if (!this.n) {
      const n = this.n = this.c.createBuffer(1, this.c.sampleRate * .6, this.c.sampleRate), d = n.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
  }

  hit(f, dur, vol, low, pan = 0) {
    const c = this.c, t = c.currentTime + .005, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(),
      p = c.createStereoPanner();
    s.buffer = this.n;
    b.type = 'lowpass';
    b.frequency.setValueAtTime(f, t);
    b.frequency.exponentialRampToValueAtTime(low, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(.001, t + dur);
    p.pan.value = pan;
    s.connect(b).connect(g).connect(p).connect(c.destination);
    s.start(t);
    s.stop(t + dur);
  }

  beats(ev, a, b) {
    if (!this.on || !this.c || !this.n) return;
    for (const e of ev)
      if (e.t >= a && e.t < b) {
        const k = Math.min(2, e.power ?? 1), pan = e.hand === 'l' ? -.35 : e.type === 'fire' ? .35 : 0;
        if (e.type === 'fire') {
          this.hit(9000, .09, .32 * k, 900, pan);
          this.hit(420, .24, .5 * k, 60, pan);
        } else if (e.type === 'impact') this.hit(260, .32, .55 * k, 45);
        else this.hit(2600, .05, .3 * k, 500, pan);
      }
  }
}
