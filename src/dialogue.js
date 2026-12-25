/* SABA LAND — NPC dialogue in Modern Standard Arabic.
 *
 * Contract: no line is hard-coded here; every line comes from assets/dialogue.json, one bundle per
 * job. Walking close to a figure (3 m) stops it, turns it to the player and shows one line in a
 * plain text box; walking away hides the box and the figure goes back to work. Each figure draws
 * lines in shuffled order and never repeats one before its bundle is used up.
 */
const NEAR = 3.0;          // metres — closer than this and the figure talks
const FAR = 4.6;           // metres — further than this and the conversation ends
const SHOW_MS = 5200;      // how long one line stays on screen

let data = null;
let box = null, boxName = null, boxText = null;
let active = null;         // the ped currently talking
const queues = new Map();  // ped -> shuffled line queue

export function initDialogue() {
  fetch('assets/dialogue.json').then((r) => r.json()).then((j) => { data = j; }).catch((e) => { window.__dialogueErr = String(e); });
  const st = document.createElement('style');
  st.textContent = `
  #npcTalk{position:fixed;left:50%;bottom:11%;transform:translateX(-50%);max-width:min(760px,86vw);
    padding:14px 22px;border-radius:14px;background:rgba(12,14,18,.72);border:1px solid rgba(226,196,120,.45);
    color:#fff;font-family:"Noto Naskh Arabic","Segoe UI",Tahoma,sans-serif;font-size:21px;line-height:1.6;
    text-align:center;display:none;pointer-events:none;z-index:60;text-shadow:0 1px 2px rgba(0,0,0,.8)}
  #npcTalk.on{display:block}
  #npcTalk b{display:block;font-size:14px;color:#e6c478;font-weight:600;margin-bottom:4px;letter-spacing:.5px}`;
  document.head.appendChild(st);
  box = document.createElement('div');
  box.id = 'npcTalk';
  boxName = document.createElement('b');
  boxText = document.createElement('span');
  box.appendChild(boxName);
  box.appendChild(boxText);
  document.body.appendChild(box);
  window.__npcBox = box;
}

function nextLine(ped, role) {
  let q = queues.get(ped);
  if (!q || !q.length) {
    q = role.lines.map((_, i) => i);
    for (let i = q.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = q[i]; q[i] = q[j]; q[j] = t; }
    queues.set(ped, q);
  }
  return role.lines[q.shift()];
}

/* called once per frame from the main loop */
export function dialogueTick(dt, now) {
  if (!data) return;
  const player = window.__walker;
  const peds = window.__pedArr || [];
  if (!player || !peds.length) return;
  const px = player.position.x, pz = player.position.z;
  let best = null, bd = NEAR;
  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (!ped || !ped.obj || !ped.obj.parent) continue;
    const d = Math.hypot(ped.obj.position.x - px, ped.obj.position.z - pz);
    if (d < bd) { bd = d; best = ped; }
  }
  // drop a conversation that walked out of range
  if (active) {
    const d = active.obj ? Math.hypot(active.obj.position.x - px, active.obj.position.z - pz) : 99;
    if (!active.obj || !active.obj.parent || d > FAR) {
      if (active.obj && active.obj.userData) active.obj.userData.talking = false;
      if (active._speed != null) active.speed = active._speed;
      active = null;
      box.classList.remove('on');
    }
  }
  if (!best) return;
  if (!best.role) {
    const keys = Object.keys(data.roles).filter((k) => k !== 'guard');
    best.role = keys[(peds.indexOf(best)) % keys.length];
  }
  const role = data.roles[best.role];
  if (!role) return;
  // stop the figure and turn it to the player
  if (best._speed == null) best._speed = best.speed;
  best.speed = 0;
  if (best.obj.userData) best.obj.userData.talking = true;
  const want = Math.atan2(px - best.obj.position.x, pz - best.obj.position.z);
  let diff = want - best.obj.rotation.y;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  best.obj.rotation.y += diff * Math.min(1, dt * 5);
  if (active !== best) {
    active = best;
    active._lineUntil = 0;
  }
  if (now >= (active._lineUntil || 0)) {
    boxName.textContent = role.name;
    boxText.textContent = nextLine(best, role);
    box.classList.add('on');
    active._lineUntil = now + SHOW_MS;
    window.__npcLastLine = boxText.textContent;
  }
}
