/**
 * A short confetti burst on a full-screen canvas, in Leafs blue, gold and white.
 * No library. Does nothing for visitors who ask for reduced motion.
 */

const COLORS = ['#00205b', '#8a6400', '#ecd27f', '#ffffff', '#b4c5e8', '#2a4f9c'];
const DURATION_MS = 4200;
const GRAVITY = 0.22;
const DRAG = 0.985;

interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rot: number;
  vr: number;
  flip: number; // phase of the 3D "tumble", drawn as a vertical squash
  vflip: number;
  color: string;
  round: boolean;
}

let running = false;

/**
 * Fires confetti out of the middle of `from` (or the upper middle of the screen).
 * `host` is where the canvas goes: pass an element inside an open modal dialog,
 * which sits in the top layer above anything appended to <body>.
 */
export function confetti(from?: Element | null, host: Element = document.body): void {
  if (running) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '200',
  });
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  host.append(canvas);
  running = true;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const resize = () => {
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);

  const rect = from?.getBoundingClientRect();
  const originX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
  const originY = rect ? rect.top + rect.height / 2 : window.innerHeight / 3;
  const spreadX = rect ? rect.width / 3 : 40;

  const pieces: Piece[] = [];
  const spawn = (count: number, power: number) => {
    for (let i = 0; i < count; i++) {
      // An upward fan, a little wider than straight up.
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.95;
      const speed = power * (0.55 + Math.random() * 0.6);
      const w = 6 + Math.random() * 6;
      pieces.push({
        x: originX + (Math.random() - 0.5) * spreadX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        w,
        h: w * (0.4 + Math.random() * 0.4),
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.3,
        flip: Math.random() * Math.PI * 2,
        vflip: 0.08 + Math.random() * 0.12,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        round: Math.random() < 0.25,
      });
    }
  };

  const small = window.innerWidth < 600;
  spawn(small ? 80 : 140, small ? 13 : 16);
  // A second, softer pop a moment later.
  const second = window.setTimeout(() => spawn(small ? 40 : 70, small ? 10 : 12), 280);

  const start = performance.now();
  let last = start;

  const frame = (now: number) => {
    const elapsed = now - start;
    const dt = Math.min(2, (now - last) / 16.67); // 1 = one 60 fps frame
    last = now;

    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    // Fade everything out over the last second.
    ctx.globalAlpha = Math.max(0, Math.min(1, (DURATION_MS - elapsed) / 1000));

    for (const p of pieces) {
      p.vy += GRAVITY * dt;
      p.vx *= DRAG ** dt;
      p.vy *= DRAG ** dt;
      p.x += p.vx * dt + Math.sin(p.flip) * 0.6; // a little side-to-side flutter
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      p.flip += p.vflip * dt;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(1, Math.cos(p.flip)); // tumbling paper
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.h * 0.7, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      // White pieces need an edge to show up on the white page.
      if (p.color === '#ffffff') {
        ctx.strokeStyle = '#d3d9e4';
        ctx.lineWidth = 1;
        if (p.round) ctx.stroke();
        else ctx.strokeRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
    }

    if (elapsed < DURATION_MS) {
      requestAnimationFrame(frame);
    } else {
      window.clearTimeout(second);
      window.removeEventListener('resize', resize);
      canvas.remove();
      running = false;
    }
  };

  requestAnimationFrame(frame);
}
