interface Petal {
  x: number;
  y: number;
  size: number;
  vy: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  spin: number;
  angle: number;
}

export class PetalOverlay {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private petals: Petal[] = [];
  private raf = 0;
  private running = false;
  color = "rgba(244, 164, 184, 0.9)";

  constructor(canvas: HTMLCanvasElement, count = 22) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    this.resize();
    window.addEventListener("resize", () => this.resize());
    for (let i = 0; i < count; i++) {
      this.petals.push(this.spawn(true));
    }
  }

  private resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = window.innerWidth * dpr;
    this.canvas.height = window.innerHeight * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private spawn(anywhere: boolean): Petal {
    return {
      x: Math.random() * window.innerWidth,
      y: anywhere ? Math.random() * window.innerHeight : -20,
      size: 4 + Math.random() * 5,
      vy: 0.35 + Math.random() * 0.7,
      swayAmp: 0.4 + Math.random() * 1.1,
      swayFreq: 0.4 + Math.random() * 0.9,
      phase: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.03,
      angle: Math.random() * Math.PI * 2,
    };
  }

  start() {
    if (this.running) return;
    this.running = true;
    let last = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      const dt = Math.min((now - last) / 16.7, 3);
      last = now;
      this.update(now / 1000, dt);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }

  private update(t: number, dt: number) {
    const { ctx } = this;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    ctx.fillStyle = this.color;
    for (let i = 0; i < this.petals.length; i++) {
      const petal = this.petals[i];
      petal.y += petal.vy * dt;
      petal.x += Math.sin(t * petal.swayFreq + petal.phase) * petal.swayAmp * dt;
      petal.angle += petal.spin * dt;
      if (petal.y > window.innerHeight + 20 || petal.x < -30 || petal.x > window.innerWidth + 30) {
        this.petals[i] = this.spawn(false);
        continue;
      }
      ctx.save();
      ctx.translate(petal.x, petal.y);
      ctx.rotate(petal.angle);
      // teardrop-ish petal shape
      ctx.beginPath();
      ctx.moveTo(0, -petal.size);
      ctx.quadraticCurveTo(petal.size, -petal.size * 0.3, 0, petal.size);
      ctx.quadraticCurveTo(-petal.size, -petal.size * 0.3, 0, -petal.size);
      ctx.fill();
      ctx.restore();
    }
  }
}
