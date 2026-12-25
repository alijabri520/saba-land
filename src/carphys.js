/* SABA LAND - vehicle physics (arcade-slip model with real lateral velocity, RWD, handbrake)
   Pure math, no THREE. Units: metres, seconds, radians.

   Body frame: +vLong forward, +vLat to the car's right, +yaw turns left (THREE +Y rotation).
   The caller maps game steer (+1 = right) to -steer here.

   The model keeps a real lateral velocity and slip angle so drifting, donuts and skid marks are
   physical, while the tyre response is a damped grip term instead of a full slip-angle curve:
   stable at 60 fps on a weak phone, tunable, and it does not explode at low speed.
*/

export const DEFAULT_PARAMS = {
  mass: 1250,
  wheelbase: 2.60,
  maxSpeed: 52,          // m/s (~187 km/h)
  engine: 7600,          // N at the wheels
  brakeForce: 11000,     // N
  handBrakeForce: 3200,  // N
  drag: 0.45,            // N per (m/s)^2
  roll: 11,              // N per m/s
  steerMax: 0.60,        // rad at full lock, low speed
  steerFalloff: 0.60,    // lock lost at top speed
  steerRate: 6.5,        // rad/s of steering wheel travel
  gripNormal: 8.4,       // lateral velocity damping (1/s)
  gripHand: 1.25,        // with the handbrake pulled
  gripRecover: 0.30,     // how fast grip returns after release (fraction per frame at 60fps)
  yawFollow: 6.2,        // how fast yaw rate reaches the target (1/s)
  yawFollowHand: 3.4,
  oversteer: 1.55,       // extra yaw authority with the handbrake
  yawCap: 3.9,           // rad/s
  maxSlip: 0.95,         // rad, absolute cap on the slide angle
  tyreWearRate: 0.012,   // heat per second of hard drift
  tyreCoolRate: 0.35,
};

export function makeState(x = 0, z = 0, yaw = 0) {
  return {
    x, z, yaw, vLong: 0, vLat: 0, yawRate: 0, steer: 0,
    grip: 1, slip: 0, drift: 0, tyreHeat: 0, tyreDamage: 0, wheelSpin: 0,
  };
}

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/* input: { gas, brake, hand, steer (-1..1, +1 = left), reverse } */
export function stepCar(s, input, dt, P = DEFAULT_PARAMS) {
  if (dt <= 0) return s;
  dt = Math.min(dt, 1 / 30);

  const spd = Math.abs(s.vLong);

  // ---- steering ----
  const lock = P.steerMax * (1 - P.steerFalloff * clamp(spd / P.maxSpeed, 0, 1));
  const want = clamp(input.steer || 0, -1, 1) * lock;
  s.steer += clamp(want - s.steer, -P.steerRate * dt, P.steerRate * dt);

  // ---- grip state (handbrake pulls it down, release lets it come back) ----
  if (input.hand) s.grip = Math.max(P.gripHand / P.gripNormal, s.grip - dt * 9);
  else s.grip = Math.min(1, s.grip + dt * 1.5);

  // ---- longitudinal ----
  let F = 0;
  if (input.gas) F += P.engine * (1 - clamp(Math.max(0, s.vLong) / P.maxSpeed, 0, 1) * 0.90);
  if (input.reverse) F -= P.engine * 0.45;
  if (input.brake) {
    if (s.vLong > 0.4) F -= P.brakeForce;
    else F -= P.engine * 0.35;
  }
  if (input.hand) F -= Math.sign(s.vLong) * P.handBrakeForce;
  F -= Math.sign(s.vLong) * P.drag * s.vLong * s.vLong;
  F -= s.vLong * P.roll;
  s.vLong += (F / P.mass) * dt;

  // ---- yaw: bicycle-model target, more authority while sliding ----
  const slide = 1 - s.grip;                                   // 0..1
  const over = 1 + (P.oversteer - 1) * slide;
  const yawTarget = clamp((s.vLong * Math.tan(s.steer) / P.wheelbase) * over, -P.yawCap, P.yawCap);
  const follow = input.hand ? P.yawFollowHand : P.yawFollow;
  s.yawRate += (yawTarget - s.yawRate) * Math.min(1, follow * dt);
  if (Math.abs(s.vLong) < 0.6 && !input.gas) s.yawRate *= 0.80;

  // ---- lateral: the body rotating carries velocity sideways, tyres pull it back ----
  s.vLat -= s.yawRate * s.vLong * dt;
  const gripNow = P.gripNormal * (0.35 + 0.65 * s.grip);
  s.vLat -= s.vLat * Math.min(1, gripNow * dt);
  // a sliding tyre cannot hold more than the friction limit
  const slipCap = Math.max(1.5, Math.abs(s.vLong) * Math.tan(P.maxSlip));
  s.vLat = clamp(s.vLat, -slipCap, slipCap);
  s.vLong += s.yawRate * s.vLat * dt * 0.25;

  if (!input.gas && !input.reverse && Math.abs(s.vLong) < 0.3) { s.vLong *= 0.88; }

  // ---- integrate world pose ----
  const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
  const rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
  s.x += (fx * s.vLong + rx * s.vLat) * dt;
  s.z += (fz * s.vLong + rz * s.vLat) * dt;
  s.yaw += s.yawRate * dt;

  // ---- derived: slip angle, drift amount, tyre heat ----
  const speed = Math.hypot(s.vLong, s.vLat);
  s.slip = Math.atan2(s.vLat, Math.abs(s.vLong) + 0.001);
  const target = clamp((Math.abs(s.slip) - 0.14) / 0.50, 0, 1) * clamp(speed / 6, 0, 1);
  s.drift += (target - s.drift) * Math.min(1, dt * 9);
  s.wheelSpin = input.gas ? clamp(s.drift * 1.2 + (Math.abs(s.vLong) < 3 ? 0.5 : 0), 0, 1) : 0;

  if (s.drift > 0.45 && speed > 4) {
    s.tyreHeat = Math.min(1, s.tyreHeat + P.tyreWearRate * s.drift * dt * 6);
    if (s.tyreHeat > 0.92) s.tyreDamage = Math.min(1, s.tyreDamage + 0.02 * dt);
  } else {
    s.tyreHeat = Math.max(0, s.tyreHeat - P.tyreCoolRate * dt * 0.35);
  }

  if (!isFinite(s.x) || !isFinite(s.z) || !isFinite(s.vLong)) {
    const f = makeState();
    s.x = f.x; s.z = f.z; s.yaw = f.yaw; s.vLong = 0; s.vLat = 0; s.yawRate = 0;
  }
  return s;
}

export function speedKmh(s) { return Math.hypot(s.vLong, s.vLat) * 3.6; }
export function slipDeg(s) { return Math.abs(s.slip) * 57.2958; }
