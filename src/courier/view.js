// courier/view — what the courier mode draws: the courier minifig, the drop beacon, the grapple rope and the aim
// marker. Every world object uses the shared Blox plastic; only the beacon's light column and the aim marker
// (screen aids, not objects) are unlit.
import * as THREE from 'three';

const LEG_Y = 0.61, SHOULDER_Y = 1.13;

function setupMat(ctx, m) {
  const env = ctx.modules.get('environment');
  if (env?.status === 'ok') { try { env.api?.setupMaterial?.(m); } catch (_) { /* the scene sweep covers it */ } }
  return m;
}

/** A Blox minifig courier: orange vest, grey legs, red helmet, a parcel on the back. Root at the feet, facing +z. */
export function createCourierFigure(ctx) {
  const M = (name, opts) => setupMat(ctx, ctx.materials.plastic(name, opts));
  const vest = M('brightOrange'), legsM = M('darkStoneGrey'), skin = M('brightYellow'), helmetM = M('brightRed');
  const black = M('black'), parcelM = M('tan'), tapeM = M('reddishBrown'), hipM = M('black');
  const root = new THREE.Group();
  root.name = 'courier:figure';
  const add = (parent, geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // Legs swing about the hip axis.
  const legGeo = new THREE.BoxGeometry(0.2, 0.5, 0.25).translate(0, -0.25, 0);
  const footGeo = new THREE.BoxGeometry(0.2, 0.11, 0.33).translate(0, -0.555, 0.035);
  const legs = [1, -1].map((side) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.106, LEG_Y, 0);
    add(pivot, legGeo, legsM, 0, 0, 0);
    add(pivot, footGeo, legsM, 0, 0, 0);
    root.add(pivot);
    return pivot;
  });

  // Body: hips, tapered torso, arms, head, helmet, parcel. Leans as one about the hips.
  const body = new THREE.Group();
  body.position.y = LEG_Y;
  root.add(body);
  add(body, new THREE.BoxGeometry(0.42, 0.1, 0.25), hipM, 0, 0.05, 0);
  const torsoGeo = new THREE.BoxGeometry(0.48, 0.5, 0.24);
  const pos = torsoGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0) pos.setX(i, pos.getX(i) * 0.74);
  torsoGeo.computeVertexNormals();
  add(body, torsoGeo, vest, 0, 0.35, 0);
  add(body, new THREE.BoxGeometry(0.36, 0.06, 0.245), M('brightYellow'), 0, 0.29, 0.002); // reflective band
  add(body, new THREE.CylinderGeometry(0.075, 0.075, 0.06, 12), skin, 0, 0.63, 0);
  const head = new THREE.Group();
  head.position.y = 0.66;
  body.add(head);
  add(head, new THREE.CylinderGeometry(0.15, 0.15, 0.27, 20), skin, 0, 0.135, 0);
  const eyeGeo = new THREE.SphereGeometry(0.022, 8, 6);
  add(head, eyeGeo, black, 0.055, 0.17, 0.142);
  add(head, eyeGeo, black, -0.055, 0.17, 0.142);
  add(head, new THREE.BoxGeometry(0.1, 0.018, 0.02), black, 0, 0.095, 0.145);
  const helmet = add(head, new THREE.SphereGeometry(0.175, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), helmetM, 0, 0.2, 0);
  helmet.scale.set(1, 0.9, 1.05);
  add(head, new THREE.BoxGeometry(0.22, 0.03, 0.09), helmetM, 0, 0.205, 0.18); // visor peak
  const parcel = add(body, new THREE.BoxGeometry(0.4, 0.36, 0.24), parcelM, 0, 0.42, -0.25);
  add(parcel, new THREE.BoxGeometry(0.06, 0.37, 0.245), tapeM, 0, 0, 0);

  const armGeo = new THREE.BoxGeometry(0.12, 0.38, 0.15).translate(0, -0.19, 0);
  const handGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.09, 10).translate(0, -0.43, 0.02);
  const arms = [1, -1].map((side) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.235, SHOULDER_Y - LEG_Y, 0);
    pivot.rotation.z = side * 0.12;
    add(pivot, armGeo, vest, 0, 0, 0);
    add(pivot, handGeo, skin, 0, 0, 0);
    body.add(pivot);
    return pivot;
  });

  return { root, body, head, legs, arms, phase: 0, squash: 0, lean: 0, tilt: 0 };
}

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);

/** Pose the figure from the courier's state. `p` is the sim player, `pos` the interpolated feet position. */
export function poseCourier(fig, p, pos, dt, events = p.events) {
  const speed = Math.hypot(p.vx, p.vz);
  fig.root.position.copy(pos);
  fig.root.rotation.y = p.facing;
  fig.squash = Math.max(0, fig.squash - dt * 4);
  if (events.includes('land')) fig.squash = Math.min(1, p.landSpeed / 22);

  let legA = 0, armA = 0, lean = 0, tilt = 0, armUp = 0;
  if (p.mantle) {
    legA = 0.9; armA = -2.4; lean = 0.35; armUp = 1;
  } else if (p.wallClimb) {
    // running up the wall: quick alternating strides, arms reaching up, body upright against the wall
    fig.phase += dt * 16;
    legA = Math.sin(fig.phase) * 1.1; armA = -2.2 + Math.sin(fig.phase) * 0.6; lean = -0.15;
  } else if (p.wallRun) {
    fig.phase += dt * 14;
    legA = Math.sin(fig.phase) * 0.9; armA = -legA * 0.8; lean = 0.25;
    // lean away from the wall: the wall normal in the figure's frame
    const side = Math.sin(p.facing) * p.wallNz - Math.cos(p.facing) * p.wallNx;
    tilt = -side * 0.35;
  } else if (p.grounded) {
    if (speed > 0.3) {
      fig.phase += dt * speed * 1.35;
      const amp = Math.min(1, speed / 9) * 0.85;
      legA = Math.sin(fig.phase) * amp; armA = -legA * 0.9; lean = Math.min(0.28, speed * 0.025);
    } else {
      fig.phase = 0;
    }
  } else {
    // air: legs tucked a little, arms up for balance
    legA = p.vy > 0 ? 0.55 : 0.25; armA = -0.9; lean = 0.12;
  }
  if (p.grapple) armUp = 1;

  const k = 1 - Math.exp(-dt * 16);
  fig.lean += (lean - fig.lean) * k;
  fig.tilt += (tilt - fig.tilt) * k;
  fig.legs[0].rotation.x = legA; fig.legs[1].rotation.x = p.grounded || p.wallRun || p.wallClimb ? -legA : legA * 0.4;
  fig.arms[0].rotation.x = armUp ? -2.9 : armA;
  fig.arms[1].rotation.x = armUp && p.mantle ? -2.6 : p.wallClimb ? -2.2 - Math.sin(fig.phase) * 0.6 : -armA;
  fig.body.rotation.x = fig.lean;
  fig.root.rotation.z = fig.tilt;
  const s = fig.squash;
  fig.root.scale.set(1 + s * 0.12, 1 - s * 0.18, 1 + s * 0.12);
}

/** The drop beacon: a light column over the roof, a ring on it and a floating parcel. */
export function createBeacon(ctx, radius) {
  const group = new THREE.Group();
  group.name = 'courier:beacon';
  group.visible = false;
  // The fade must never take pow() of a negative number: at the column's top end the interpolated uv can land a hair
  // above 1, pow() then gives NaN on many GPUs, and the bloom pass smears that one bad pixel into a big dark box.
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(0xf7c948) }, uTime: { value: 0 } },
    vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 uColor; uniform float uTime; varying float vY; void main(){ float t = clamp(1.0 - vY, 0.0, 1.0); float a = t * sqrt(t) * (0.55 + 0.1 * sin(uTime * 3.0 - vY * 30.0)); gl_FragColor = vec4(uColor * a, a); }',
  });
  beamMat.name = 'courier:beam';
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 140, 20, 1, true).translate(0, 70, 0), beamMat);
  beam.renderOrder = 5;
  beam.frustumCulled = false;
  group.add(beam);
  const ringMat = setupMat(ctx, ctx.materials.plastic('brightYellow', { emissive: 'brightYellow', emissiveIntensity: 1.6 }));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.12, 8, 48).rotateX(Math.PI / 2), ringMat);
  ring.position.y = 0.12;
  group.add(ring);
  const parcel = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.7, 0.8), setupMat(ctx, ctx.materials.plastic('tan')));
  parcel.position.y = 2.4;
  parcel.castShadow = true;
  const tape = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.82), setupMat(ctx, ctx.materials.plastic('reddishBrown')));
  parcel.add(tape);
  group.add(parcel);
  return {
    group,
    show(t) { group.visible = !!t; if (t) group.position.set(t.x, t.y, t.z); },
    update(time, late) {
      beamMat.uniforms.uTime.value = time;
      beamMat.uniforms.uColor.value.setHex(late ? 0xe3342f : 0xf7c948);
      parcel.rotation.y = time * 1.6;
      parcel.position.y = 2.4 + Math.sin(time * 2.2) * 0.25;
      const s = 1 + Math.sin(time * 4) * 0.04;
      ring.scale.set(s, 1, s);
    },
  };
}

/** The grapple rope and the aim marker. */
export function createGrappleFx(ctx) {
  const group = new THREE.Group();
  group.name = 'courier:grapple';
  const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 6).translate(0, 0.5, 0), setupMat(ctx, ctx.materials.plastic('black')));
  rope.visible = false;
  rope.castShadow = true;
  rope.frustumCulled = false;
  const hook = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), setupMat(ctx, ctx.materials.plastic('darkStoneGrey')));
  hook.visible = false;
  const markMat = new THREE.MeshBasicMaterial({ color: 0x5bb55a, transparent: true, opacity: 0.9, depthTest: false });
  markMat.name = 'courier:aim';
  const marker = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.46, 24), markMat);
  marker.renderOrder = 10;
  marker.visible = false;
  group.add(rope, hook, marker);
  return {
    group,
    setRope(from, to) {
      if (!to) { rope.visible = false; hook.visible = false; return; }
      _v.subVectors(to, from);
      const len = _v.length();
      if (!(len > 1e-4)) { rope.visible = false; hook.visible = false; return; } // a zero-length rope would get a NaN turn
      rope.visible = hook.visible = true;
      rope.position.copy(from);
      rope.scale.set(1, len, 1);
      rope.quaternion.copy(_q.setFromUnitVectors(_up, _v.normalize()));
      hook.position.copy(to);
    },
    setMarker(hit, camera) {
      if (!hit) { marker.visible = false; return; }
      marker.visible = true;
      marker.position.set(hit.x + hit.nx * 0.05, hit.y + hit.ny * 0.05, hit.z + hit.nz * 0.05);
      marker.quaternion.copy(camera.quaternion);
      const d = camera.position.distanceTo(marker.position);
      marker.scale.setScalar(Math.max(1, d / 14));
    },
  };
}
