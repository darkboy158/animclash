// Draws the character with WebGL 2: smooth shading, crossing triangles in red, and a camera that turns around it.
// No dependencies. The browser page and the HTML report use the same class.

export class View {
  /** @param {HTMLCanvasElement} canvas @param {{ onError?: (message: string) => void }} [hooks] */
  constructor(canvas, hooks = {}) {
    this.canvas = canvas;
    this.camera = { yaw: .5, pitch: .16, distance: 3, target: [0, 1, 0] };
    this.parts = [];
    this.count = 0;
    this.lit = 0;
    this.clear = false;
    this.floor = 0;
    this.size = 2;
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true });
    if (!gl) {
      hooks.onError?.('This browser cannot draw 3D (WebGL 2 is missing or switched off). The test itself still works.');
      this.draw = () => { };
      this.upload = () => { };
      this.light = () => { };
      this.setMesh = () => { };
      this.#listen();
      return;
    }
    const program = (vertex, fragment) => {
      const p = gl.createProgram();
      for (const [type, text] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment]
      ]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, '#version 300 es\nprecision highp float;\n' + text);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.bindAttribLocation(p, 0, 'position');
      gl.bindAttribLocation(p, 1, 'normal');
      gl.linkProgram(p);
      const at = {};
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
        const u = gl.getActiveUniform(p, i);
        at[u.name] = gl.getUniformLocation(p, u.name);
      }
      return { p, at };
    };
    this.solid = program(
      `
        in vec3 position, normal;
        uniform mat4 view, lens;
        out vec3 n, eye;
        void main() {
          vec4 p = view * vec4(position, 1.);
          eye = p.xyz;
          n = mat3(view) * normal;
          gl_Position = lens * p;
        }`,
      `
        in vec3 n, eye;
        uniform vec4 color;
        uniform float flat_;
        out vec4 o;
        void main() {
          vec3 m = normalize(n);
          if (dot(m, eye) > 0.) m = -m;
          float key = max(0., dot(m, normalize(vec3(-.45, .75, .6)))), sky = m.y * .5 + .5, rim = pow(1. - max(0., dot(m, -normalize(eye))), 3.);
          vec3 base = pow(color.rgb, vec3(2.2)), c = base * (.2 + .32 * sky + .72 * key) + rim * .07;
          if (!gl_FrontFacing) c *= .62;
          c = mix(c, base, flat_);
          o = vec4(pow(c, vec3(1. / 2.2)), 1.) * color.a;
        }`
    );
    this.ground = program(
      `
        in vec3 position;
        uniform mat4 view, lens;
        uniform vec3 centre;
        uniform float size;
        out vec2 w;
        void main() {
          w = position.xz * size * 1.6;
          gl_Position = lens * view * vec4(centre + vec3(w.x, 0., w.y), 1.);
        }`,
      `
        in vec2 w;
        uniform float size, unit;
        uniform vec4 ink;
        out vec4 o;
        void main() {
          vec2 g = w / unit, f = fwidth(g), d = abs(fract(g - .5) - .5) / max(f, 1e-5);
          float line = 1. - min(min(d.x, d.y), 1.), fade = smoothstep(size * 1.55, size * .2, length(w));
          o = vec4(ink.rgb, 1.) * line * fade * ink.a;
        }`
    );
    this.buffers = {
      position: gl.createBuffer(),
      normal: gl.createBuffer(),
      index: gl.createBuffer(),
      lit: gl.createBuffer(),
      square: gl.createBuffer()
    };
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.square);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1]), gl.STATIC_DRAW);
    this.#listen();
  }

  /**
   * @param {{ positions: Float32Array|Float64Array, index: Uint32Array, parts: { first: number, count: number, color:
   * number[] }[] }} mesh first and count are triangles
   */
  setMesh({ positions, index, parts }) {
    const { gl, buffers } = this;
    this.parts = parts;
    this.index = index;
    this.count = positions.length / 3;
    this.P = new Float32Array(positions.length);
    this.N = new Float32Array(positions.length);
    this.lit = 0;
    const same = new Map(), join = this.join = new Uint32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const key = `${Math.fround(positions[i * 3])} ${Math.fround(positions[i * 3 + 1])} ${Math.fround(positions[i * 3 + 2])}`,
        j = same.get(key);
      if (j === undefined) { same.set(key, i); join[i] = i; } else join[i] = j;
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.index);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    for (const k of ['position', 'normal']) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers[k]);
      gl.bufferData(gl.ARRAY_BUFFER, this.P.byteLength, gl.DYNAMIC_DRAW);
    }
    this.upload(positions);
  }

  /** New positions for the same mesh. */
  upload(positions) {
    const { gl, P, N, index, join } = this;
    P.set(positions);
    N.fill(0);
    for (let t = 0; t < index.length; t += 3) {
      const a = index[t] * 3,
        b = index[t + 1] * 3,
        c = index[t + 2] * 3,
        ux = P[b] - P[a],
        uy = P[b + 1] - P[a + 1],
        uz = P[b + 2] - P[a + 2],
        vx = P[c] - P[a],
        vy = P[c + 1] - P[a + 1],
        vz = P[c + 2] - P[a + 2],
        x = uy * vz - uz * vy,
        y = uz * vx - ux * vz,
        z = ux * vy - uy * vx;
      for (let k = 0; k < 3; k++) { const j = join[index[t + k]] * 3; N[j] += x; N[j + 1] += y; N[j + 2] += z; }
    }
    for (let i = 0; i < this.count; i++) {
      const j = join[i] * 3, l = i === join[i] ? Math.hypot(N[j], N[j + 1], N[j + 2]) || 1 : 1;
      N[i * 3] = N[j] / l;
      N[i * 3 + 1] = N[j + 1] / l;
      N[i * 3 + 2] = N[j + 2] / l;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.position);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, P);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.normal);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, N);
  }

  /** Triangles to show in red. */
  light(triangles) {
    const { gl, index } = this, list = new Uint32Array(triangles.length * 3);
    for (let i = 0; i < triangles.length; i++) for (let k = 0; k < 3; k++) list[i * 3 + k] = index[triangles[i] * 3 + k];
    this.lit = list.length;
    if (!list.length) return;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.lit);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, list, gl.DYNAMIC_DRAW);
  }

  /** Puts the whole box in view. */
  frame(lo, hi, keepAngle = false) {
    const size = this.size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
    this.floor = lo[1];
    this.camera.target = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    this.camera.distance = this.#fit(size * .5);
    this.home = structuredClone(this.camera);
    if (!keepAngle) { this.camera.yaw = .5; this.camera.pitch = .16; }
    this.goal = null;
    this.changed();
  }

  #fit(radius) {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    return radius / Math.sin(.32) / Math.min(1, w / h * 1.15);
  }

  /** Moves the camera smoothly to a place. radius: how much around it should be seen. direction: where to look from. */
  goTo(at, radius, direction) {
    const c = this.camera, g = { target: at.slice(), distance: this.#fit(radius), yaw: c.yaw, pitch: c.pitch };
    if (direction && Math.hypot(direction[0], direction[2]) > 1e-3) {
      g.yaw = Math.atan2(direction[0], direction[2]);
      while (g.yaw - c.yaw > Math.PI) g.yaw -= 2 * Math.PI;
      while (c.yaw - g.yaw > Math.PI) g.yaw += 2 * Math.PI;
      g.pitch = Math.max(-.5, Math.min(.8, Math.atan2(direction[1], Math.hypot(direction[0], direction[2]))));
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) Object.assign(c, g); else this.goal = g;
    this.changed();
  }

  changed() {
    if (this.waiting) return;
    this.waiting = true;
    requestAnimationFrame(() => {
      this.waiting = false;
      const { goal, camera: c } = this;
      if (goal) {
        let far = 0;
        const move = (from, to) => { far = Math.max(far, Math.abs(to - from) / this.size); return from + (to - from) * .2; };
        c.yaw = move(c.yaw, goal.yaw);
        c.pitch = move(c.pitch, goal.pitch);
        c.distance = move(c.distance, goal.distance);
        c.target = c.target.map((v, k) => move(v, goal.target[k]));
        if (far < 1e-3) { Object.assign(c, goal); this.goal = null; } else this.changed();
      }
      this.draw();
    });
  }

  draw() {
    const { gl, canvas, camera: c, solid, ground, buffers } = this,
      ratio = Math.min(2, devicePixelRatio || 1),
      w = Math.max(1, Math.round(canvas.clientWidth * ratio)),
      h = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.count) return;
    const cy = Math.cos(c.yaw),
      sy = Math.sin(c.yaw),
      cp = Math.cos(c.pitch),
      sp = Math.sin(c.pitch),
      X = [cy, 0, -sy],
      Z = [sy * cp, sp, cy * cp],
      Y = [-sy * sp, cp, -cy * sp],
      eye = c.target.map((v, k) => v + Z[k] * c.distance),
      dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const view = [X[0], Y[0], Z[0], 0, X[1], Y[1], Z[1], 0, X[2], Y[2], Z[2], 0, -dot(X, eye), -dot(Y, eye), -dot(Z, eye), 1],
      f = 1 / Math.tan(.32),
      near = c.distance * .02,
      far = c.distance + this.size * 6,
      lens = [f * h / w, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    if (w < h) { lens[0] = f; lens[5] = f * w / h; }
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const dark = this.dark;
    const use = q => {
      gl.useProgram(q.p);
      gl.uniformMatrix4fv(q.at.view, false, view);
      gl.uniformMatrix4fv(q.at.lens, false, lens);
    };
    use(solid);
    gl.uniform1f(solid.at.flat_, 0);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.position);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.normal);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.index);
    const parts = alpha => {
      for (const p of this.parts) {
        gl.uniform4f(solid.at.color, p.color[0], p.color[1], p.color[2], alpha);
        gl.drawElements(gl.TRIANGLES, p.count * 3, gl.UNSIGNED_INT, p.first * 12);
      }
    };
    if (this.clear) {
      gl.colorMask(false, false, false, false);
      parts(1);
      gl.colorMask(true, true, true, true);
      gl.depthFunc(gl.LEQUAL);
      parts(.3);
      gl.depthFunc(gl.LESS);
    } else
      parts(1);
    if (this.lit) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.lit);
      const red = dark ? [1, .33, .25] : [.86, .15, .09];
      gl.uniform1f(solid.at.flat_, .55);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-2, -2);
      gl.uniform4f(solid.at.color, ...red, 1);
      gl.depthFunc(gl.LEQUAL);
      gl.drawElements(gl.TRIANGLES, this.lit, gl.UNSIGNED_INT, 0); // what can be seen
      gl.uniform4f(solid.at.color, ...red, .38);
      gl.depthFunc(gl.GREATER);
      gl.depthMask(false);
      gl.drawElements(gl.TRIANGLES, this.lit, gl.UNSIGNED_INT, 0);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.POLYGON_OFFSET_FILL); // what is hidden behind the skin
    }
    if (c.pitch > -.02) {
      use(ground);
      gl.disableVertexAttribArray(1);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.square);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.uniform3f(ground.at.centre, this.home?.target[0] || 0, this.floor, this.home?.target[2] || 0);
      gl.uniform1f(ground.at.size, this.size);
      gl.uniform1f(ground.at.unit, 10 ** Math.round(Math.log10(this.size / 6)));
      gl.uniform4f(ground.at.ink, ...(dark ? [.8, .85, .83] : [.2, .25, .24]), dark ? .22 : .26);
      gl.depthMask(false);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.depthMask(true);
    }
  }

  #listen() {
    const { canvas, camera: c } = this, fingers = new Map();
    let gap = 0;
    const redraw = () => { this.goal = null; this.changed(); };
    const slide = (dx, dy) => {
      const k = c.distance * .0011, cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
      c.target[0] -= (cy * dx + sy * sp * dy) * k;
      c.target[1] += cp * dy * k;
      c.target[2] -= (-sy * dx + cy * sp * dy) * k;
    },
      zoom = f => { c.distance = Math.max(this.size * .02, Math.min(this.size * 12, c.distance * f)); };
    canvas.addEventListener('pointerdown', e => {
      canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      gap = 0;
    });
    canvas.addEventListener('pointermove', e => {
      const old = fingers.get(e.pointerId);
      if (!old) return;
      const dx = e.clientX - old[0], dy = e.clientY - old[1];
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()], g = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (gap) zoom(gap / g);
        gap = g;
        slide(dx / 2, dy / 2);
      } else if (e.shiftKey || e.buttons & 6)
        slide(dx, dy);
      else { c.yaw -= dx * .008; c.pitch = Math.max(-1.5, Math.min(1.5, c.pitch + dy * .008)); }
      redraw();
    });
    for (const name of ['pointerup', 'pointercancel'])
      canvas.addEventListener(name, e => { fingers.delete(e.pointerId); gap = 0; });
    canvas.addEventListener(
      'wheel',
      e => { e.preventDefault(); zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * .0022)); redraw(); },
      { passive: false }
    );
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('dblclick', () => {
      if (this.home) { this.goal = structuredClone(this.home); this.goal.yaw = c.yaw; this.goal.pitch = .16; this.changed(); }
    });
    canvas.addEventListener('keydown', e => {
      const step = .12,
        k = {
          ArrowLeft: () => { c.yaw -= step; },
          ArrowRight: () => { c.yaw += step; },
          ArrowUp: () => { c.pitch = Math.min(1.5, c.pitch + step); },
          ArrowDown: () => { c.pitch = Math.max(-1.5, c.pitch - step); },
          '+': () => zoom(.88),
          '=': () => zoom(.88),
          '-': () => zoom(1.14)
        }[e.key];
      if (!k || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      k();
      redraw();
    });
    new ResizeObserver(() => this.changed()).observe(canvas);
  }
}
