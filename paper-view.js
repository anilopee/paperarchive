const FOV = Math.tan(Math.PI / 10);
const IDENTITY_CROP = [0, 0, 1, 1];
const NEAR = .3;
const FAR = 22;

export function cameraBasis(yaw, pitch) {
  const forward = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
  return { forward, right, up: cross(forward, right) };
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const LIGHT = cameraBasis(-.65, .7);

export function project(point, view, aspect) {
  const depth = view.distance - dot(view.forward, point);
  const span = view.orthographic ? 1.6 : depth * FOV;
  return [dot(view.right, point) / (span * aspect) - (view.crop?.[0] || 0),
    dot(view.up, point) / span - (view.crop?.[1] || 0), depth];
}

export function screenPoint(x, y, depth, view, aspect) {
  const span = depth * FOV;
  const a = (x + (view.crop?.[0] || 0)) * span * aspect;
  const b = (y + (view.crop?.[1] || 0)) * span;
  const z = view.distance - depth;
  return view.forward.map((value, i) => value * z + view.right[i] * a + view.up[i] * b);
}

export function pickPaper(mesh, x, y, view, aspect) {
  const origin = view.forward.map(value => value * view.distance);
  const end = screenPoint(x, y, 1, view, aspect);
  const dir = end.map((value, i) => value - origin[i]);
  let nearest = Infinity;
  let hit;
  const p = mesh.positions;
  const indices = mesh.triangles;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ab = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const ac = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const h = cross(dir, ac);
    const det = dot(ab, h);
    if (Math.abs(det) < 1e-8) continue;
    const from = [origin[0] - p[a], origin[1] - p[a + 1], origin[2] - p[a + 2]];
    const u = dot(from, h) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(from, ab);
    const v = dot(dir, q) / det;
    if (v < 0 || u + v > 1) continue;
    const depth = dot(ac, q) / det;
    if (depth < NEAR || depth >= nearest) continue;
    nearest = depth;
    const uv = [0, 0];
    for (let j = 0; j < 2; j++) uv[j] = mesh.uv[indices[i] * 2 + j] * (1 - u - v)
      + mesh.uv[indices[i + 1] * 2 + j] * u + mesh.uv[indices[i + 2] * 2 + j] * v;
    hit = {
      pos: origin.map((value, j) => value + dir[j] * depth), uv, depth,
      contact: { a, b, c, u, v },
    };
  }
  return hit;
}

export function exportFrame(mesh, view, longEdge) {
  let left = Infinity, right = -Infinity, top = -Infinity, bottom = Infinity;
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    const [x, y] = project(p.subarray(i, i + 3), view, 1);
    left = Math.min(left, x); right = Math.max(right, x);
    bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  const largest = Math.max(right - left, top - bottom);
  const border = largest * .024;
  const w = Math.max(right - left, largest * .001) + border * 2;
  const h = Math.max(top - bottom, largest * .001) + border * 2;
  return {
    width: Math.max(1, Math.round(longEdge * w / Math.max(w, h))),
    height: Math.max(1, Math.round(longEdge * h / Math.max(w, h))),
    crop: [(left + right) / 2, (top + bottom) / 2, 2 / w, 2 / h],
  };
}

const SUN = `
uniform vec3 uSun, uSunRight, uSunUp;
vec3 sunProject(vec3 p) {
  return vec3(dot(uSunRight, p)/3.1, dot(uSunUp, p)/3.1, -dot(uSun, p)/4.2);
}`;

const DEPTH_VERTEX = `#version 300 es
layout(location=0) in vec3 aPosition;
${SUN}
void main() { gl_Position = vec4(sunProject(aPosition), 1.0); }`;

const DEPTH_FRAGMENT = `#version 300 es
precision highp float;
void main() {}`;

const PAPER_VERTEX = `#version 300 es
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
uniform vec3 uRight, uUp, uForward;
uniform vec2 uHalf;
uniform vec4 uCrop;
uniform float uDistance, uOrtho, uEdge;
out vec3 vPosition, vNormal;
out vec2 vUV;
void main() {
  vPosition = aPosition;
  vNormal = aNormal;
  vUV = aUV;
  float d = uDistance - dot(uForward, aPosition);
  vec2 xy = vec2(dot(uRight, aPosition), dot(uUp, aPosition)) / uHalf;
  float w = mix(d, 1.0, uOrtho);
  float z = mix((${FAR + NEAR}) / (${FAR - NEAR}) * d - (${2 * FAR * NEAR}) / (${FAR - NEAR}), 2.0 * (d - ${NEAR}) / (${FAR - NEAR}) - 1.0, uOrtho);
  gl_Position = vec4((xy - uCrop.xy * w) * uCrop.zw, z - uEdge * 0.00035 * w, w);
}`;

const PAPER_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uImage, uShadow, uPaper;
uniform vec3 uEye;
uniform float uEdge, uShadowStep, uMatte, uMaterial;
uniform bool uInteracting;
${SUN}
in vec3 vPosition, vNormal;
in vec2 vUV;
out vec4 outColor;

float paperNoise(vec2 p) {
  vec3 s = fract(vec3(p.xyx) * 0.1031);
  s += dot(s, s.yzx + 33.33);
  return fract((s.x + s.y) * s.z);
}

float shade(vec3 normal) {
  vec3 p = sunProject(vPosition) * 0.5 + 0.5;
  if (min(p.x, p.y) < 0.0 || max(p.x, p.y) > 1.0) return 1.0;
  float bias = 0.0025 + 0.0035 * (1.0 - abs(dot(normal, uSun)));
  if (uInteracting) {
    vec2 d = vec2(1.45 * uShadowStep, 0.0);
    vec4 depths = vec4(texture(uShadow, p.xy + d.xy).r, texture(uShadow, p.xy - d.xy).r,
                       texture(uShadow, p.xy + d.yx).r, texture(uShadow, p.xy - d.yx).r);
    return dot(step(vec4(p.z - bias), depths), vec4(.25));
  }
  float lit = 0.0;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      float depth = texture(uShadow, p.xy + vec2(float(x), float(y)) * uShadowStep).r;
      lit += step(p.z - bias, depth);
    }
  }
  return lit / 25.0;
}

void main() {
  vec3 smoothNormal = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 n = smoothNormal;
  vec3 cream = vec3(0.96, 0.955, 0.935);
  vec4 printColor = texture(uImage, vUV);
  vec3 ink = gl_FrontFacing ? mix(cream, printColor.rgb, printColor.a) : cream;
  float grain = paperNoise(floor(vUV * vec2(1900.0, 1900.0)));
  float shadow = shade(n);
  float direct = max(0.0, dot(n, uSun));
  float bounce = 0.52 + 0.10 * max(0.0, n.z);
  float light = bounce + direct * (0.12 + 0.34 * shadow);
  vec3 warm = mix(vec3(0.94, 0.95, 0.96), vec3(1.02, 1.01, 0.99), clamp(direct * shadow + 0.32, 0.0, 1.0));
  vec3 halfway = normalize(uSun + normalize(uEye - vPosition));
  float reflection = pow(max(dot(n, halfway), 0.0), 12.0) * 0.012 * shadow;
  vec3 paper = pow(pow(ink, vec3(2.2)) * light * warm + reflection, vec3(1.0 / 2.2));
  paper *= 0.998 + grain * 0.004;
  if (uMatte > 0.5) {
    vec3 textureColor = texture(uPaper, vUV).rgb;
    float fiber = dot(textureColor, vec3(0.2126, 0.7152, 0.0722));
    float surface = clamp(1.0 + (fiber - 0.94) * 0.42, 0.94, 1.025);
    paper = clamp(paper * surface, 0.0, 1.0);
  }
  if (uMaterial > 1.5 && uMaterial < 2.5) paper *= .975;
  if (uMaterial > 2.5 && uMaterial < 3.5) paper *= .92;
  vec3 eye = normalize(uEye - vPosition);
  vec3 reflected = reflect(-eye, n);
  // Broad studio cards give natural reflections without periodic metallic bands.
  float panel = smoothstep(.70, .97, dot(reflected, normalize(vec3(-.38, .67, .64))));
  float fill = smoothstep(.74, .99, dot(reflected, normalize(vec3(.58, .26, .77))));
  float strip = smoothstep(.15, .95, 1.0 - abs(reflected.x * .65 + reflected.y * .25 - .18) * 3.2)
    * smoothstep(-.45, .35, reflected.z);
  float specular = 0.0;
  if (uMaterial > 1.5 && uMaterial < 2.5) specular = .12 * panel + .035 * fill + .025 * strip;
  if (uMaterial > 2.5 && uMaterial < 3.5) specular = .24 * panel + .07 * fill + .07 * strip;
  if (uMaterial > 4.5 && uMaterial < 5.5) specular = .42 * panel + .38 * strip;
  if (!gl_FrontFacing && uMaterial > 4.5 && uMaterial < 5.5) specular *= .12;
  paper = clamp(paper + vec3(specular * shadow), 0.0, 1.0);
  if (uMaterial > 5.5) {
    float environment = .34 + .24 * smoothstep(-.7, .8, reflected.y)
      + .26 * panel + .13 * fill + .09 * strip;
    float scratches = paperNoise(vec2(floor(vUV.x * 950.0), floor(vUV.y * 65.0)));
    vec3 metal = vec3(environment * (.985 + .03 * scratches));
    float luminance = dot(printColor.rgb, vec3(.2126, .7152, .0722));
    float inkCoverage = gl_FrontFacing ? printColor.a * (1.0 - smoothstep(.65, .96, luminance)) : 0.0;
    vec3 printedMetal = mix(metal, paper * (.8 + .2 * environment), inkCoverage);
    // Reflections belong to the whole surface, including dark and coloured ink.
    float reflectedLight = clamp(.07 + .42 * pow(panel, 3.0) + .18 * pow(fill, 3.0) + .22 * strip * strip, 0.0, .62);
    paper = mix(printedMetal, vec3(.92), reflectedLight * mix(.65, 1.0, shadow));
  }
  float alpha = 1.0;
  if (uMaterial > 3.5 && uMaterial < 4.5) {
    vec2 weaveCoord = vUV * vec2(620.0, 820.0);
    vec2 footprint = fwidth(weaveCoord);
    vec2 thread = 1.0 - smoothstep(vec2(.08), vec2(.24), abs(fract(weaveCoord) - .5));
    float net = mix(max(thread.x, thread.y), .52, smoothstep(.35, 1.1, max(footprint.x, footprint.y)));
    alpha = mix(.18, .48, net);
    if (gl_FrontFacing) alpha = mix(alpha, .70 * mix(.42, 1.0, net), printColor.a);
    paper = mix(vec3(.9, .89, .85) * light, paper, gl_FrontFacing ? printColor.a : 0.0);
  }
  if (uEdge > 0.5) paper = mix(paper, cream * 0.83, 0.43);
  outColor = vec4(paper, alpha);
}`;

export class PaperView {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL 2');
    this.gl = gl;
    this.depthProgram = this.makeProgram(DEPTH_VERTEX, DEPTH_FRAGMENT);
    this.paperProgram = this.makeProgram(PAPER_VERTEX, PAPER_FRAGMENT);
    this.maxImageSize = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    this.maxOutputSize = Math.min(3000, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
    this.shadowSize = Math.min(1536, this.maxImageSize);
    this.meshVAO = gl.createVertexArray();
    this.sortedFaces = gl.createBuffer();
    this.positionBuffer = gl.createBuffer();
    this.normalBuffer = gl.createBuffer();
    this.uvBuffer = gl.createBuffer();
    this.faces = gl.createBuffer();
    this.edges = gl.createBuffer();
    this.image = gl.createTexture();
    this.paperTexture = gl.createTexture();
    this.shadow = gl.createTexture();
    this.shadowFramebuffer = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, this.shadow);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadow, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Depth buffer');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clearColor(0, 0, 0, 0);
    for (const { program, uniform } of [this.depthProgram, this.paperProgram]) {
      gl.useProgram(program);
      gl.uniform3fv(uniform('uSun'), LIGHT.forward);
      gl.uniform3fv(uniform('uSunRight'), LIGHT.right);
      gl.uniform3fv(uniform('uSunUp'), LIGHT.up);
    }
  }

  makeProgram(vertex, fragment) {
    const gl = this.gl;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    const locations = new Map();
    return { program, uniform: name => {
      if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
      return locations.get(name);
    } };
  }

  setSource(source, mesh) {
    const gl = this.gl;
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    const scale = Math.min(1, this.maxImageSize / Math.max(w, h));
    let texture = source;
    if (scale < 1) {
      texture = document.createElement('canvas');
      texture.width = Math.max(1, Math.round(w * scale));
      texture.height = Math.max(1, Math.round(h * scale));
      const context = texture.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, texture.width, texture.height);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.image);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.setMesh(mesh);
  }

  setPaperTexture(image) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.paperTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  setMesh(mesh) {
    const gl = this.gl;
    this.mesh = mesh;
    gl.bindVertexArray(this.meshVAO);
    const attributes = [[this.positionBuffer, mesh.positions, 3], [this.normalBuffer, mesh.computeNormals(), 3], [this.uvBuffer, mesh.uv, 2]];
    attributes.forEach(([buffer, data, size], location) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, location === 2 ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.faces);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.triangles, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.edges);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.boundary, gl.STATIC_DRAW);
    this.updateGeometry();
  }

  updateGeometry() {
    const gl = this.gl;
    gl.bindVertexArray(this.meshVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.mesh.positions);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.normalBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.mesh.computeNormals());
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFramebuffer);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.depthProgram.program);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.faces);
    gl.drawElements(gl.TRIANGLES, this.mesh.triangles.length, gl.UNSIGNED_SHORT, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  draw(view, aspect, crop = view.crop || IDENTITY_CROP, edges = true, interacting = false) {
    const { gl, canvas } = this;
    const { program, uniform } = this.paperProgram;
    gl.bindVertexArray(this.meshVAO);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    gl.uniform3fv(uniform('uRight'), view.right);
    gl.uniform3fv(uniform('uUp'), view.up);
    gl.uniform3fv(uniform('uForward'), view.forward);
    gl.uniform3fv(uniform('uEye'), view.forward.map(value => value * view.distance));
    gl.uniform4fv(uniform('uCrop'), crop);
    gl.uniform1f(uniform('uDistance'), view.distance);
    gl.uniform1f(uniform('uOrtho'), view.orthographic ? 1 : 0);
    gl.uniform1f(uniform('uShadowStep'), 1.8 / this.shadowSize);
    gl.uniform1i(uniform('uInteracting'), interacting ? 1 : 0);
    const half = view.orthographic ? 1.6 : FOV;
    gl.uniform2f(uniform('uHalf'), half * aspect, half);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.image);
    gl.uniform1i(uniform('uImage'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.shadow);
    gl.uniform1i(uniform('uShadow'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.paperTexture);
    gl.uniform1i(uniform('uPaper'), 2);
    gl.uniform1f(uniform('uMatte'), this.matte ? 1 : 0);
    const materialIds = { smooth: 0, matte: 1, gloss: 2, vinyl: 3, tulle: 4, wrap: 5, foil: 6 };
    const material = materialIds[this.material] ?? 1;
    gl.uniform1f(uniform('uMaterial'), material);
    gl.uniform1f(uniform('uEdge'), 0);
    if (material === 4) {
      const indices = this.mesh.triangles;
      const p = this.mesh.positions;
      const triangles = [];
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i], b = indices[i + 1], c = indices[i + 2];
        const depth = [0, 1, 2].reduce((sum, k) => sum + (p[a * 3 + k] + p[b * 3 + k] + p[c * 3 + k]) * view.forward[k], 0);
        triangles.push({ i, depth });
      }
      triangles.sort((a, b) => a.depth - b.depth);
      const sorted = new Uint16Array(indices.length);
      triangles.forEach(({ i }, j) => sorted.set(indices.subarray(i, i + 3), j * 3));
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.sortedFaces);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sorted, gl.DYNAMIC_DRAW);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
    } else gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.faces);
    gl.drawElements(gl.TRIANGLES, this.mesh.triangles.length, gl.UNSIGNED_SHORT, 0);
    if (material === 4) { gl.depthMask(true); gl.disable(gl.BLEND); }
    if (edges && material !== 4) {
      gl.uniform1f(uniform('uEdge'), 1);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.edges);
      gl.drawElements(gl.LINES, this.mesh.boundary.length, gl.UNSIGNED_SHORT, 0);
    }
  }
}
