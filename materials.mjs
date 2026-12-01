// Repaint the original projected PSX polygons in their native ordering-table order.
// Geometry and draw order come from the running game. Only the presentation is redrawn.
const vertex = `#version 300 es
in vec2 xy; in vec2 uv; in vec3 light; in vec2 textureIds; in vec2 effectUV;
out vec2 coord; out vec2 contactUV; out float lightPosition; out vec3 shade; flat out int page; flat out int palette;
void main() {
  gl_Position=vec4(xy.x/256.-1.,1.-xy.y/240.,0.,1.);
  contactUV=effectUV; lightPosition=xy.x/512.; coord=uv; shade=light/128.; page=int(textureIds.x); palette=int(textureIds.y);
}`;
const fragment = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D;
uniform sampler2D art; uniform sampler2D yard; uniform vec2 camera; uniform usampler2D slots; uniform usampler2D video;
in vec2 coord; in vec2 contactUV; in float lightPosition; in vec3 shade; flat in int page; flat in int palette; out vec4 result;
void main() {
  result=vec4(0.);
  if(page==-2){
    vec2 panorama=vec2(.5+(coord.x-.5)*.77+camera.x, .15+coord.y*1.25+camera.y);
    result=vec4(texture(yard,clamp(panorama,0.,1.)).rgb,1.);return;
  }
  if((page&1024)!=0 && page>=0 && (palette==0x785a || palette==0x7958 || palette==0x7a9a)){
    vec2 q=contactUV*2.-1.;
    float radius=length(q), angle=atan(q.y,q.x);
    if(palette==0x785a){
      float arc=exp(-22.*abs(radius-.52))*(.53+.47*cos(angle+.8));
      float glint=exp(-12.*length(q-vec2(-.44,-.23)));
      result=vec4(mix(vec3(.37,.71,.92),vec3(.91,.98,1.),glint),clamp(arc+glint,0.,1.));
    }else{
      float spokes=pow(max(0.,cos(7.*angle+sin(3.*angle)*.8)),15.);
      float spark=exp(-5.*radius)+spokes*exp(-2.7*radius);
      result=vec4(mix(vec3(1.,.51,.14),vec3(1.,.94,.73),exp(-3.4*radius)),clamp(2.2*spark*(1.-smoothstep(.72,1.,radius)),0.,1.));
    }
    return;
  }
  if(page<0){
    result=vec4(shade*.5, max(max(shade.r,shade.g),shade.b)<.12 ? .52 : 1.);return;
  }
  ivec2 uv=ivec2(clamp(floor(coord),vec2(0.),vec2(255.)));
  int depth=(page>>7)&3; int tp=page&31;
  int y=((tp>>4)*256+uv.y)&511; int x=(tp&15)*64;
  int shift=depth==0?2:depth==1?1:0;
  int w=int(texelFetch(video,ivec2((x+(uv.x>>shift))&1023,y),0).r);
  int index=depth==0?(w>>((uv.x&3)*4))&15:depth==1?(w>>((uv.x&1)*8))&255:0;
  int material=depth<2?int(texelFetch(video,ivec2((((palette&63)*16)+index)&1023,(palette>>6)&511),0).r):w;
  if(material==0)discard;
  int tile=tp>=8&&tp<=13?tp-8:tp==28?7:-1;
  vec3 nativeColor=vec3(material&31,(material>>5)&31,(material>>10)&31)/31.;
  float opacity=(page&1024)!=0 ? clamp(max(max(nativeColor.r,nativeColor.g),nativeColor.b),.08,.92) : 1.;
  result=vec4(nativeColor*shade,opacity);
  if(tile<0||depth!=0)return;
  ivec2 origin=ivec2(tile%3,tile/3)*256;
  bool platform=tp==28 && ((palette&63)==16 || (palette&63)==17);
  bool sleeve=tp==9 && palette==0x7b00 && uv.x>=32 && uv.x<64 && uv.y<64;
  bool wrap=tp==12 && palette==0x7a84 && uv.x<64 && uv.y>=64 && uv.y<128;
  if(!platform && !sleeve && !wrap && int(texelFetch(slots,origin+uv,0).r)!=palette)return;
  vec3 color=texture(art,(vec2(origin)+clamp(coord,vec2(.5),vec2(255.5)))/768.).rgb*shade;
  float value=dot(color,vec3(.25,.55,.2));
  if(sleeve)color=vec3(.58,.17,.085)*(.52+value*1.4);
  if(wrap){
    float fold=smoothstep(.03,.18,fract((coord.y+coord.x*.29)/9.));
    color=vec3(.86,.80,.69)*(.49+value*.58)*(.75+.25*fold);
  }
  // A copper work lamp on the right, blue-hour fill from the mountain side.
  float lamp=smoothstep(.15,.95,lightPosition);
  color*=mix(vec3(.84,.93,1.07),vec3(1.14,1.01,.86),lamp);
  result=vec4(clamp(color,0.,1.),1.);
}`;
function shaderProgram(gl) {
  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  return program;
}
export function locateOrderingTables(heap) {
  const words = new Uint32Array(heap.buffer, 0, Math.floor(heap.length / 4)),
    found = [];
  // Fixed executable instructions from the verified European SLES image.
  for (let i = words.indexOf(0x00052823); i >= 0; i = words.indexOf(0x00052823, i + 1)) {
    const base = i - 0x132000 / 4;
    if (
      base >= 0 &&
      base + 0x80000 <= words.length &&
      words[i + 1] === 0x8622005c &&
      words[i + 3] === 0x00551021 &&
      (words[base + 0x1e618c / 4] & 0xffffff) < 0x200000
    )
      found.push(base * 4);
  }
  return found;
}
function meshFingerprint(words, base, ot) {
  let address = ot + 0x207c,
    hash = 0,
    seen = 0;
  for (let i = 0; i < 5500 && address < 0x1ffff8 && seen < 24; i++) {
    const j = (base + address) >>> 2,
      tag = words[j];
    if (tag >>> 24 >= 7) {
      hash = (Math.imul(hash ^ words[j + 2], 31) + words[j + 4]) | 0;
      seen++;
    }
    address = tag & 0xffffff;
  }
  return hash;
}
// The Emscripten heap also contains checkpoint copies. Accept the live RAM
// only once its native double-buffered ordering table advances.
export function trackScene() {
  let ram, probe;
  return (heap, scratch) => {
    const words = new Uint32Array(heap.buffer, 0, Math.floor(heap.length / 4));
    const ot = words[(scratch + 8) >>> 2] & 0x1fffff;
    if (ot !== 0x1e4110 && ot !== 0x1e6260) return null;
    if (ram === undefined) {
      if (!probe) {
        probe = locateOrderingTables(heap).map((base) => [
          base,
          meshFingerprint(words, base, 0x1e4110),
        ]);
        return;
      }
      const live = probe.find(([base, hash]) => meshFingerprint(words, base, 0x1e4110) !== hash);
      // Compare the same double-buffered table before accepting a live RAM candidate.
      if (!live) return null;
      ram = live[0];
    }
    return { words, ram, ot };
  };
}

// Read the native translucent contact polygons. These palettes are selected
// by the game itself for a landed strike or a blocked strike during the fight.
export function contactEffects({ words, ram, ot }, meters) {
  let effects = 0;
  meters.fill(0);
  let address = ot + 0x207c;
  for (let hops = 0; address < 0x1ffff8 && hops < 6000; hops++) {
    const p = (ram + address) >>> 2,
      tag = words[p];
    address = tag & 0xffffff;
    if (tag >>> 24 < 5) continue;
    const op = words[p + 1] >>> 24;
    // The game's beast fill runs from x=37 or x=475 over a 90-pixel track.
    if ((op === 0x2d || op === 0x39) && words[p + 2] >> 16 === 425) {
      const from = words[p + 2] & 65535,
        to = words[p + 4] & 65535;
      if (from === 37 || from === 475) {
        const side = Number(from === 475);
        meters[side] = Math.min(1, Math.abs(to - from) / 90);
        meters[side + 2] = Number(op === 0x39);
      }
    }
    if (op < 32 || op >= 64 || (op & 6) !== 6) continue;
    const palette = words[p + 3] >>> 16;
    if (palette === 0x785a) effects |= 1;
    if (palette === 0x7958 || palette === 0x7a9a) effects |= 2;
  }
  return effects;
}

export async function materialLayer(canvas, videoBytes) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: false,
    antialias: false,
    depth: false,
  });
  if (!gl) return null; // The baked native textures also run on devices without a second GL context.
  const [bitmap, slotBytes, yard] = await Promise.all([
    fetch('/art/materials.webp')
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b)),
    fetch('/art/palettes').then((r) => r.arrayBuffer()),
    fetch('/art/freight-yard.webp')
      .then((r) => r.blob())
      .then((blob) => createImageBitmap(blob)),
  ]);
  const program = shaderProgram(gl);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  function texture(name, unit, width, height, data) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    if (width)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R16UI,
        width,
        height,
        0,
        gl.RED_INTEGER,
        gl.UNSIGNED_SHORT,
        new Uint16Array(data),
      );
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, data);
    for (const param of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, param, width ? gl.NEAREST : gl.LINEAR);
    for (const param of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, param, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
  }
  texture('art', 0, 0, 0, bitmap);
  bitmap.close();
  texture('yard', 3, 0, 0, yard);
  yard.close();
  const camera = gl.getUniformLocation(program, 'camera');
  texture('slots', 1, 768, 768, slotBytes);
  texture('video', 2, 1024, 512, videoBytes);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  const stride = 11;
  let offset = 0;
  for (const [name, count] of [
    ['xy', 2],
    ['uv', 2],
    ['light', 3],
    ['textureIds', 2],
    ['effectUV', 2],
  ]) {
    const a = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, count, gl.FLOAT, false, stride * 4, offset * 4);
    offset += count;
  }
  const vertices = new Float32Array(16000 * stride);
  let used = 0;
  const tri = [0, 1, 2, 1, 2, 3];
  function draw({ words, ram, ot }, aspect, scratch) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const width = Math.min(rect.width, rect.height * aspect),
      height = width / aspect;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(width * dpr)),
      h = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = width + 'px';
      canvas.style.height = height + 'px';
    }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const pose = new DataView(words.buffer, scratch);
    gl.uniform2f(
      camera,
      (pose.getInt16(0x4c, true) / 4096) * 0.1 +
        Math.max(-0.025, Math.min(0.025, pose.getInt32(0x3c, true) / 28000)),
      Math.max(-0.09, Math.min(0.09, (pose.getInt32(0x60, true) - 267) / 3000)),
    );
    // An oversized triangle under the native mesh replaces the entire distant sky.
    vertices.set([
      -1, -1, 0, 0, 128, 128, 128, -2, 0, 0, 0, 1025, -1, 2, 0, 128, 128, 128, -2, 0, 0, 0, -1, 961,
      0, 2, 128, 128, 128, -2, 0, 0, 0,
    ]);
    used = 3 * stride;
    let address = ot + 0x207c;
    for (let hops = 0; address < 0x1ffff8 && hops < 6000; hops++) {
      const p = (ram + address) >>> 2,
        tag = words[p],
        n = tag >>> 24;
      address = tag & 0xffffff;
      if (!n) continue;
      const op = words[p + 1] >>> 24;
      if (op < 32 || op >= 64) continue;
      const textured = !!(op & 4),
        gouraud = !!(op & 16),
        quad = !!(op & 8);
      const step = 1 + Number(textured) + Number(gouraud),
        count = quad ? 6 : 3;
      if (used + count * stride > vertices.length) break;
      const page = textured ? words[p + 3 + step] >>> 16 : -1,
        clut = textured ? words[p + 3] >>> 16 : 0;
      // Hide the source forest and source instruments. The stage deck, rail and
      // fighters continue to use their own native projected geometry.
      if ((page & 31) === 28 && (clut & 63) === 20) continue;
      const y = words[p + 2] >> 16;
      if (
        op === 0x2d &&
        ((y >= 20 && y < 101) || (y >= 415 && y < 446)) &&
        [14, 15].includes(page & 31)
      )
        continue;
      if ((op === 0x29 || op === 0x39) && ((y >= 45 && y <= 75) || (y >= 420 && y < 444))) continue;
      if (op === 0x28 && y === 56 && words[p + 4] >> 16 === 69) continue;
      if (op === 0x2d && clut === 0x7b9e) continue;
      for (let k = 0; k < count; k++) {
        const v = tri[k],
          pos = p + 2 + v * step,
          xy = words[pos],
          uv = textured ? words[pos + 1] : 0;
        const color = op & 1 ? 0x808080 : words[gouraud ? pos - 1 : p + 1];
        vertices[used++] = (xy << 16) >> 16;
        vertices[used++] = xy >> 16;
        vertices[used++] = (uv & 255) + 0.5;
        vertices[used++] = ((uv >>> 8) & 255) + 0.5;
        vertices[used++] = color & 255;
        vertices[used++] = (color >>> 8) & 255;
        vertices[used++] = (color >>> 16) & 255;
        vertices[used++] = textured ? (page & 511) | (op & 2 ? 1024 : 0) : -1;
        vertices[used++] = clut;
        vertices[used++] = v & 1;
        vertices[used++] = v >> 1;
      }
    }
    gl.bufferData(gl.ARRAY_BUFFER, vertices.subarray(0, used), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, used / stride);
    return used > 0 && !gl.isContextLost();
  }
  return { draw };
}
