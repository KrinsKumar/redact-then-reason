// Right-click "Redact-then-Reason this selection" → hand the text to the side panel.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'rtr', title: 'Redact-then-Reason this selection', contexts: ['selection'] });
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'rtr' || !info.selectionText) return;
  // Must open within the user gesture, before any await.
  if (tab?.windowId !== undefined) chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  // storage.session is in-memory only and cleared when the browser closes.
  await chrome.storage.session.set({ pendingText: info.selectionText });
});
