'use strict';
(() => {
  const messages = document.getElementById('messages');
  const menu = document.createElement('div');
  menu.id = 'messageMenu';
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Actions du message');
  document.body.append(menu);
  let opener;
  function show(row, x, y) {
    opener = row;
    menu.replaceChildren();
    for (const action of row.querySelectorAll('.message-actions button')) {
      const item = document.createElement('button');
      item.setAttribute('role', 'menuitem');
      item.textContent = action.getAttribute('aria-label') || action.title || action.textContent;
      item.disabled = action.disabled;
      item.onclick = () => {
        menu.hidePopover();
        if (row.isConnected) { row.focus({preventScroll:true}); action.click(); }
      };
      menu.append(item);
    }
    menu.showPopover();
    menu.style.left = Math.max(0, Math.min(x, innerWidth - menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(0, Math.min(y, innerHeight - menu.offsetHeight)) + 'px';
    menu.querySelector('button:enabled')?.focus();
  }
  messages.addEventListener('contextmenu', event => {
    const row = event.target.closest('.message');
    if (!row || getSelection()?.toString()) return;
    event.preventDefault();
    show(row, event.clientX, event.clientY);
  });
  messages.addEventListener('keydown', event => {
    if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
    const row = event.target.closest('.message');
    if (!row) return;
    event.preventDefault();
    const rect = row.getBoundingClientRect();
    show(row, rect.left + 12, rect.top + 10);
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      menu.hidePopover();
      opener?.focus({preventScroll:true});
      return;
    }
    const items = [...menu.querySelectorAll('button:enabled')];
    const index = items.indexOf(document.activeElement);
    const next = {ArrowDown:index+1, ArrowUp:index-1, Home:0, End:items.length-1}[event.key];
    if (next === undefined || !items.length) return;
    event.preventDefault();
    items[(next+items.length)%items.length].focus();
  });
})();
