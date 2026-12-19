(() => {
  'use strict';

  const canvas = document.getElementById('planet-canvas');
  const ctx = canvas.getContext('2d');
  const statusEl = document.getElementById('status-text');
  const hintEl = document.getElementById('hint-pill');
  const soundBtn = document.getElementById('sound-btn');
  const resetBtn = document.getElementById('reset-btn');

  // Visual & physics constants
  const LIGHT_ANGLE = -Math.PI * 0.72; // Warm sun from top-left
  const IDLE_SPIN = 0.055; // Gentle ambient rotation (rad/s)
  const MAX_ITEMS = 48;
  const DRAG_THRESHOLD = 9; // Pixels before a tap becomes a spin drag

  // Pentatonic frequencies (C4 - A5) for warm kalimba-like chimes
  const PENTATONIC = [
    261.63, 293.66, 329.63, 392.0, 440.0,
    523.25, 587.33, 659.25, 783.99, 880.0
  ];

  // Starter deck guarantees delightful variety on the first few taps
  const STARTER_TYPES = ['pine', 'cottage', 'blossom', 'windmill', 'camp', 'bloom', 'lighthouse'];

  // Viewport & planet geometry state
  let width = 0;
  let height = 0;
  let dpr = 1;
  let cx = 0;
  let cy = 0;
  let radius = 120;

  // World state
  const planet = {
    angle: 0.35,
    angularVel: IDLE_SPIN,
    pulse: 0,
    pulseVel: 0,
    windSway: 0,
    windSwayVel: 0
  };

  let items = [];
  let stars = [];
  let clouds = [];
  let particles = [];
  let shootingStars = [];
  let ripples = [];
  let terrainBlobs = [];

  let tapCount = 0;
  let interactionCount = 0;
  let lastType = null;
  let soundEnabled = true;
  let audioCtx = null;
  let moonAngle = 0.55;
  let time = 0;
  let lastFrameTime = performance.now();

  // Pointer interaction state
  const pointer = {
    active: false,
    id: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    lastAngle: 0,
    lastTime: 0,
    isDragging: false
  };

  // --- Utilities ---

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function normalizeAngle(a) {
    let r = a % (Math.PI * 2);
    if (r < 0) r += Math.PI * 2;
    return r;
  }

  function angleDiff(a, b) {
    let d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  // --- Web Audio Synthesizer (zero external assets) ---

  function ensureAudio() {
    if (!soundEnabled) return null;
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, delay, duration, peakGain, waveType) {
    const ac = ensureAudio();
    if (!ac) return;

    const now = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const harmonic = ac.createOscillator();
    const gain = ac.createGain();
    const harmGain = ac.createGain();

    osc.type = waveType || 'sine';
    osc.frequency.setValueAtTime(freq, now);

    harmonic.type = 'triangle';
    harmonic.frequency.setValueAtTime(freq * 2, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    harmGain.gain.setValueAtTime(0.0001, now);
    harmGain.gain.linearRampToValueAtTime(peakGain * 0.22, now + 0.01);
    harmGain.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.55);

    osc.connect(gain);
    harmonic.connect(harmGain);
    harmGain.connect(gain);
    gain.connect(ac.destination);

    osc.start(now);
    harmonic.start(now);
    osc.stop(now + duration + 0.03);
    harmonic.stop(now + duration + 0.03);
  }

  function playPlantSound(type) {
    const baseIdx = Math.floor(rand(1, 7));
    const root = PENTATONIC[baseIdx];

    if (type === 'cottage' || type === 'camp') {
      playTone(root, 0, 0.55, 0.085, 'sine');
      playTone(PENTATONIC[Math.min(baseIdx + 2, PENTATONIC.length - 1)], 0.055, 0.6, 0.065, 'sine');
    } else if (type === 'lighthouse' || type === 'windmill') {
      playTone(root, 0, 0.48, 0.075, 'triangle');
      playTone(PENTATONIC[Math.min(baseIdx + 3, PENTATONIC.length - 1)], 0.07, 0.68, 0.07, 'sine');
    } else {
      playTone(PENTATONIC[Math.min(baseIdx + 1, PENTATONIC.length - 1)], 0, 0.42, 0.085, 'sine');
    }
  }

  function playWishSound() {
    playTone(783.99, 0, 0.5, 0.055, 'sine');
    playTone(1046.5, 0.06, 0.65, 0.05, 'sine');
    playTone(1318.5, 0.13, 0.75, 0.04, 'sine');
  }

  function playResetSound() {
    playTone(523.25, 0, 0.3, 0.06, 'sine');
    playTone(392.0, 0.07, 0.35, 0.055, 'sine');
    playTone(329.63, 0.14, 0.45, 0.05, 'sine');
  }

  // --- World Generation ---

  function generateSky() {
    stars = [];
    const starCount = clamp(Math.floor((width * height) / 6200), 65, 170);
    for (let i = 0; i < starCount; i++) {
      stars.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: rand(0.6, 2.0),
        baseAlpha: rand(0.28, 0.92),
        twinkleSpeed: rand(1.1, 3.4),
        phase: rand(0, Math.PI * 2),
        tint: pick(['#ffffff', '#d8e8ff', '#fff0d4', '#cfe3ff'])
      });
    }
  }

  function generatePlanetFeatures() {
    terrainBlobs = [];
    // Cozy ocean & meadow patches painted onto the rotating globe
    const palettes = [
      { color: '#2b8a89', alpha: 0.52 }, // Turquoise lagoon
      { color: '#39a385', alpha: 0.42 }, // Coastal shallows
      { color: '#58b368', alpha: 0.48 }, // Sunny meadow
      { color: '#70c472', alpha: 0.36 }, // Rolling hill
      { color: '#479963', alpha: 0.4 }   // Deep pasture
    ];

    for (let i = 0; i < 11; i++) {
      const p = palettes[i % palettes.length];
      terrainBlobs.push({
        angle: (i / 11) * Math.PI * 2 + rand(-0.22, 0.22),
        dist: rand(0.18, 0.68),
        rx: rand(0.24, 0.48),
        ry: rand(0.16, 0.34),
        rot: rand(0, Math.PI),
        color: p.color,
        alpha: p.alpha
      });
    }

    clouds = [];
    for (let i = 0; i < 5; i++) {
      clouds.push({
        angle: (i / 5) * Math.PI * 2 + rand(-0.3, 0.3),
        altitude: rand(1.24, 1.46),
        speed: rand(0.025, 0.065) * (i % 2 === 0 ? 1 : -0.65),
        scale: rand(0.72, 1.18),
        alpha: rand(0.22, 0.42)
      });
    }
  }

  function chooseNextType() {
    if (tapCount < STARTER_TYPES.length) {
      return STARTER_TYPES[tapCount];
    }

    const lighthouseCount = items.filter((it) => it.type === 'lighthouse').length;
    const pool = [
      { type: 'pine', weight: 24 },
      { type: 'blossom', weight: 20 },
      { type: 'cottage', weight: 20 },
      { type: 'bloom', weight: 16 },
      { type: 'windmill', weight: 10 },
      { type: 'camp', weight: 10 },
      { type: 'lighthouse', weight: lighthouseCount < 3 ? 6 : 1 }
    ].filter((entry) => entry.type !== lastType);

    const total = pool.reduce((sum, e) => sum + e.weight, 0);
    let r = Math.random() * total;
    for (const entry of pool) {
      r -= entry.weight;
      if (r <= 0) return entry.type;
    }
    return 'pine';
  }

  function createItem(type, angle) {
    const item = {
      type,
      angle: normalizeAngle(angle),
      scale: 0.01,
      scaleVel: 6.2,
      targetScale: rand(0.88, 1.15),
      swayPhase: rand(0, Math.PI * 2),
      swaySpeed: rand(1.6, 2.7),
      sailAngle: rand(0, Math.PI * 2),
      smokeTimer: rand(0.2, 1.1),
      variant: Math.floor(rand(0, 4)),
      bornAt: time
    };

    if (type === 'pine') {
      item.color = pick(['#2f8f6b', '#3aa174', '#267863', '#49ab72']);
      item.highlight = '#7ee0a3';
    } else if (type === 'blossom') {
      const schemes = [
        { main: '#f6a3bf', hi: '#ffd4e4' }, // Sakura
        { main: '#f7b267', hi: '#ffe0a8' }, // Apricot autumn
        { main: '#6bd19b', hi: '#b5f2cd' }, // Spring oak
        { main: '#d9a4f7', hi: '#f1d6ff' }  // Wisteria
      ];
      const s = pick(schemes);
      item.color = s.main;
      item.highlight = s.hi;
    } else if (type === 'cottage') {
      item.roofColor = pick(['#d95f52', '#4c79b8', '#d6903f', '#a85b8a']);
      item.wallColor = pick(['#fbf3e4', '#f7ecd8', '#eef1f7']);
    } else if (type === 'windmill') {
      item.wallColor = '#f4ecde';
      item.roofColor = pick(['#cf5f4f', '#527eb5', '#c9883e']);
    } else if (type === 'camp') {
      item.tentColor = pick(['#e87458', '#e8b349', '#59a6b8', '#7ab86c']);
    } else if (type === 'bloom') {
      item.isMushroom = Math.random() < 0.45;
      item.color = pick(['#ffdf6b', '#ff8fa3', '#9be8ff', '#ffc478']);
    } else if (type === 'lighthouse') {
      item.stripeColor = '#dd534d';
    }

    return item;
  }

  function spawnSparkles(x, y, count, colors) {
    const palette = colors || ['#fff6c2', '#a8f0ff', '#ffd1e3', '#ffffff'];
    for (let i = 0; i < count; i++) {
      const a = rand(0, Math.PI * 2);
      const speed = rand(28, 115);
      particles.push({
        kind: 'sparkle',
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        size: rand(1.6, 3.8),
        life: 0,
        maxLife: rand(0.45, 0.95),
        color: pick(palette)
      });
    }
  }

  function spawnSmoke(worldX, worldY, outX, outY) {
    particles.push({
      kind: 'smoke',
      x: worldX,
      y: worldY,
      vx: outX * rand(12, 22) + rand(-6, 6),
      vy: outY * rand(12, 22) + rand(-6, 6),
      size: rand(2.2, 3.6),
      life: 0,
      maxLife: rand(1.2, 2.0),
      color: '#e5eeff'
    });
  }

  function spawnEmber(worldX, worldY, outX, outY) {
    particles.push({
      kind: 'ember',
      x: worldX,
      y: worldY,
      vx: outX * rand(16, 32) + rand(-10, 10),
      vy: outY * rand(16, 32) + rand(-10, 10),
      size: rand(1.1, 2.3),
      life: 0,
      maxLife: rand(0.55, 1.05),
      color: pick(['#ffcf5c', '#ff8547', '#fff0a6'])
    });
  }

  function spawnShootingStar(startX, startY) {
    const fromTap = typeof startX === 'number' && typeof startY === 'number';
    const x = fromTap ? startX : rand(width * 0.1, width * 0.9);
    const y = fromTap ? startY : rand(height * 0.06, height * 0.42);
    const dirAngle = x < width * 0.5 ? rand(0.25, 0.72) : rand(Math.PI - 0.72, Math.PI - 0.25);
    const speed = rand(340, 520);

    shootingStars.push({
      x,
      y,
      vx: Math.cos(dirAngle) * speed,
      vy: Math.sin(dirAngle) * speed,
      length: rand(55, 95),
      life: 0,
      maxLife: rand(0.55, 0.9)
    });

    if (fromTap) {
      spawnSparkles(x, y, 8, ['#ffffff', '#c5ecff', '#fff0b3']);
    }
  }

  function plantAtScreenPoint(x, y) {
    const dx = x - cx;
    const dy = y - cy;
    const screenAngle = Math.atan2(dy, dx);
    const localAngle = normalizeAngle(screenAngle - planet.angle);

    plantAtLocalAngle(localAngle);
  }

  function plantAtLocalAngle(localAngle) {
    const type = chooseNextType();
    const item = createItem(type, localAngle);

    items.push(item);
    if (items.length > MAX_ITEMS) {
      items.shift();
    }

    lastType = type;
    tapCount += 1;
    markInteracted();

    // Gentle tactile heartbeat bounce on the planet
    planet.pulseVel += 0.36;

    // Sparkles + expanding ring right at the planting spot
    const worldAngle = item.angle + planet.angle;
    const sx = cx + Math.cos(worldAngle) * (radius + 6);
    const sy = cy + Math.sin(worldAngle) * (radius + 6);
    spawnSparkles(sx, sy, 12);
    ripples.push({
      x: sx,
      y: sy,
      r: 4,
      maxR: 34,
      life: 0,
      maxLife: 0.48
    });

    playPlantSound(type);
    updateStatus();
  }

  function markInteracted() {
    interactionCount += 1;
    if (interactionCount >= 3 && !hintEl.classList.contains('is-hidden')) {
      hintEl.classList.add('is-hidden');
      hintEl.setAttribute('aria-hidden', 'true');
    }
  }

  function updateStatus() {
    const n = items.length;
    let phrase = 'A quiet little world';
    if (n >= 36) phrase = 'Overflowing with wonder';
    else if (n >= 24) phrase = 'A tiny starlit kingdom';
    else if (n >= 14) phrase = 'Bustling pocket planet';
    else if (n >= 7) phrase = 'A cozy little village';
    else if (n >= 3) phrase = 'A growing meadow';
    else if (n >= 1) phrase = 'First signs of life';

    if (n === 0) {
      statusEl.textContent = phrase;
    } else {
      const unit = n === 1 ? 'wonder' : 'wonders';
      statusEl.textContent = `${n} ${unit} · ${phrase}`;
    }
  }

  function resetPlanet() {
    // Burst sparkles from existing items as they gently vanish
    for (let i = 0; i < items.length; i += 2) {
      const worldAngle = items[i].angle + planet.angle;
      const sx = cx + Math.cos(worldAngle) * (radius + 8);
      const sy = cy + Math.sin(worldAngle) * (radius + 8);
      spawnSparkles(sx, sy, 4);
    }

    items = [];
    tapCount = 0;
    lastType = null;
    planet.angularVel = 0.65;
    planet.pulseVel = -0.32;
    generatePlanetFeatures();
    updateStatus();
    playResetSound();
  }

  // --- Resize Handling ---

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    cx = width * 0.5;
    cy = height * 0.515;
    radius = clamp(Math.min(width, height) * 0.255, 76, 166);

    generateSky();
  }

  // --- Input Handling (Pointer Events + Keyboard) ---

  canvas.addEventListener('pointerdown', (e) => {
    if (pointer.active) return;
    pointer.active = true;
    pointer.id = e.pointerId;
    pointer.startX = e.clientX;
    pointer.startY = e.clientY;
    pointer.lastX = e.clientX;
    pointer.lastY = e.clientY;
    pointer.lastAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
    pointer.lastTime = performance.now();
    pointer.isDragging = false;

    canvas.setPointerCapture(e.pointerId);
    ensureAudio();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointer.active || e.pointerId !== pointer.id) return;

    const now = performance.now();
    const dx = e.clientX - pointer.startX;
    const dy = e.clientY - pointer.startY;
    const distMoved = Math.hypot(dx, dy);

    if (!pointer.isDragging && distMoved >= DRAG_THRESHOLD) {
      pointer.isDragging = true;
      canvas.classList.add('is-dragging');
      markInteracted();
    }

    if (pointer.isDragging) {
      const currentAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
      let delta = angleDiff(currentAngle, pointer.lastAngle);

      // If dragging straight across the center, fallback to horizontal motion
      const distFromCenter = Math.hypot(e.clientX - cx, e.clientY - cy);
      if (distFromCenter < 22) {
        delta = (e.clientX - pointer.lastX) * 0.01;
      }

      const dt = Math.max((now - pointer.lastTime) / 1000, 0.004);
      planet.angle += delta;
      planet.angularVel = clamp(delta / dt, -7.5, 7.5);
      planet.windSwayVel -= delta * 2.2;

      pointer.lastAngle = currentAngle;
      pointer.lastX = e.clientX;
      pointer.lastY = e.clientY;
      pointer.lastTime = now;
    }
  });

  function endPointer(e) {
    if (!pointer.active || e.pointerId !== pointer.id) return;

    const wasDragging = pointer.isDragging;
    pointer.active = false;
    pointer.isDragging = false;
    canvas.classList.remove('is-dragging');

    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    if (!wasDragging) {
      const dist = Math.hypot(e.clientX - cx, e.clientY - cy);
      if (dist <= radius * 1.58) {
        plantAtScreenPoint(e.clientX, e.clientY);
      } else {
        spawnShootingStar(e.clientX, e.clientY);
        playWishSound();
        markInteracted();
      }
    }
  }

  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  soundBtn.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    soundBtn.setAttribute('aria-pressed', String(soundEnabled));
    if (soundEnabled) {
      playTone(587.33, 0, 0.25, 0.06, 'sine');
    }
  });

  resetBtn.addEventListener('click', () => {
    resetPlanet();
  });

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'BUTTON') return;
    if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      // Plant right at the top crown of the planet
      plantAtLocalAngle(-Math.PI * 0.5 - planet.angle);
    } else if (e.code === 'ArrowRight') {
      planet.angularVel = clamp(planet.angularVel + 1.2, -6, 6);
    } else if (e.code === 'ArrowLeft') {
      planet.angularVel = clamp(planet.angularVel - 1.2, -6, 6);
    } else if (e.key === 'r' || e.key === 'R') {
      resetPlanet();
    } else if (e.key === 'm' || e.key === 'M') {
      soundBtn.click();
    }
  });

  window.addEventListener('resize', resize);

  // --- Simulation Update ---

  function update(dt) {
    time += dt;
    moonAngle += dt * 0.095;

    // Planetary rotation & momentum decay back to calm ambient spin
    if (!pointer.isDragging) {
      planet.angle += planet.angularVel * dt;
      const targetVel = IDLE_SPIN;
      planet.angularVel += (targetVel - planet.angularVel) * (1 - Math.exp(-dt * 2.1));
    }

    // Subtle planet heartbeat squish spring
    const pulseForce = -115 * planet.pulse - 13 * planet.pulseVel;
    planet.pulseVel += pulseForce * dt;
    planet.pulse += planet.pulseVel * dt;

    // Gentle tree/flower bend responding to planet spin acceleration
    const targetSway = clamp(-planet.angularVel * 0.065, -0.26, 0.26);
    const swayForce = 42 * (targetSway - planet.windSway) - 7.5 * planet.windSwayVel;
    planet.windSwayVel += swayForce * dt;
    planet.windSway += planet.windSwayVel * dt;

    // Orbiting clouds
    for (const c of clouds) {
      c.angle += c.speed * dt;
    }

    // Update planted miniatures
    const effectiveR = radius * (1 + planet.pulse * 0.06);
    const scaleBase = clamp(effectiveR / 118, 0.72, 1.25);
    for (const item of items) {
      // Elastic spring-in pop
      const k = 210;
      const d = 14.5;
      const accel = k * (item.targetScale - item.scale) - d * item.scaleVel;
      item.scaleVel += accel * dt;
      item.scale = Math.max(0.01, item.scale + item.scaleVel * dt);

      // Windmill sail spin (boosts when you flick the planet!)
      if (item.type === 'windmill') {
        const boost = Math.min(Math.abs(planet.angularVel) * 2.6, 8);
        item.sailAngle += (1.15 + boost) * dt;
      }

      // Chimney smoke puffs & campfire embers
      if (item.type === 'cottage' || item.type === 'camp') {
        item.smokeTimer -= dt;
        if (item.smokeTimer <= 0) {
          const wa = item.angle + planet.angle;
          const outX = Math.cos(wa);
          const outY = Math.sin(wa);
          const tanX = -outY;
          const tanY = outX;
          const s = item.scale * scaleBase;

          if (item.type === 'cottage') {
            item.smokeTimer = rand(0.95, 1.85);
            const hOff = effectiveR - 1.5 + 24.5 * s;
            const tOff = 5.4 * s;
            spawnSmoke(
              cx + outX * hOff + tanX * tOff,
              cy + outY * hOff + tanY * tOff,
              outX,
              outY
            );
          } else {
            item.smokeTimer = rand(0.32, 0.72);
            const hOff = effectiveR - 1.5 + 9.5 * s;
            const tOff = 7.2 * s;
            spawnEmber(
              cx + outX * hOff + tanX * tOff,
              cy + outY * hOff + tanY * tOff,
              outX,
              outY
            );
          }
        }
      }
    }

    // Occasional ambient shooting star when the planet is thriving
    if (Math.random() < dt * (items.length >= 8 ? 0.16 : 0.06)) {
      spawnShootingStar();
    }

    // Update particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'sparkle') {
        p.vx *= Math.exp(-dt * 2.6);
        p.vy *= Math.exp(-dt * 2.6);
      } else if (p.kind === 'smoke') {
        p.size += dt * 3.8;
      }
    }

    // Update shooting stars
    for (let i = shootingStars.length - 1; i >= 0; i--) {
      const s = shootingStars[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        shootingStars.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }

    // Update tap ripples
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.life += dt;
      if (rp.life >= rp.maxLife) {
        ripples.splice(i, 1);
        continue;
      }
      const t = rp.life / rp.maxLife;
      rp.r = 4 + (rp.maxR - 4) * (1 - Math.pow(1 - t, 3));
    }
  }

  // --- Rendering ---

  function drawSky() {
    // Deep twilight cosmos radial gradient
    const bgGrad = ctx.createRadialGradient(
      cx - radius * 0.9,
      cy - radius * 1.1,
      radius * 0.2,
      cx,
      cy,
      Math.max(width, height) * 0.92
    );
    bgGrad.addColorStop(0, '#18244d');
    bgGrad.addColorStop(0.45, '#0e1533');
    bgGrad.addColorStop(1, '#070a18');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Soft warm nebula blush in the upper-left sun direction
    const nebGrad = ctx.createRadialGradient(
      cx - radius * 1.6,
      cy - radius * 1.5,
      10,
      cx - radius * 1.2,
      cy - radius * 1.2,
      radius * 2.9
    );
    nebGrad.addColorStop(0, 'rgba(255, 198, 138, 0.11)');
    nebGrad.addColorStop(0.5, 'rgba(116, 178, 255, 0.05)');
    nebGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = nebGrad;
    ctx.fillRect(0, 0, width, height);

    // Twinkling stars
    for (const s of stars) {
      const twinkle = 0.55 + 0.45 * Math.sin(time * s.twinkleSpeed + s.phase);
      ctx.globalAlpha = s.baseAlpha * twinkle;
      ctx.fillStyle = s.tint;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Shooting stars
    for (const st of shootingStars) {
      const p = st.life / st.maxLife;
      const alpha = Math.sin(p * Math.PI);
      const mag = Math.hypot(st.vx, st.vy) || 1;
      const tx = st.x - (st.vx / mag) * st.length;
      const ty = st.y - (st.vy / mag) * st.length;

      const grad = ctx.createLinearGradient(st.x, st.y, tx, ty);
      grad.addColorStop(0, `rgba(255, 252, 232, ${alpha.toFixed(3)})`);
      grad.addColorStop(0.35, `rgba(170, 224, 255, ${(alpha * 0.55).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(170, 224, 255, 0)');

      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(st.x, st.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(st.x, st.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawMoon(effectiveR) {
    const orbitRx = effectiveR * 1.92;
    const orbitRy = effectiveR * 1.68;
    const mx = cx + Math.cos(moonAngle) * orbitRx;
    const my = cy + Math.sin(moonAngle) * orbitRy;
    const mr = clamp(effectiveR * 0.115, 10, 17);

    // Subtle moon halo
    const halo = ctx.createRadialGradient(mx, my, mr * 0.3, mx, my, mr * 3.2);
    halo.addColorStop(0, 'rgba(255, 244, 206, 0.24)');
    halo.addColorStop(1, 'rgba(255, 244, 206, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(mx, my, mr * 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Moon disc
    ctx.save();
    ctx.translate(mx, my);
    ctx.fillStyle = '#fff3cf';
    ctx.beginPath();
    ctx.arc(0, 0, mr, 0, Math.PI * 2);
    ctx.fill();

    // Soft crescent shadow on lower-right side
    ctx.fillStyle = '#18224a';
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.arc(mr * 0.38, mr * 0.28, mr * 0.88, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawAtmosphere(effectiveR) {
    // Soft glowing aura around the planet
    const aura = ctx.createRadialGradient(
      cx - effectiveR * 0.22,
      cy - effectiveR * 0.22,
      effectiveR * 0.88,
      cx,
      cy,
      effectiveR * 1.44
    );
    aura.addColorStop(0, 'rgba(130, 238, 224, 0.34)');
    aura.addColorStop(0.42, 'rgba(102, 186, 255, 0.15)');
    aura.addColorStop(1, 'rgba(80, 130, 255, 0)');

    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, effectiveR * 1.44, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawPlanetBody(effectiveR) {
    ctx.save();
    ctx.translate(cx, cy);

    // Clip everything inside the planet sphere
    ctx.beginPath();
    ctx.arc(0, 0, effectiveR, 0, Math.PI * 2);
    ctx.clip();

    // Base ocean / lush globe gradient
    const baseGrad = ctx.createRadialGradient(
      -effectiveR * 0.35,
      -effectiveR * 0.35,
      effectiveR * 0.1,
      0,
      0,
      effectiveR * 1.1
    );
    baseGrad.addColorStop(0, '#62c789');
    baseGrad.addColorStop(0.58, '#399e78');
    baseGrad.addColorStop(1, '#1f6166');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(-effectiveR, -effectiveR, effectiveR * 2, effectiveR * 2);

    // Rotating organic terrain & turquoise lake patches
    ctx.save();
    ctx.rotate(planet.angle);
    for (const b of terrainBlobs) {
      const bx = Math.cos(b.angle) * effectiveR * b.dist;
      const by = Math.sin(b.angle) * effectiveR * b.dist;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(b.rot);
      ctx.globalAlpha = b.alpha;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, effectiveR * b.rx, effectiveR * b.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Subtle grassy horizon ring along the edge
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = '#8be39a';
    ctx.lineWidth = Math.max(4, effectiveR * 0.055);
    ctx.beginPath();
    ctx.arc(0, 0, effectiveR - 1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Fixed spatial day/night illumination overlay
    const lightX = Math.cos(LIGHT_ANGLE) * effectiveR * 0.55;
    const lightY = Math.sin(LIGHT_ANGLE) * effectiveR * 0.55;

    // Warm golden sunlight wash on top-left
    const sunWash = ctx.createRadialGradient(
      lightX,
      lightY,
      effectiveR * 0.05,
      lightX,
      lightY,
      effectiveR * 1.25
    );
    sunWash.addColorStop(0, 'rgba(255, 246, 198, 0.28)');
    sunWash.addColorStop(0.55, 'rgba(255, 232, 168, 0.06)');
    sunWash.addColorStop(1, 'rgba(255, 232, 168, 0)');
    ctx.fillStyle = sunWash;
    ctx.fillRect(-effectiveR, -effectiveR, effectiveR * 2, effectiveR * 2);

    // Cozy indigo twilight shadow on bottom-right
    const shadowX = -Math.cos(LIGHT_ANGLE) * effectiveR * 0.72;
    const shadowY = -Math.sin(LIGHT_ANGLE) * effectiveR * 0.72;
    const nightShade = ctx.createRadialGradient(
      shadowX,
      shadowY,
      effectiveR * 0.12,
      shadowX,
      shadowY,
      effectiveR * 1.42
    );
    nightShade.addColorStop(0, 'rgba(10, 15, 42, 0.68)');
    nightShade.addColorStop(0.52, 'rgba(14, 22, 58, 0.34)');
    nightShade.addColorStop(1, 'rgba(14, 22, 58, 0)');
    ctx.fillStyle = nightShade;
    ctx.fillRect(-effectiveR, -effectiveR, effectiveR * 2, effectiveR * 2);

    ctx.restore();

    // Crisp delicate atmospheric rim stroke
    ctx.save();
    ctx.translate(cx, cy);
    const rimGrad = ctx.createLinearGradient(
      Math.cos(LIGHT_ANGLE) * effectiveR,
      Math.sin(LIGHT_ANGLE) * effectiveR,
      -Math.cos(LIGHT_ANGLE) * effectiveR,
      -Math.sin(LIGHT_ANGLE) * effectiveR
    );
    rimGrad.addColorStop(0, 'rgba(225, 255, 235, 0.58)');
    rimGrad.addColorStop(0.5, 'rgba(130, 225, 210, 0.22)');
    rimGrad.addColorStop(1, 'rgba(95, 130, 220, 0.2)');

    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, effectiveR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawClouds(effectiveR) {
    for (const c of clouds) {
      const worldAngle = c.angle + planet.angle * 0.35;
      const dist = effectiveR * c.altitude;
      const x = cx + Math.cos(worldAngle) * dist;
      const y = cy + Math.sin(worldAngle) * dist;
      const lightDot = Math.cos(worldAngle - LIGHT_ANGLE);
      const night = clamp((0.15 - lightDot) / 0.85, 0, 1);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(worldAngle + Math.PI * 0.5);
      ctx.scale(c.scale, c.scale);
      ctx.globalAlpha = c.alpha * (1 - night * 0.42);
      ctx.fillStyle = night > 0.5 ? '#b9ccf0' : '#f4f9ff';

      // Soft puffy 3-lobe miniature cloud
      ctx.beginPath();
      ctx.arc(-8, 1, 5.5, 0, Math.PI * 2);
      ctx.arc(0, -1.5, 7.5, 0, Math.PI * 2);
      ctx.arc(8.5, 1, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  // --- Miniature Item Renderers (local coords: origin on surface, -Y is "up") ---

  function drawPine(item, night) {
    // Trunk
    ctx.fillStyle = '#6c4938';
    ctx.fillRect(-2.2, -7, 4.4, 8.5);

    // Three layered evergreen tiers
    ctx.fillStyle = item.color;
    const tiers = [
      { y: -6, w: 11.5, h: 11 },
      { y: -13, w: 9.2, h: 10 },
      { y: -19.5, w: 6.8, h: 9.5 }
    ];
    for (const t of tiers) {
      ctx.beginPath();
      ctx.moveTo(0, t.y - t.h);
      ctx.lineTo(-t.w, t.y);
      ctx.lineTo(t.w, t.y);
      ctx.closePath();
      ctx.fill();
    }

    // Sunlit edge accent
    if (night < 0.75) {
      ctx.globalAlpha = 0.25 * (1 - night);
      ctx.fillStyle = item.highlight;
      ctx.beginPath();
      ctx.moveTo(0, -29);
      ctx.lineTo(-6.2, -19.5);
      ctx.lineTo(0, -19.5);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function drawBlossom(item, night) {
    // Slightly curved trunk
    ctx.strokeStyle = '#6d4c3d';
    ctx.lineWidth = 3.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.quadraticCurveTo(-1.2, -7, 0.4, -14);
    ctx.stroke();

    // Fluffy canopy puffs
    ctx.fillStyle = item.color;
    ctx.beginPath();
    ctx.arc(-6, -16, 6.2, 0, Math.PI * 2);
    ctx.arc(6.2, -15.5, 5.8, 0, Math.PI * 2);
    ctx.arc(0, -21, 7.6, 0, Math.PI * 2);
    ctx.arc(-2, -15, 6.2, 0, Math.PI * 2);
    ctx.fill();

    // Soft highlight puff
    ctx.globalAlpha = 0.42 * (1 - night * 0.6);
    ctx.fillStyle = item.highlight;
    ctx.beginPath();
    ctx.arc(-2.5, -22.5, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawCottage(item, night) {
    // Chimney
    ctx.fillStyle = '#9c685c';
    ctx.fillRect(3.6, -23.5, 3.6, 8);

    // Cottage walls
    ctx.fillStyle = item.wallColor;
    ctx.fillRect(-8.5, -13, 17, 14.5);

    // Pitched cozy roof
    ctx.fillStyle = item.roofColor;
    ctx.beginPath();
    ctx.moveTo(-11, -12.5);
    ctx.lineTo(0, -23);
    ctx.lineTo(11, -12.5);
    ctx.closePath();
    ctx.fill();

    // Cute arched door
    ctx.fillStyle = '#754e3c';
    ctx.beginPath();
    ctx.arc(-3.2, -4.5, 2.5, Math.PI, 0);
    ctx.lineTo(-0.7, 1.5);
    ctx.lineTo(-5.7, 1.5);
    ctx.closePath();
    ctx.fill();

    // Window (glows bright cozy amber on the night side!)
    const glowStrength = 0.35 + night * 0.65;
    if (night > 0.18) {
      const winGlow = ctx.createRadialGradient(3.6, -7.2, 1, 3.6, -7.2, 13);
      winGlow.addColorStop(0, `rgba(255, 214, 110, ${(0.58 * night).toFixed(3)})`);
      winGlow.addColorStop(1, 'rgba(255, 214, 110, 0)');
      ctx.fillStyle = winGlow;
      ctx.beginPath();
      ctx.arc(3.6, -7.2, 13, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = night > 0.25 ? '#ffe07d' : '#73a9c7';
    ctx.globalAlpha = 0.8 + glowStrength * 0.2;
    ctx.fillRect(1.6, -9.2, 4.2, 4.2);
    ctx.globalAlpha = 1;
  }

  function drawWindmill(item, night) {
    // Tapered tower body
    ctx.fillStyle = item.wallColor;
    ctx.beginPath();
    ctx.moveTo(-6.2, 1.5);
    ctx.lineTo(-4.2, -21);
    ctx.lineTo(4.2, -21);
    ctx.lineTo(6.2, 1.5);
    ctx.closePath();
    ctx.fill();

    // Domed cap
    ctx.fillStyle = item.roofColor;
    ctx.beginPath();
    ctx.arc(0, -21, 4.6, Math.PI, 0);
    ctx.closePath();
    ctx.fill();

    // Tiny window
    ctx.fillStyle = night > 0.3 ? '#ffe082' : '#5e7a99';
    ctx.fillRect(-1.4, -12, 2.8, 3.4);

    // Spinning 4-blade sails
    ctx.save();
    ctx.translate(0, -20.5);
    ctx.rotate(item.sailAngle);

    ctx.strokeStyle = '#6c4d3b';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI * 0.5);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -13.5);
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 250, 238, 0.86)';
      ctx.fillRect(0.6, -13, 3.4, 8.2);
    }

    // Center hub
    ctx.fillStyle = '#5a3e2e';
    ctx.beginPath();
    ctx.arc(0, 0, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawCamp(item, night) {
    // Cozy A-frame tent on the left
    ctx.fillStyle = item.tentColor;
    ctx.beginPath();
    ctx.moveTo(-11.5, 1.5);
    ctx.lineTo(-5.2, -12);
    ctx.lineTo(1.2, 1.5);
    ctx.closePath();
    ctx.fill();

    // Tent entrance flap
    ctx.fillStyle = night > 0.3 ? '#ffcb6b' : '#3a2b2e';
    ctx.beginPath();
    ctx.moveTo(-7.2, 1.5);
    ctx.lineTo(-5.2, -6.2);
    ctx.lineTo(-3.2, 1.5);
    ctx.closePath();
    ctx.fill();

    // Campfire logs on the right
    ctx.strokeStyle = '#6b4632';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(4.5, -0.8);
    ctx.lineTo(9.8, -3.0);
    ctx.moveTo(9.8, -0.8);
    ctx.lineTo(4.5, -3.0);
    ctx.stroke();

    // Flickering fire glow
    const flicker = 0.85 + 0.25 * Math.sin(time * 14 + item.swayPhase);
    const glowR = (10 + night * 11) * flicker;
    const fireGlow = ctx.createRadialGradient(7.2, -5.2, 1, 7.2, -5.2, glowR);
    fireGlow.addColorStop(0, `rgba(255, 175, 72, ${(0.55 + night * 0.35).toFixed(3)})`);
    fireGlow.addColorStop(1, 'rgba(255, 120, 40, 0)');
    ctx.fillStyle = fireGlow;
    ctx.beginPath();
    ctx.arc(7.2, -5.2, glowR, 0, Math.PI * 2);
    ctx.fill();

    // Flame teardrop
    ctx.fillStyle = '#ff7b3d';
    ctx.beginPath();
    ctx.moveTo(4.5, -2.5);
    ctx.quadraticCurveTo(7.2, -11.4 * flicker, 9.9, -2.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ffe57f';
    ctx.beginPath();
    ctx.moveTo(5.7, -2.5);
    ctx.quadraticCurveTo(7.2, -8.0 * flicker, 8.7, -2.5);
    ctx.closePath();
    ctx.fill();
  }

  function drawBloom(item, night) {
    if (item.isMushroom) {
      // Pair of cute toadstools
      const shrooms = [
        { x: -3.5, h: 9.5, r: 5.5, cap: '#e65c5c' },
        { x: 4.2, h: 6.5, r: 4.0, cap: '#f08258' }
      ];
      for (const m of shrooms) {
        ctx.fillStyle = '#f7ebd7';
        ctx.fillRect(m.x - 1.5, -m.h, 3, m.h + 1.5);

        ctx.fillStyle = m.cap;
        ctx.beginPath();
        ctx.arc(m.x, -m.h, m.r, Math.PI, 0);
        ctx.closePath();
        ctx.fill();

        // Cute white spots
        ctx.fillStyle = '#fff9f0';
        ctx.beginPath();
        ctx.arc(m.x - m.r * 0.36, -m.h - m.r * 0.4, 1.0, 0, Math.PI * 2);
        ctx.arc(m.x + m.r * 0.3, -m.h - m.r * 0.55, 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Cluster of cheerful wildflowers
      const stalks = [
        { x: -4.2, h: 11.5 },
        { x: 0.4, h: 15.0 },
        { x: 4.8, h: 10.2 }
      ];
      ctx.strokeStyle = '#53b870';
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      for (const s of stalks) {
        ctx.beginPath();
        ctx.moveTo(s.x * 0.5, 1.5);
        ctx.quadraticCurveTo(s.x * 0.8, -s.h * 0.5, s.x, -s.h);
        ctx.stroke();

        ctx.fillStyle = item.color;
        ctx.beginPath();
        ctx.arc(s.x, -s.h, 3.1, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#fff7cc';
        ctx.beginPath();
        ctx.arc(s.x, -s.h, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Subtle firefly orbiting blooms at night
    if (night > 0.35) {
      const fx = Math.sin(time * 2.6 + item.swayPhase) * 8;
      const fy = -16 + Math.cos(time * 3.1 + item.swayPhase) * 4;
      const pulse = 0.5 + 0.5 * Math.sin(time * 6 + item.swayPhase);
      ctx.fillStyle = `rgba(220, 255, 150, ${(night * pulse * 0.9).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(fx, fy, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawLighthouse(item, night) {
    // Sweeping golden beam (visible especially on the twilight side!)
    const beamStrength = 0.12 + night * 0.42;
    const sweep = Math.sin(time * 1.65 + item.swayPhase);
    const beamDir = sweep >= 0 ? 1 : -1;
    const beamWidth = Math.abs(sweep) * 58 + 14;

    ctx.save();
    ctx.translate(0, -25.5);
    const beamGrad = ctx.createLinearGradient(0, 0, beamDir * beamWidth, -6);
    beamGrad.addColorStop(0, `rgba(255, 236, 156, ${beamStrength.toFixed(3)})`);
    beamGrad.addColorStop(1, 'rgba(255, 236, 156, 0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(0, -1.5);
    ctx.lineTo(beamDir * beamWidth, -13);
    ctx.lineTo(beamDir * beamWidth, 8);
    ctx.lineTo(0, 1.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Striped tower
    ctx.fillStyle = '#f8f4ec';
    ctx.beginPath();
    ctx.moveTo(-5.2, 1.5);
    ctx.lineTo(-3.2, -23);
    ctx.lineTo(3.2, -23);
    ctx.lineTo(5.2, 1.5);
    ctx.closePath();
    ctx.fill();

    // Red stripes
    ctx.fillStyle = item.stripeColor;
    ctx.beginPath();
    ctx.moveTo(-4.6, -5.5);
    ctx.lineTo(-4.1, -11.5);
    ctx.lineTo(4.1, -11.5);
    ctx.lineTo(4.6, -5.5);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(-3.7, -16.5);
    ctx.lineTo(-3.3, -21);
    ctx.lineTo(3.3, -21);
    ctx.lineTo(3.7, -16.5);
    ctx.closePath();
    ctx.fill();

    // Lantern glass & glowing bulb
    ctx.fillStyle = '#ffe98c';
    ctx.fillRect(-2.6, -27.5, 5.2, 4.5);

    // Roof cap
    ctx.fillStyle = item.stripeColor;
    ctx.beginPath();
    ctx.moveTo(-3.8, -27.5);
    ctx.lineTo(0, -31.5);
    ctx.lineTo(3.8, -27.5);
    ctx.closePath();
    ctx.fill();
  }

  function drawItems(effectiveR) {
    const scaleBase = clamp(effectiveR / 118, 0.72, 1.25);

    for (const item of items) {
      const worldAngle = item.angle + planet.angle;
      const sx = cx + Math.cos(worldAngle) * (effectiveR - 1.5);
      const sy = cy + Math.sin(worldAngle) * (effectiveR - 1.5);

      const lightDot = Math.cos(worldAngle - LIGHT_ANGLE);
      const night = clamp((0.15 - lightDot) / 0.85, 0, 1);

      const gentleSway = Math.sin(time * item.swaySpeed + item.swayPhase) * 0.038;
      const swayMultiplier = item.type === 'cottage' || item.type === 'lighthouse' ? 0.22 : 1;
      const totalBend = (gentleSway + planet.windSway) * swayMultiplier;

      const s = item.scale * scaleBase;

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(worldAngle + Math.PI * 0.5 + totalBend);
      ctx.scale(s, s);

      switch (item.type) {
        case 'pine':
          drawPine(item, night);
          break;
        case 'blossom':
          drawBlossom(item, night);
          break;
        case 'cottage':
          drawCottage(item, night);
          break;
        case 'windmill':
          drawWindmill(item, night);
          break;
        case 'camp':
          drawCamp(item, night);
          break;
        case 'bloom':
          drawBloom(item, night);
          break;
        case 'lighthouse':
          drawLighthouse(item, night);
          break;
      }

      ctx.restore();
    }
  }

  function drawEffects() {
    // Expanding tap rings
    for (const rp of ripples) {
      const alpha = (1 - rp.life / rp.maxLife) * 0.65;
      ctx.strokeStyle = `rgba(220, 250, 255, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Sparkles, chimney smoke, and campfire embers
    for (const p of particles) {
      const t = p.life / p.maxLife;
      const alpha = p.kind === 'smoke' ? (1 - t) * 0.36 : 1 - t;
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = p.color;

      if (p.kind === 'sparkle') {
        const r = p.size * (1 - t * 0.4);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function render() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const effectiveR = radius * (1 + planet.pulse * 0.06);

    drawSky();
    drawMoon(effectiveR);
    drawAtmosphere(effectiveR);
    drawItems(effectiveR);
    drawPlanetBody(effectiveR);
    drawClouds(effectiveR);
    drawEffects();
  }

  // --- Main Loop ---

  function tick(now) {
    const dt = Math.min((now - lastFrameTime) / 1000, 0.05);
    lastFrameTime = now;

    update(dt);
    render();
    requestAnimationFrame(tick);
  }

  // --- Boot ---

  resize();
  generatePlanetFeatures();
  updateStatus();
  requestAnimationFrame(tick);
})();
