/* SABA LAND — touch controls.
 * On a phone the game had no way to walk: the only on-screen control was the door button.
 * This adds a left stick plus action buttons for on-foot play and pedals for driving.
 * The stick drives the same key handlers the keyboard uses (w/a/s/d), so nothing in the
 * movement code has to change; the pedals call the existing window.__drive(gas, brake).
 */
const IS_TOUCH = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);

export function initTouch() {
  if (!IS_TOUCH) return null;
  const st = document.createElement('style');
  st.textContent = `
  #tStick{position:fixed;left:18px;bottom:26px;width:132px;height:132px;border-radius:50%;
    background:rgba(12,14,18,.34);border:2px solid rgba(255,255,255,.28);z-index:70;touch-action:none;display:none}
  #tStick.on{display:block}
  #tKnob{position:absolute;left:50%;top:50%;width:58px;height:58px;margin:-29px 0 0 -29px;border-radius:50%;
    background:rgba(255,255,255,.72);box-shadow:0 2px 8px rgba(0,0,0,.4)}
  #tBtns{position:fixed;right:16px;bottom:30px;display:none;flex-direction:column;gap:12px;z-index:70}
  #tBtns.on{display:flex}
  #tBtns button{width:64px;height:64px;border-radius:50%;border:2px solid rgba(255,255,255,.3);
    background:rgba(12,14,18,.42);color:#fff;font:600 13px/1 system-ui;touch-action:none}
  #tBtns button:active{background:rgba(230,196,120,.55)}
  #tPedals{position:fixed;right:16px;bottom:30px;display:none;flex-direction:column;gap:14px;z-index:70}
  #tPedals.on{display:flex}
  #tPedals button{width:74px;height:74px;border-radius:18px;border:2px solid rgba(255,255,255,.3);
    background:rgba(12,14,18,.45);color:#fff;font:700 14px/1 system-ui;touch-action:none}
  #tPedals button:active{background:rgba(230,196,120,.6)}`;
  document.head.appendChild(st);

  const stick = document.createElement('div'); stick.id = 'tStick';
  const knob = document.createElement('div'); knob.id = 'tKnob';
  stick.appendChild(knob); document.body.appendChild(stick);

  const btns = document.createElement('div'); btns.id = 'tBtns';
  const bJump = document.createElement('button'); bJump.textContent = 'قفز';
  const bRun = document.createElement('button'); bRun.textContent = 'جري';
  const bAct = document.createElement('button'); bAct.textContent = 'تفاعل';
  btns.append(bAct, bRun, bJump); document.body.appendChild(btns);

  const ped = document.createElement('div'); ped.id = 'tPedals';
  const pGas = document.createElement('button'); pGas.textContent = 'بنزين';
  const pBrake = document.createElement('button'); pBrake.textContent = 'فرامل';
  const pExit = document.createElement('button'); pExit.textContent = 'خروج';
  ped.append(pGas, pBrake, pExit); document.body.appendChild(ped);

  const keys = { w: false, a: false, s: false, d: false };
  const fire = (k, down) => {
    if (keys[k] === down) return;
    keys[k] = down;
    const code = { w: 'KeyW', a: 'KeyA', s: 'KeyS', d: 'KeyD' }[k];
    window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: k, bubbles: true }));
  };
  const hold = (el, on, off) => {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); on(); });
    el.addEventListener('pointerup', (e) => { e.preventDefault(); off(); });
    el.addEventListener('pointercancel', () => off());
    el.addEventListener('pointerleave', () => off());
  };

  let stickId = null, cx = 0, cy = 0;
  const R = 52;
  const move = (e) => {
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const len = Math.hypot(dx, dy) || 1;
    const cl = Math.min(len, R);
    dx = dx / len * cl; dy = dy / len * cl;
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    const nx = dx / R, ny = dy / R;
    fire('d', nx > 0.35); fire('a', nx < -0.35);
    fire('s', ny > 0.4); fire('w', ny < -0.4);
    window.__touchMove = [+nx.toFixed(2), +ny.toFixed(2)];
  };
  const reset = () => {
    knob.style.transform = 'translate(0,0)';
    for (const k of Object.keys(keys)) fire(k, false);
    window.__touchMove = [0, 0];
    stickId = null;
  };
  stick.addEventListener('pointerdown', (e) => {
    e.preventDefault(); stickId = e.pointerId;
    const r = stick.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2;
    stick.setPointerCapture(e.pointerId); move(e);
  });
  stick.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) move(e); });
  stick.addEventListener('pointerup', (e) => { if (e.pointerId === stickId) reset(); });
  stick.addEventListener('pointercancel', reset);

  hold(bJump, () => fire('w', true), () => fire('w', false));
  hold(bRun, () => { fire('w', true); window.__touchRun = true; }, () => { window.__touchRun = false; });
  hold(bAct, () => {
    const d = document.getElementById('btnDoor');
    if (d && d.offsetParent !== null) d.click();
    else window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', bubbles: true }));
  }, () => {});
  hold(pGas, () => window.__drive && window.__drive(true, false), () => window.__drive && window.__drive(false, false));
  hold(pBrake, () => window.__drive && window.__drive(false, true), () => window.__drive && window.__drive(false, false));
  hold(pExit, () => { const b = document.getElementById('btnExitCar') || document.getElementById('btnDoor'); if (b) b.click(); }, () => {});

  // the stick and the on-foot buttons only belong to walking; the pedals only to driving
  const sync = () => {
    const car = document.body.classList.contains('mode-car');
    stick.classList.toggle('on', !car);
    btns.classList.toggle('on', !car);
    ped.classList.toggle('on', car);
  };
  sync();
  setInterval(sync, 400);
  window.__touchUI = { stick: true, buttons: ['jump', 'run', 'interact'], pedals: ['gas', 'brake', 'exit'] };
  return window.__touchUI;
}
