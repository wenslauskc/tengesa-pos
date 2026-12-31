// Manager approval: when a cashier tries something they are not allowed to do (a discount, a refund…),
// a manager or the owner types their PIN on the spot. The approval is written on the sale.
import { S, can, roleCan, ROLES, PERM_LABEL } from './state.js';
import { $, $$, esc, toast, modal } from './util.js';
import { hashPin } from './settings.js';

let fails = 0, blockedUntil = 0;

// perms: one permission or a list. Resolves to the person who allowed it (the current user when they
// may do it themselves), or null if cancelled.
export function approve(perms, what) {
  const list = [].concat(perms);
  if (list.every((p) => can(p))) return Promise.resolve(S.user);
  const approvers = S.users.filter((u) => u.active !== false && u.id !== S.user?.id && list.every((p) => roleCan(u.role, p)));
  const label = what || list.map((p) => PERM_LABEL[p] || p).join(', ');
  if (!approvers.length) {
    toast(`You are not allowed to: ${label}. Ask the owner.`, 'err');
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let done = false, sel = approvers[0];
    const m = modal(`<div class="modal-head"><h3><i data-i="lock-keyhole"></i>Manager approval</h3><button class="btn ghost" data-close><i data-i="x"></i></button></div>
      <div class="modal-body">
        <p class="approve-what"><b>${esc(label)}</b> needs approval.</p>
        <div class="approver-list">${approvers.map((u) => `<button class="approver ${sel === u ? 'on' : ''}" data-u="${u.id}"><span class="avatar">${esc(u.name[0] || '?')}</span><span><b>${esc(u.name)}</b><small>${ROLES[u.role]}</small></span></button>`).join('')}</div>
        <form id="ap-form" class="form"><label>PIN<input class="input big pin-input" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" autofocus></label></form>
      </div>
      <div class="modal-foot"><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Approve</button></div>`,
    { onClose: () => { if (!done) resolve(null); } });
    const pinEl = $('[name=pin]', m.el);
    $$('[data-u]', m.el).forEach((b) => b.onclick = () => {
      sel = approvers.find((u) => u.id === b.dataset.u);
      $$('[data-u]', m.el).forEach((x) => x.classList.toggle('on', x === b));
      pinEl.focus();
    });
    const go = async (e) => {
      e && e.preventDefault();
      if (Date.now() < blockedUntil) return toast(`Too many wrong PINs. Wait ${Math.ceil((blockedUntil - Date.now()) / 1000)}s`, 'err');
      if (!sel) return toast('Tap the name of the person approving', 'err');
      if ((await hashPin(pinEl.value, sel.salt)) !== sel.pinHash) {
        if (++fails >= 5) { blockedUntil = Date.now() + 30000; fails = 0; }
        pinEl.value = '';
        pinEl.classList.add('shake');
        setTimeout(() => pinEl.classList.remove('shake'), 400);
        return toast('Wrong PIN', 'err');
      }
      fails = 0;
      done = true;
      m.close();
      toast(`Approved by ${sel.name}`);
      resolve(sel);
    };
    // keyboard: arrows choose who approves, Enter approves
    pinEl.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const i = (approvers.indexOf(sel) + (e.key === 'ArrowDown' ? 1 : approvers.length - 1)) % approvers.length;
      sel = approvers[i];
      $$('[data-u]', m.el).forEach((x) => x.classList.toggle('on', x.dataset.u === sel.id));
    });
    $('#ap-form', m.el).onsubmit = go;
    $('[data-ok]', m.el).onclick = go;
  });
}

// Remember who approved what on the sale being rung up.
export function noteApproval(cart, by, action) {
  if (!by || by.id === S.user?.id) return;
  (cart.approvals || (cart.approvals = [])).push({ action, by: by.name, byId: by.id, ts: Date.now() });
}
